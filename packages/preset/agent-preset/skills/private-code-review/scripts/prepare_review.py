"""Deterministic offline preprocessor for private-code-review.

Reads a read-only Git diff or unified patch file, enumerates exact target line
ranges (targets.json + coverage_skeleton.json), extracts branch commit messages
for business intent, detects project tech stacks, groups files into
risk-prioritized batches, extracts changed symbols for caller verification, and
runs deterministic offline analyzers across 8 review dimensions:
  1. [语法] Offline syntax/structure balance, Vue SFC tags, JSON parse checks
  2. [兜底] Missing fallback/null/error/timeout/boundary guards
  3. [业务] Business logic, transaction, precision, concurrency, contract risks
  4. [安全] SQLi, XSS, auth bypass, path traversal, command exec, secret leaks
  5. [依赖] Offline CVE & framework compatibility check (ONLY when manifests changed)
  6. [死循环]/[资源泄漏] Infinite loops, unclosed listeners/timers/controllers/streams
  7. [性能] N+1 queries in loops, unbounded SELECT, LIKE '%x', scroll/O(n^2) hot paths
  8. [可维护性] Quantitative duplicate blocks (>=12 lines) & deep nesting (>=4) / long functions

Strictly read-only on the repository: never executes repo scripts, builds, hooks,
or network calls. Uses Python 3 standard library only.
"""

import argparse
from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys


HUNK_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$")

BINARY_EXTS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".pdf",
    ".zip", ".tar", ".gz", ".jar", ".war", ".class", ".so", ".dylib", ".dll",
    ".exe", ".wasm", ".ttf", ".otf", ".woff", ".woff2", ".mp4", ".mp3",
}

LOCK_OR_GENERATED_RE = re.compile(
    r"(?:^|/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|pubspec\.lock|"
    r"gradle\.lockfile|Cargo\.lock|.*\.g\.dart|.*\.freezed\.dart|.*\.pb\.dart|"
    r".*\.min\.js|.*\.min\.css)$"
)

MANIFEST_FILENAMES = {
    "package.json", "pom.xml", "build.gradle", "build.gradle.kts", "pubspec.yaml",
    "pyproject.toml", "requirements.txt", "go.mod",
}

TEST_PATH_RE = re.compile(
    r"(?:^|/)(?:test|tests|__tests__|spec|specs|fixtures|__fixtures__|mocks|__mocks__|e2e)/"
    r"|(?:^|/)src/test/"
    r"|\.(?:spec|test)\.[A-Za-z0-9]+$"
    r"|(?:Test|Tests)\.(?:java|kt)$"
    r"|_test\.(?:dart|go|py)$"
    r"|(?:^|/)test_[^/]+\.py$",
    re.IGNORECASE,
)

TEST_SUPPRESSED_RULES = {
    "SEC-HARDCODED-SECRET",
    "SEC-SENSITIVE-LOG",
    "PERF-SQL-SELECT-STAR",
    "PERF-SQL-LEADING-LIKE",
    "PERF-N-PLUS-ONE",
    "LOOP-UNBOUNDED",
    "MAINT-LONG-FUNC",
    "MAINT-DEEP-NESTING",
    "MAINT-MANY-PARAMS",
    "MAINT-DUPLICATE-BLOCK",
    "JS-FETCH-OK",
    "JS-UNSAFE-PARSE",
    "JS-PROMISE-ALL",
    "FL-PLATFORM-IO",
}

SQL_CONTEXT_RE = re.compile(
    r"@(?:Select|Update|Delete|Insert)\b|\b(?:SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|ORDER\s+BY|GROUP\s+BY)\b",
    re.IGNORECASE,
)
SPRING_PROP_RE = re.compile(r"@(?:Value|Scheduled|ConfigurationProperties|ConditionalOnProperty)\b")
JAVA_AOP_ANNOTATION_RE = re.compile(r"@(?:Transactional|Async|Cacheable|CacheEvict|CachePut)\b")
FLUTTER_SCROLL_RE = re.compile(r"\b(?:SingleChildScrollView|ListView|CustomScrollView|SliverList)\b")

HIGH_RISK_PATH_RE = re.compile(
    r"(?:auth|login|token|jwt|perm|acl|security|guard|middleware|"
    r"pay|payment|order|bill|money|price|amount|wallet|ledger|refund|trade|settlement|"
    r"tx|transaction|dao|mapper|repository|migration|schema|sql|"
    r"controller|endpoint|router|api|dto|vo|protocol|contract|sync|cache|lock|queue|worker|"
    r"package\.json|pom\.xml|build\.gradle|pubspec\.yaml)",
    re.IGNORECASE,
)

# High-value, low-noise line radar patterns:
# (id, category, stack, severity_hint, side, regex, question)
RADAR_RULES = [
    # --- [语法] Syntax & typos ---
    ("SYN-ASSIGN-IN-COND", "[语法]", "common", "high", "new",
     re.compile(r"\bif\s*\(\s*[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?\s*=(?!=|>)\s*[^=)]+\)"),
     "条件判断 if (...) 中疑似误写单等号赋值 `=` 而非 `==`/`===`：核对是否为语法/逻辑笔误？"),
    ("SYN-DUP-SEMICOLON-CTRL", "[语法]", "common", "high", "new",
     re.compile(r"\b(?:if|for|while)\s*\([^)]*\)\s*;"),
     "控制语句 if/for/while 括号后紧跟空分号 `;`：后续代码块将无条件执行，核对是否为笔误？"),

    # --- [业务] & [兜底] Java ---
    ("JV-TX-SELF", "[业务]", "java", "high", "new",
     re.compile(r"\bthis\.[A-Za-z_]\w*\s*\("),
     "类内直接 this.xxx() 调用：核对所在类是否有 @Transactional / AOP 注解，是否绕过了 Spring 代理导致事务/切面失效？"),
    ("JV-TX-ROLLBACK", "[业务]", "java", "high", "new",
     re.compile(r"@Transactional\b(?!.*rollbackFor)"),
     "@Transactional 未显式声明 rollbackFor：核对方法内是否会抛出受检异常（Checked Exception）导致事务不回滚？"),
    ("JV-EQ-STR", "[业务]", "java", "high", "new",
     re.compile(r'(?:==|!=)\s*"[^"]*"|"[^"]*"\s*(?:==|!=)'),
     "Java 使用 == / != 比较字符串字面量：核对是否应改用 Objects.equals / .equals，避免不同引用判错分支？"),
    ("JV-BIGDEC-EQ", "[业务]", "java", "high", "new",
     re.compile(r"\b(?:amount|price|money|balance|fee|rate|total|cost|tax|qty|quantity|decimal)\w*\.equals\s*\(", re.IGNORECASE),
     "疑似对 BigDecimal 使用 .equals()：0.0 与 0.00 的 equals 为 false！核对业务是否应使用 compareTo(...) == 0 或 signum() == 0？"),
    ("JV-CONC-SHARED", "[业务]", "java", "high", "new",
     re.compile(r"\b(?:SimpleDateFormat|static\s+(?:final\s+)?(?:HashMap|ArrayList|HashSet|LinkedList))\b"),
     "疑似共享非线程安全实例（SimpleDateFormat / static 可变集合）：核对是否会被多线程并发读写？"),
    ("JV-ATOMIC-RMW", "[业务]", "java", "high", "new",
     re.compile(r"\.\s*set\s*\([^)]*\.\s*get\s*\(\s*\)"),
     "疑似对 Atomic 变量做 get()+set() 非原子复合更新：核对并发下是否丢更新，是否应改用 updateAndGet / incrementAndGet？"),
    ("JV-JDBC-NULL", "[兜底]", "java", "medium", "new",
     re.compile(r"\.\s*get(?:Int|Long|Double|Float|Boolean|Short)\s*\("),
     "JDBC 基本类型 getter 读取列：若该列可为 SQL NULL（含 LEFT JOIN），将返回 0/false！核对是否需要 wasNull() 或改用可空包装类型？"),
    ("JV-UPDATE-RET", "[业务]", "java", "high", "new",
     re.compile(r"^\s*(?:[\w.]+\.)?(?:executeUpdate|updateById|updateByPrimaryKey|compareAndSet)\s*\("),
     "疑似忽略更新/CAS 返回值：核对是否存在乐观锁/条件更新返回 0 行或 false 但后续仍宣告成功的风险？"),
    ("JV-INT-OVERFLOW", "[兜底]", "java", "medium", "new",
     re.compile(r"\blong\s+\w+\s*=\s*[^;]*\*[^;]*;"),
     "赋值给 long 的乘法表达式：核对右侧操作数是否全是 int（未加 L 后缀），在大数下是否会先 int 溢出再转 long？"),
    ("JV-INTERRUPT", "[资源泄漏]", "java", "medium", "new",
     re.compile(r"catch\s*\(\s*InterruptedException\b"),
     "捕获 InterruptedException：核对是否恢复了中断标志 Thread.currentThread().interrupt() 或立即退出，避免吞掉取消信号？"),
    ("JV-EMPTY-CATCH", "[兜底]", "java", "high", "new",
     re.compile(r"catch\s*\([^)]+\)\s*\{\s*(?://[^\n]*)?\s*\}"),
     "空 catch 块：核对是否静默吞掉了关键业务异常导致脏数据或假成功？"),
    ("JV-RESOURCE-OPEN", "[资源泄漏]", "java", "high", "new",
     re.compile(r"\b(?:new\s+(?:FileInputStream|FileOutputStream|FileReader|FileWriter|BufferedReader|BufferedWriter|Socket)|Files\.lines|DriverManager\.getConnection|Executors\.new\w+ThreadPool)\s*\("),
     "打开了文件流/连接/线程池资源：核对是否在 try-with-resources 中关闭，或在生命周期结束时 shutdown()？"),
    ("JV-SB3-JAVAX", "[依赖]", "java", "critical", "new",
     re.compile(r"^\s*import\s+javax\.(?:persistence|servlet|validation|transaction|annotation\.(?:PostConstruct|PreDestroy))\b"),
     "Spring Boot 3.x 已迁移至 jakarta.* 命名空间：残留 javax.* 导入会导致编译失败或注解静默失效！"),

    # --- [安全] Security ---
    ("SEC-SQL-INJ", "[安全]", "java", "critical", "new",
     re.compile(r"\$\{[^}]+\}|(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n;]*\"\s*\+|\+\s*['\"]\s*(?:WHERE|AND|OR|ORDER\s+BY|GROUP\s+BY|FROM|SET|VALUES)\b", re.IGNORECASE),
     "疑似 MyBatis ${...} 插值或 SQL 字符串拼接：核对入参来源是否可控，是否存在 SQL 注入或特殊字符语法错误？"),
    ("SEC-XSS-DOM", "[安全]", "common", "critical", "new",
     re.compile(r"\bv-html\s*=|\binnerHTML\s*=|\bouterHTML\s*=|\bdangerouslySetInnerHTML\b|\bdocument\.write\s*\("),
     "疑似直接渲染未转义 HTML（v-html / innerHTML / dangerouslySetInnerHTML）：核对内容来源是否受用户输入控制及是否经过严格白名单消毒？"),
    ("SEC-CMD-EVAL", "[安全]", "common", "critical", "new",
     re.compile(r"\b(?:Runtime\.getRuntime\(\)\.exec|new\s+ProcessBuilder|eval\s*\(|new\s+Function\s*\()"),
     "危险的动态代码/系统命令执行：核对参数是否拼接了外部输入，是否存在命令注入或代码注入风险？"),
    ("SEC-HARDCODED-SECRET", "[安全]", "common", "critical", "new",
     re.compile(r"""(?:api[_-]?key|secret[_-]?key|access[_-]?token|private[_-]?key|passwd|password)\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{12,}["']""", re.IGNORECASE),
     "疑似硬编码密钥/Token/密码字面量：核对是否应改为环境变量或安全凭据库读取，严禁明文入库！"),
    ("SEC-SENSITIVE-LOG", "[安全]", "common", "critical", "new",
     re.compile(r"(?:log(?:ger)?\.\w+|console\.\w+|print|debugPrint)\s*\([^)]*(?:password|passwd|pwd|secret|token|apiKey|authorization|cookie|privateKey)", re.IGNORECASE),
     "疑似在日志/控制台输出敏感字段（密码/Token/密钥/Cookie）：核对是否会泄露认证凭据？"),
    ("SEC-AUTH-CHANGE", "[安全]", "common", "critical", "old",
     re.compile(r"@(?:PreAuthorize|Secured|RolesAllowed|RequirePermission)\b|\b(?:requireAuth|checkPermission|verifyToken|authenticate|authorize)\b"),
     "删除或修改了鉴权/权限校验逻辑：务必核对入口是否存在越权访问或水平越权漏洞！"),
    ("SEC-PATH-TRAVERSAL", "[安全]", "common", "high", "new",
     re.compile(r"(?:new\s+File|Paths\.get|path\.join|path\.resolve)\s*\([^)]*(?:req\.|request\.|params\.|query\.|fileName|filename|filePath)", re.IGNORECASE),
     "疑似用外部请求参数直接拼接文件路径：核对是否校验了规范化路径前缀（防止 `../` 路径穿越读写任意文件）？"),

    # --- [死循环] Infinite Loops ---
    ("LOOP-UNBOUNDED", "[死循环]", "common", "high", "new",
     re.compile(r"\bwhile\s*\(\s*true\s*\)|\bfor\s*\(\s*;\s*;\s*\)"),
     "出现无条件死循环 while(true) / for(;;)：必须核对循环体每条分支是否都有必然可达的 break/return/throw 或最大次数上限！"),

    # --- [性能] Performance & OOM ---
    ("PERF-SQL-SELECT-STAR", "[性能]", "java", "medium", "new",
     re.compile(r"\bSELECT\s+\*\s+FROM\b(?![^\n;]*\bLIMIT\b)", re.IGNORECASE),
     "疑似无 LIMIT 的 SELECT * 查询：核对目标表数据量规模，是否会导致全表拉取进内存引发 OOM 或慢查询？"),
    ("PERF-SQL-LEADING-LIKE", "[性能]", "java", "medium", "new",
     re.compile(r"\bLIKE\s+['\"]%|CONCAT\s*\(\s*['\"]%", re.IGNORECASE),
     "SQL 使用前导通配符 LIKE '%...'：B+ 树索引将完全失效导致全表扫描！核对表数据规模与查询频率。"),
    ("PERF-HIGH-FREQ-EVENT", "[性能]", "js", "medium", "new",
     re.compile(r"addEventListener\s*\(\s*['\"](?:scroll|resize|mousemove|touchmove|wheel)['\"]"),
     "注册了高频 DOM 事件（scroll/resize/mousemove/touchmove）：核对回调是否做了节流/防抖或 rAF 合批，避免每帧触发重排卡顿？"),

    # --- [业务] & [兜底] & [资源泄漏] JS / TS ---
    ("JS-ASYNC-FOREACH", "[业务]", "js", "high", "new",
     re.compile(r"\.forEach\s*\(\s*async\b"),
     "forEach(async ...) 不会等待内部 Promise 完成！核对调用方是否在异步写入完成前就返回成功或丢失异常？"),
    ("JS-FALSY-OR", "[兜底]", "js", "medium", "new",
     re.compile(r"\b(?:timeout|retry|retries|count|limit|page|pageSize|index|idx|offset|amount|price|rate|min|max|enabled|flag|delay|interval|port|weight|score|zero)\w*\s*\|\|\s*(?!['\"]\s*$)"),
     "对可能为 0 或 false 的业务字段使用了 || 兜底：当合法值为 0/false 时会被误覆盖！核对是否应改为 ??？"),
    ("JS-FINDINDEX-SPLICE", "[兜底]", "js", "high", "new",
     re.compile(r"\.splice\s*\([^)]*(?:findIndex|indexOf)\s*\("),
     "直接把 findIndex/indexOf 结果传给 splice：未命中返回 -1 会误删数组最后一项！核对是否先判断 !== -1？"),
    ("JS-MUTATE-INPLACE", "[业务]", "js", "medium", "new",
     re.compile(r"\b(?:props|state|store|items|list|rows|data|orders|records)\w*(?:\.\w+)*\.(?:sort|reverse|splice)\s*\("),
     "疑似原地修改共享数组（sort/reverse/splice）：核对该数组是否来自 props、缓存、Pinia/Vuex store 或被其他视图共享？"),
    ("JS-FETCH-OK", "[兜底]", "js", "high", "new",
     re.compile(r"\bfetch\s*\("),
     "新增/修改 fetch 调用：fetch 仅在网络故障时 reject，HTTP 4xx/5xx 不会抛错！核对是否校验了 response.ok、超时与业务错误码？"),
    ("JS-PROMISE-ALL", "[性能]", "js", "medium", "new",
     re.compile(r"Promise\.all\s*\(\s*\w+\.map\s*\("),
     "对动态列表执行无并发上限的 Promise.all：核对列表规模是否有上限、下游接口是否限流、单项失败是否需要部分成功兜底？"),
    ("JS-UNSAFE-PARSE", "[兜底]", "js", "medium", "new",
     re.compile(r"\bJSON\.parse\s*\("),
     "JSON.parse 解析外部/本地持久化输入：核对是否有 try/catch 兜底，以及解析后字段是否校验类型和缺失值（兼容旧缓存）？"),
    ("JS-OPT-CHAIN-BREAK", "[兜底]", "js", "high", "new",
     re.compile(r"\([^)]*\?\.[^)]*\)\s*(?:\.|\[|\()|\?\.[^;\n]*!\."),
     "可选链 ?. 短路后的结果在括号外或通过 ! 被直接解引用：上游为空时仍会抛出 TypeError！"),
    ("JS-LISTENER-LEAK", "[资源泄漏]", "js", "high", "new",
     re.compile(r"\b(?:addEventListener|setInterval|ResizeObserver|MutationObserver|IntersectionObserver|new\s+WebSocket|new\s+EventSource)\b"),
     "注册了全局监听/定时器/Observer/长连接：核对卸载或重建时是否用同一引用解绑/clearInterval/disconnect/close？"),
    ("JS-IOS-DATE", "[兜底]", "js", "medium", "new",
     re.compile(r"""new\s+Date\s*\(\s*['"]\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}"""),
     "iOS Safari / 微信 WebView 不兼容 `new Date('YYYY-MM-DD HH:mm:ss')`（会返回 Invalid Date）：应替换为 `/` 或 ISO8601 `T` 分隔！"),

    # --- Vue 2 & Vue 3 ---
    ("VUE-IF-FOR", "[语法]", "vue", "high", "new",
     re.compile(r"<[^>]*(?:v-if\b[^>]*v-for\b|v-for\b[^>]*v-if\b)"),
     "同一元素混用 v-if 和 v-for：Vue 2 中 v-for 优先（每次全量遍历），Vue 3 中 v-if 优先（读不到循环别名直接报错）！"),
    ("VUE-KEY-INDEX", "[业务]", "vue", "medium", "new",
     re.compile(r":key\s*=\s*['\"](?:index|idx|i)['\"]"),
     "v-for 使用数组下标作 :key：核对该列表是否支持插入、删除、排序或包含输入草稿/局部状态导致行状态错位？"),
    ("VUE-PROP-MUTATE", "[业务]", "vue", "high", "new",
     re.compile(r"\bprops\.\w+(?:\.\w+)*\s*(?:=(?!=)|\+=|-=|\+\+|--|\.(?:push|pop|splice|sort)\s*\()|v-model(?::\w+)?\s*=\s*['\"]props\."),
     "疑似直接修改 prop（破坏单向数据流）：核对是否应通过 emit / defineModel 由父组件更新？"),
    ("VUE-WATCH-SCALAR", "[业务]", "vue", "high", "new",
     re.compile(r"\bwatch\s*\(\s*(?:props|state|form|store|route)\.\w+\s*,"),
     "Vue 3 watch() 直接传入响应式对象的属性标量快照（非 getter）：后续属性变化不会触发回调！应改为 () => obj.prop。"),
    ("VUE-REACTIVE-DESTRUCT", "[业务]", "vue", "high", "new",
     re.compile(r"\bconst\s*\{[^}]+\}\s*=\s*(?:reactive\s*\(|use\w+Store\s*\(\s*\))"),
     "对 reactive() 或 Pinia store 直接对象解构：解构出的状态字段会失去响应式（除非用了 storeToRefs/toRefs 或只解构 action 方法）！"),
    ("VUE-ASYNC-WATCH", "[业务]", "vue", "high", "new",
     re.compile(r"\bwatch(?:Effect)?\s*\([^)]*async\b"),
     "watch / watchEffect 中执行异步操作：核对快速切换依赖时是否有 onCleanup / AbortController / 请求序号防旧响应覆盖新状态？"),
    ("VUE-DEEP-WATCH", "[性能]", "vue", "medium", "new",
     re.compile(r"\bdeep\s*:\s*true\b"),
     "启用了 deep: true 深度监听：核对目标对象规模、更新频率，以及是否会在无关字段修改时触发重复请求或死循环重算？"),
    ("VUE2-REACTIVITY", "[业务]", "vue2", "high", "new",
     re.compile(r"\bthis\.[A-Za-z_]\w*\[[^\]]+\]\s*=(?!=)|\bdelete\s+this\.[A-Za-z_]\w*\."),
     "Vue 2 响应式陷阱：直接按索引改数组或 delete 对象属性无法触发视图更新！核对是否应使用 this.$set / this.$delete / splice。"),
    ("VUE-COMPUTED-MUTATE", "[死循环]", "vue", "high", "new",
     re.compile(r"\bcomputed\s*\([^)]*(?:\.value\s*=|\.sort\s*\(|\.reverse\s*\()"),
     "疑似在 computed getter 中产生副作用或原地排序：核对是否会污染源数组或引发死循环重算？"),

    # --- Flutter / Dart ---
    ("FL-ASYNC-CTX", "[兜底]", "flutter", "high", "new",
     re.compile(r"\b(?:Navigator\.|ScaffoldMessenger\.|showDialog\s*\(|showModalBottomSheet\s*\(|setState\s*\()"),
     "状态/路由/弹窗上下文操作：核对该调用前是否存在 await，以及是否检查了 mounted / context.mounted（弹窗关闭后父 mounted 为 true 仍会崩）？"),
    ("FL-RESOURCE-LEAK", "[资源泄漏]", "flutter", "high", "new",
     re.compile(r"\b(?:TextEditingController|ScrollController|AnimationController|TabController|PageController|FocusNode|ValueNotifier|StreamController|Timer\.periodic)\s*\("),
     "创建了 Controller / Timer / StreamController / FocusNode：核对是否在 State.dispose() 中正确释放/cancel，以及是否重复创建？"),
    ("FL-SUBSCRIPTION", "[资源泄漏]", "flutter", "high", "new",
     re.compile(r"\.listen\s*\(|addListener\s*\("),
     "新增 Stream.listen 或 addListener：核对 dispose() 是否 cancel/removeListener，以及 didUpdateWidget 切换 widget 实例时是否迁移监听？"),
    ("FL-FUTURE-BUILD", "[性能]", "flutter", "high", "new",
     re.compile(r"FutureBuilder\s*(?:<[^>]+>)?\s*\([^)]*future\s*:\s*\w+\s*\("),
     "疑似在 build() 内直接把函数调用结果传给 FutureBuilder.future：每次父级重建都会重新发起请求/IO！"),
    ("FL-NOTIFIER-MUTATE", "[业务]", "flutter", "high", "new",
     re.compile(r"\.value\.(?:add|addAll|remove|removeAt|clear|sort)\s*\("),
     "对 ValueNotifier.value 的集合做原地修改：引用未变，ValueListenableBuilder 不会收到通知刷新 UI！"),
    ("FL-KEY-INDEX", "[业务]", "flutter", "medium", "new",
     re.compile(r"\bValueKey\s*\(\s*(?:index|idx|i)\s*\)"),
     "列表项使用下标作 ValueKey：列表增删重排时会导致行内输入草稿或展开状态错位，应使用稳定业务 ID。"),
    ("FL-VOID-ASYNC", "[兜底]", "flutter", "medium", "new",
     re.compile(r"\bvoid\s+[A-Za-z_]\w*\s*\([^)]*\)\s*async\b"),
     "返回 void 的 async 方法：调用方无法 await 完成或捕获异常！核对除固定签名 UI 回调外，是否应返回 Future<void>？"),
    ("FL-JSON-CAST", "[兜底]", "flutter", "high", "new",
     re.compile(r"\b(?:json|map|data|payload|resp|body)\[[^\]]+\]\s+as\s+(?:int|double|num|String|bool|List|Map)\b"),
     "对反序列化字段做非空硬转换 `as T`：服务端返回 null、缺字段或旧缓存类型不同时将直接抛出 TypeError 崩溃！"),
    ("FL-SCROLL-EXPANDED", "[语法]", "flutter", "high", "new",
     re.compile(r"\b(?:Expanded|Flexible)\s*\("),
     "使用 Expanded/Flexible：核对祖先是否存在无界高度/宽度的 SingleChildScrollView 或 ListView 导致 RenderFlex 布局崩溃？"),
    ("FL-PLATFORM-IO", "[兜底]", "flutter", "medium", "new",
     re.compile(r"\bPlatform\.(?:isAndroid|isIOS|isMacOS|isWindows|operatingSystem)\b"),
     "直接调用 dart:io Platform：若项目包含 Flutter Web 构建目标，将在 Web 运行时直接抛 UnsupportedError！"),

    # --- React ---
    ("REACT-ASYNC-EFFECT", "[资源泄漏]", "react", "high", "new",
     re.compile(r"\buse(?:Layout)?Effect\s*\(\s*async\b"),
     "useEffect/useLayoutEffect 直接传入 async 回调会返回 Promise 而非清理函数：不仅会触发 React 告警，还会导致卸载清理失效！"),
    ("REACT-INDEX-KEY", "[业务]", "react", "medium", "new",
     re.compile(r"\bkey\s*=\s*\{\s*(?:index|idx|i)\s*\}"),
     "React 列表使用数组下标作 key：核对列表是否支持增删/排序或含受控输入，避免组件实例与状态错位！"),
    ("REACT-HOOK-COND", "[语法]", "react", "critical", "new",
     re.compile(r"\bif\s*\([^)]*\)\s*(?:return\b[^;]*;\s*)?use(?:State|Effect|Memo|Callback|Ref|Context|Reducer)\s*\("),
     "疑似在条件语句中直接调用 React Hook：违反 Hooks 调用顺序规则，会导致运行时渲染崩溃或状态错乱！"),

    # --- SQL Migrations ---
    ("SQL-ADD-NOT-NULL-NO-DEFAULT", "[业务]", "sql", "high", "new",
     re.compile(r"\bALTER\s+TABLE\b[^\n;]*\bADD\b[^\n;]*\bNOT\s+NULL\b(?![^\n;]*\bDEFAULT\b)", re.IGNORECASE),
     "SQL 迁移新增 NOT NULL 列但未指定 DEFAULT：在存量非空表上执行将直接失败或触发全表重建锁表！"),
    ("SQL-DROP-NO-IF-EXISTS", "[兜底]", "sql", "medium", "new",
     re.compile(r"\bDROP\s+(?:TABLE|INDEX|VIEW)\s+(?!IF\s+EXISTS\b)", re.IGNORECASE),
     "SQL DROP 语句未带 IF EXISTS：脚本重放或不同环境部署时可能直接报错中断！"),
    ("SQL-DML-NO-WHERE", "[安全]", "sql", "critical", "new",
     re.compile(r"^\s*(?:DELETE\s+FROM|UPDATE\s+[\w.`\"']+\s+SET)\b(?![^\n;]*\bWHERE\b)[^\n;]*;", re.IGNORECASE),
     "无 WHERE 条件的全表 UPDATE/DELETE 语句：务必核对是否会误改或清空整张表数据！"),

    # --- Python ---
    ("PY-SHELL-TRUE", "[安全]", "python", "critical", "new",
     re.compile(r"\bsubprocess\.\w+\s*\([^)]*shell\s*=\s*True"),
     "subprocess 调用启用了 shell=True：核对命令参数是否含外部输入，存在命令注入风险！"),
    ("PY-UNSAFE-LOAD", "[安全]", "python", "critical", "new",
     re.compile(r"\b(?:pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*(?:SafeLoader|BaseLoader|Loader\s*=))|eval\s*\(|exec\s*\()"),
     "不安全的反序列化或动态执行（pickle / yaml.load / eval / exec）：核对输入来源是否不可信，建议改用 safe_load / json！"),
    ("PY-MUTABLE-DEFAULT", "[业务]", "python", "high", "new",
     re.compile(r"^\s*(?:async\s+)?def\s+\w+\s*\([^)]*=\s*(?:\[\s*\]|\{\s*\}|set\s*\(\s*\))"),
     "Python 函数默认参数使用了可变容器 []/{}/set()：该实例会在所有调用间共享导致状态串扰，应改为 None 后在函数体内初始化！"),
    ("PY-BARE-EXCEPT", "[兜底]", "python", "high", "new",
     re.compile(r"^\s*except\s*:"),
     "裸 except: 会捕获 SystemExit/KeyboardInterrupt 并掩盖真实异常类型，核对是否应捕获具体异常类！"),

    # --- Go ---
    ("GO-SQL-FMT", "[安全]", "go", "critical", "new",
     re.compile(r"\.(?:Query|QueryRow|Exec)(?:Context)?\s*\([^)]*fmt\.Sprintf\b"),
     "使用 fmt.Sprintf 拼接 SQL 语句：核对入参是否可控，应使用参数占位符防止 SQL 注入！"),
    ("GO-IGNORED-ERR", "[兜底]", "go", "high", "new",
     re.compile(r"\b_\s*=\s*[\w.]+\.(?:Close|Write|Flush|Commit|Rollback|Exec)\s*\("),
     "显式丢弃了关键 IO/事务调用的 error 返回值：核对失败时是否会导致数据丢失或静默失败！"),

    # --- Cross-End API ---
    ("API-CONTRACT-DEL", "[业务]", "common", "high", "old",
     re.compile(r"@(?:JsonProperty|SerializedName|RequestParam|PathVariable|RequestMapping|GetMapping|PostMapping|PutMapping|DeleteMapping)\b|\b(?:fromJson|toJson|defineProps|defineEmits)\b"),
     "删除/修改了接口注解、序列化键、fromJson/toJson 或组件 Props/Emits：务必核对另一端（Java ↔ Vue/React/Flutter）及旧版本兼容性！"),
]

# Offline curated dependency vulnerability & compatibility rules (triggered ONLY when manifests change).
# Each tuple: (ecosystem, pkg_pattern, min_safe_version_tuple, severity, note)
OFFLINE_CVE_RULES = [
    # Java (Maven/Gradle artifactId)
    ("java", "log4j-core", (2, 17, 1), "critical",
     "Log4j2 < 2.17.1 存在 Log4Shell 远程代码执行高危漏洞（CVE-2021-44228/45046），必须升级至 >= 2.17.1"),
    ("java", "fastjson", (1, 2, 83), "critical",
     "Fastjson < 1.2.83 存在多个 AutoType 反序列化 RCE 漏洞，建议升级 >= 1.2.83 或迁移 fastjson2 / Jackson"),
    ("java", "fastjson2", (2, 0, 52), "high",
     "Fastjson2 < 2.0.52 存在已知反序列化/拒绝服务安全修复，建议升级 >= 2.0.52"),
    ("java", "jackson-databind", (2, 13, 4, 2), "high",
     "jackson-databind < 2.13.4.2 存在反序列化/DoS 漏洞，建议升级至 >= 2.15.x"),
    ("java", "snakeyaml", (2, 0, 0), "critical",
     "SnakeYAML < 2.0 存在默认构造器反序列化 RCE（CVE-2022-1471），必须升级 >= 2.0 或限制 SafeConstructor"),
    ("java", "commons-text", (1, 10, 0), "critical",
     "Apache Commons Text 1.5–1.9 存在 Text4Shell 漏洞（CVE-2022-42889），必须升级 >= 1.10.0"),
    ("java", "commons-collections", (3, 2, 2), "critical",
     "commons-collections <= 3.2.1 存在反序列化链漏洞，建议升级 >= 3.2.2 或迁移 commons-collections4"),
    ("java", "shiro-core", (1, 13, 0), "critical",
     "Apache Shiro < 1.13.0 存在多个鉴权绕过漏洞，建议升级 >= 1.13.0 / 2.x"),
    ("java", "xstream", (1, 4, 20), "critical",
     "XStream < 1.4.20 存在反序列化 RCE/DoS 漏洞，必须升级 >= 1.4.20 并配置白名单"),
    ("java", "hutool-all", (5, 8, 22), "high",
     "Hutool < 5.8.22 存在 JSON/XML/Zip 工具安全漏洞，建议升级 >= 5.8.22"),
    ("java", "hutool-core", (5, 8, 22), "high",
     "Hutool-core < 5.8.22 存在历史安全缺陷，建议升级 >= 5.8.22"),
    ("java", "spring-webmvc", (5, 3, 18), "critical",
     "Spring WebMVC < 5.3.18 存在 Spring4Shell 等高危漏洞（CVE-2022-22965），请核对是否在受影响分支"),
    ("java", "spring-core", (5, 3, 39), "high",
     "Spring Framework < 5.3.39 存在路径穿越与 DoS 等历史安全漏洞（CVE-2024-38816 等），建议升级安全维护版本"),
    ("java", "tomcat-embed-core", (9, 0, 98), "critical",
     "Tomcat < 9.0.98 存在条件竞争 RCE 漏洞（CVE-2024-50379 / CVE-2024-56337），请升级至 9.0.98+ / 10.1.34+ / 11.0.2+"),
    ("java", "netty-codec-http", (4, 1, 108), "high",
     "Netty HTTP < 4.1.108 存在 HTTP/2 Rapid Reset 与请求走私漏洞，建议升级 >= 4.1.108"),
    # JS / npm
    ("npm", "lodash", (4, 17, 21), "high",
     "lodash < 4.17.21 存在原型污染与命令注入漏洞（CVE-2021-23337/2020-28500），必须升级 >= 4.17.21"),
    ("npm", "axios", (1, 7, 4), "high",
     "axios < 1.7.4（含 0.x）存在 SSRF/CSRF/ReDoS 漏洞（CVE-2024-39338 等），建议升级 >= 1.7.4"),
    ("npm", "jsonwebtoken", (9, 0, 0), "high",
     "jsonwebtoken < 9.0.0 存在算法验证与密钥解析漏洞，建议升级 >= 9.0.0"),
    ("npm", "qs", (6, 10, 3), "high",
     "qs < 6.10.3 存在原型污染漏洞（CVE-2022-24999），必须升级 >= 6.10.3"),
    ("npm", "minimist", (1, 2, 6), "high",
     "minimist < 1.2.6 存在原型污染漏洞，必须升级 >= 1.2.6"),
    ("npm", "dompurify", (3, 0, 6), "high",
     "dompurify < 3.0.6 存在 mXSS 绕过漏洞，建议升级 >= 3.0.6"),
    ("npm", "semver", (7, 5, 2), "medium",
     "semver < 7.5.2 存在 ReDoS 漏洞，建议升级 >= 7.5.2"),
    ("npm", "serialize-javascript", (6, 0, 2), "high",
     "serialize-javascript < 6.0.2 存在 XSS 漏洞，建议升级 >= 6.0.2"),
    ("npm", "next", (14, 2, 25), "critical",
     "Next.js < 14.2.25 存在中间件鉴权绕过高危漏洞（CVE-2025-29927），必须升级 >= 14.2.25（15.x 需 >= 15.2.3）"),
    ("npm", "vite", (5, 4, 15), "high",
     "Vite < 5.4.15 存在 dev server 绕过 fs.deny 任意文件读取漏洞（CVE-2025-30208），建议升级 >= 5.4.15 / 6.2.3"),
    ("npm", "express", (4, 21, 0), "high",
     "Express < 4.21.0 存在开放重定向与 XSS 漏洞（CVE-2024-29041 / CVE-2024-45590），建议升级 >= 4.21.0"),
    ("npm", "tar", (6, 2, 1), "high",
     "node-tar < 6.2.1 存在目录穿越/DoS 漏洞（CVE-2024-28863），建议升级 >= 6.2.1"),
    ("npm", "ws", (7, 5, 10), "high",
     "ws < 7.5.10 存在畸形请求头导致服务崩溃漏洞（CVE-2024-37890），建议升级 >= 7.5.10 / 8.17.1"),
    # Python / PyPI
    ("python", "requests", (2, 32, 0), "high",
     "requests < 2.32.0 存在 TLS 证书校验绕过漏洞（CVE-2024-35195），建议升级 >= 2.32.2"),
    ("python", "urllib3", (1, 26, 18), "high",
     "urllib3 < 1.26.18 存在跨源 Cookie/Authorization 泄露漏洞，建议升级 >= 1.26.19 / 2.2.2"),
    ("python", "pyyaml", (5, 4, 0), "critical",
     "PyYAML < 5.4 存在任意代码执行漏洞（CVE-2020-14343），必须升级 >= 5.4 并使用 safe_load"),
    ("python", "jinja2", (3, 1, 4), "high",
     "Jinja2 < 3.1.4 存在 XSS / 模板沙箱绕过漏洞（CVE-2024-34064），建议升级 >= 3.1.4"),
    ("python", "django", (4, 2, 16), "high",
     "Django < 4.2.16 存在 SQL 注入与拒绝服务历史修复，请核对是否处于安全维护版本"),
    # Flutter / Dart
    ("dart", "dio", (5, 0, 0), "medium",
     "dio < 5.0.0 已停止维护且存在旧版请求拦截/安全与 Dart 3 兼容问题，建议升级 >= 5.x"),
    ("dart", "webview_flutter", (4, 0, 0), "medium",
     "webview_flutter < 4.0.0 使用旧版控制器 API 且缺少新版平台安全修复，核对与当前 Flutter SDK 兼容性"),
    ("dart", "http", (1, 0, 0), "medium",
     "http < 1.0.0 可能与 Dart 3 / 新版依赖约束冲突，核对 pubspec.yaml SDK 范围"),
]

SYMBOL_PATTERNS = [
    re.compile(r"(?:public|protected|private)\s+(?:static\s+)?(?:final\s+)?[\w<>?,\s]+\s+([A-Za-z_]\w*)\s*\("),
    re.compile(r"\b(?:class|interface|enum|record)\s+([A-Za-z_]\w*)"),
    re.compile(r"\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\("),
    re.compile(r"\bexport\s+(?:const|let|var|type|interface|class)\s+([A-Za-z_$][\w$]*)"),
    re.compile(r"\b(?:Future<[^>]+>|Stream<[^>]+>|Widget|void|bool|int|double|String|[A-Z]\w*)\s+([a-z_]\w*)\s*\("),
    re.compile(r"""@(?:Request|Get|Post|Put|Delete|Patch)Mapping\s*\([^)]*["'](/[^"']+)["']"""),
    re.compile(r"^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\("),
    re.compile(r"^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)\s*\("),
]

COMMON_IGNORE_SYMBOLS = {
    "if", "for", "while", "switch", "catch", "return", "new", "super", "this",
    "get", "set", "build", "initState", "dispose", "toString", "equals", "hashCode",
    "constructor", "render", "setup", "data", "mounted", "created", "main",
    "__init__", "__str__", "__repr__",
}

GENERIC_CALLER_IGNORE = {
    "index", "value", "values", "error", "errors", "status", "result", "results",
    "config", "utils", "items", "state", "props", "event", "handle", "update",
    "create", "delete", "fetch", "query", "check", "parse", "format", "start",
    "close", "reset", "apply", "clear", "count", "merge", "match", "write",
    "read", "load", "save", "init", "test", "mock", "type", "name", "list",
}

REGEX_PRECEDING_KEYWORDS = {
    "return", "throw", "case", "in", "of", "instanceof", "typeof", "void",
    "delete", "await", "yield", "new", "else", "do",
}

LOOP_START_RE = re.compile(r"\b(?:for|while)\s*\(|\.forEach\s*\(|\.stream\s*\(\s*\)\s*\.(?:map|forEach|flatMap)\s*\(")
IO_IN_LOOP_RE = re.compile(
    r"\b\w*(?:Mapper|Dao|Repository|Repo|Client|Feign|Service)\.\w+\s*\("
    r"|\b(?:restTemplate|webClient|httpClient|jdbcTemplate|entityManager)\.\w+\s*\("
    r"|\bawait\s+(?:fetch|axios|request|http|dio)\b",
    re.IGNORECASE,
)

FUNC_DEF_RE = re.compile(
    r"(?:(?:public|protected|private)\s+(?:static\s+)?(?:final\s+)?[\w<>?,\s]+\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\s]+)?\{)"
    r"|(?:(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\))"
    r"|(?:(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?\(([^)]*)\)\s*=>\s*\{)"
)


def parse_version_tuple(raw):
    m = re.search(r"(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?", str(raw or ""))
    if not m:
        return None
    parts = [int(g) for g in m.groups() if g is not None]
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def version_lt(v, min_safe):
    length = max(len(v), len(min_safe))
    left = v + (0,) * (length - len(v))
    right = min_safe + (0,) * (length - len(min_safe))
    return left < right


def detect_file_stack(path):
    lower = path.lower()
    base = Path(path).name.lower()
    if base in MANIFEST_FILENAMES:
        if base in ("pom.xml", "build.gradle", "build.gradle.kts"):
            return "java"
        if base == "pubspec.yaml":
            return "flutter"
        if base in ("pyproject.toml", "requirements.txt"):
            return "python"
        if base == "go.mod":
            return "go"
        return "js"
    if lower.endswith(".java") or lower.endswith(".kt") or (lower.endswith(".xml") and "mapper" in lower):
        return "java"
    if lower.endswith(".vue"):
        return "vue"
    if lower.endswith((".jsx", ".tsx")):
        return "react"
    if lower.endswith(".dart"):
        return "flutter"
    if lower.endswith(".py"):
        return "python"
    if lower.endswith(".go"):
        return "go"
    if lower.endswith(".sql"):
        return "sql"
    if lower.endswith((".js", ".ts", ".mjs", ".cjs")):
        return "js"
    return "other"


def is_test_file(path):
    norm = path.replace("\\", "/")
    return bool(TEST_PATH_RE.search(norm))


def is_binary_file(path):
    ext = Path(path).suffix.lower()
    return ext in BINARY_EXTS


def is_lock_or_generated(path):
    return bool(LOCK_OR_GENERATED_RE.search(path))


def is_binary_or_lock(path):
    return is_binary_file(path) or is_lock_or_generated(path)


def _collect_manifest_dirs(root, changed_paths=None, max_dirs=32):
    """Collect repo root, ancestor dirs of changed files, and common monorepo subdirs."""
    candidates = []
    seen = set()

    def add_dir(d):
        if len(candidates) >= max_dirs:
            return
        try:
            key = str(d.resolve())
        except OSError:
            return
        if key not in seen and d.is_dir():
            seen.add(key)
            candidates.append(d)

    add_dir(root)
    if changed_paths:
        for rel in changed_paths:
            parent = (root / rel).parent
            while True:
                add_dir(parent)
                if parent == root or parent.parent == parent:
                    break
                parent = parent.parent

    for name in ("backend", "frontend", "server", "client", "web", "app", "mobile", "api", "service", "services"):
        add_dir(root / name)
    for container in ("packages", "apps", "modules", "services"):
        cdir = root / container
        if cdir.is_dir():
            try:
                for child in sorted(cdir.iterdir()):
                    if child.is_dir() and not child.name.startswith("."):
                        add_dir(child)
            except OSError:
                pass
    return candidates


def detect_repo_metadata(repo_dir, changed_paths=None):
    """Read-only inspection of manifests and project rules (monorepo-aware)."""
    meta = {
        "vue_version": "unknown",
        "react_version": "unknown",
        "typescript": False,
        "spring": False,
        "spring_boot_version": "unknown",
        "mybatis": False,
        "jpa": False,
        "java_version": "unknown",
        "flutter_sdk": "unknown",
        "python": False,
        "go_version": "unknown",
        "project_rules": [],
    }
    if repo_dir is None:
        return meta
    root = Path(repo_dir)
    scan_dirs = _collect_manifest_dirs(root, changed_paths)
    seen_rules = set()
    rule_names = (
        ".nqh/review-rules.md", "REVIEW.md", "AGENTS.md", "CLAUDE.md",
        ".eslintrc.js", ".eslintrc.json", "eslint.config.js", "eslint.config.mjs",
        "analysis_options.yaml", "checkstyle.xml", "ruff.toml", ".golangci.yml",
    )

    for scan_dir in scan_dirs:
        rel_prefix = "" if scan_dir == root else str(scan_dir.relative_to(root)).replace("\\", "/") + "/"
        if len(meta["project_rules"]) < 12:
            for rule_name in rule_names:
                fp = scan_dir / rule_name
                rel_rule = rel_prefix + rule_name
                if fp.is_file() and rel_rule not in seen_rules:
                    seen_rules.add(rel_rule)
                    meta["project_rules"].append(rel_rule)
                    if len(meta["project_rules"]) >= 12:
                        break

        pkg = scan_dir / "package.json"
        if pkg.is_file():
            try:
                data = json.loads(pkg.read_text(encoding="utf-8", errors="ignore"))
                deps = {}
                for key in ("dependencies", "devDependencies", "peerDependencies"):
                    if isinstance(data.get(key), dict):
                        deps.update(data[key])
                if "vue" in deps and meta["vue_version"] == "unknown":
                    ver = str(deps["vue"])
                    if re.search(r"(?:^|[~^=\s])2\.", ver):
                        meta["vue_version"] = f"vue2 ({ver})"
                    elif re.search(r"(?:^|[~^=\s])3\.", ver):
                        meta["vue_version"] = f"vue3 ({ver})"
                    else:
                        meta["vue_version"] = ver
                if "react" in deps and meta["react_version"] == "unknown":
                    meta["react_version"] = str(deps["react"])
                if "typescript" in deps:
                    meta["typescript"] = True
            except (OSError, ValueError):
                pass

        for build_file in ("pom.xml", "build.gradle", "build.gradle.kts"):
            fp = scan_dir / build_file
            if fp.is_file():
                try:
                    text = fp.read_text(encoding="utf-8", errors="ignore")
                    if "spring-boot" in text or "springframework" in text:
                        meta["spring"] = True
                    if meta["spring_boot_version"] == "unknown":
                        m_sb = re.search(r"spring-boot[^<]*</artifactId>\s*<version>([^<]+)</version>", text, re.S)
                        if m_sb:
                            meta["spring_boot_version"] = m_sb.group(1).strip()
                        else:
                            m_sb2 = re.search(r"""org\.springframework\.boot['"]\s+version\s+['"]([^'"]+)['"]""", text)
                            if m_sb2:
                                meta["spring_boot_version"] = m_sb2.group(1).strip()
                    if "mybatis" in text.lower():
                        meta["mybatis"] = True
                    if "jakarta.persistence" in text or "javax.persistence" in text or "spring-boot-starter-data-jpa" in text:
                        meta["jpa"] = True
                    if meta["java_version"] == "unknown":
                        m = re.search(r"<(?:java\.version|maven\.compiler\.release|maven\.compiler\.source)>([^<]+)</", text)
                        if m:
                            meta["java_version"] = m.group(1).strip()
                        else:
                            m2 = re.search(r"(?:sourceCompatibility|JavaLanguageVersion\.of)\s*[=(]\s*['\"]?(\d+)", text)
                            if m2:
                                meta["java_version"] = m2.group(1).strip()
                except OSError:
                    pass

        pubspec = scan_dir / "pubspec.yaml"
        if pubspec.is_file() and meta["flutter_sdk"] == "unknown":
            try:
                text = pubspec.read_text(encoding="utf-8", errors="ignore")
                m = re.search(r"sdk:\s*['\"]?([^'\"\n]+)", text)
                if m:
                    meta["flutter_sdk"] = m.group(1).strip()
            except OSError:
                pass

        if not meta["python"] and ((scan_dir / "pyproject.toml").is_file() or (scan_dir / "requirements.txt").is_file()):
            meta["python"] = True

        gomod = scan_dir / "go.mod"
        if gomod.is_file() and meta["go_version"] == "unknown":
            try:
                text = gomod.read_text(encoding="utf-8", errors="ignore")
                m = re.search(r"^go\s+(\d+\.\d+(?:\.\d+)?)", text, re.M)
                if m:
                    meta["go_version"] = m.group(1)
            except OSError:
                pass

    return meta


def git_env():
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


def run_git_diff(repo_dir, diff_range=None, staged=False, workspace=False, commit=None):
    base_cmd = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false",
                "-c", "diff.relative=false", "diff", "--no-ext-diff", "--no-textconv", "--unified=3"]
    if diff_range:
        cmd = base_cmd + [diff_range, "--"]
    elif commit:
        cmd = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false",
               "-c", "diff.relative=false", "show", "--no-ext-diff", "--no-textconv", "--unified=3", "--format=", commit, "--"]
    elif staged:
        cmd = base_cmd + ["--cached", "--"]
    elif workspace:
        cmd = base_cmd + ["HEAD", "--"]
    else:
        raise ValueError("Specify one of --range, --commit, --staged, --workspace, or --patch")

    proc = subprocess.run(cmd, cwd=str(repo_dir), env=git_env(), capture_output=True, text=True,
                          encoding="utf-8", errors="replace", timeout=30)
    if proc.returncode != 0:
        raise RuntimeError(f"git diff failed: {proc.stderr.strip()}")
    return proc.stdout


def resolve_snapshot_ref(mode, diff_range=None, commit=None, staged=False, workspace=False, target=None):
    """Determine which Git snapshot to read file contents and caller indexes from."""
    if diff_range:
        if "..." in diff_range:
            return diff_range.split("...", 1)[1].strip() or "HEAD"
        if ".." in diff_range:
            return diff_range.split("..", 1)[1].strip() or "HEAD"
        return "HEAD"
    if commit:
        return commit
    if staged:
        return ":"
    if workspace:
        return None
    if mode == "range" and target:
        if "..." in target:
            return target.split("...", 1)[1].strip() or "HEAD"
        if ".." in target:
            return target.split("..", 1)[1].strip() or "HEAD"
    if mode == "commit" and target:
        return target
    if mode == "staged":
        return ":"
    return None


def git_show_file(repo_dir, snapshot_ref, rel_path):
    """Read exact file snapshot from Git object database / index without touching working tree."""
    if not repo_dir or not rel_path or snapshot_ref is None:
        return None
    norm = rel_path.replace("\\", "/")
    spec = f":{norm}" if snapshot_ref == ":" else f"{snapshot_ref}:{norm}"
    cmd = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "show", spec]
    try:
        proc = subprocess.run(cmd, cwd=str(repo_dir), env=git_env(), capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=10)
        if proc.returncode == 0:
            return proc.stdout
    except (OSError, subprocess.SubprocessError):
        pass
    return None


def run_git_commits(repo_dir, diff_range=None, commit=None):
    """Read-only extraction of branch commit subjects and concise bodies to infer business intent."""
    if not repo_dir:
        return []
    fmt = "--pretty=format:%h %s%x1f%b%x1e"
    if diff_range:
        # Convert base...head to base..head for commits introduced on head
        log_range = diff_range.replace("...", "..", 1) if "..." in diff_range else diff_range
        cmd = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "log",
               "--no-merges", "--max-count=20", fmt, log_range]
    elif commit:
        cmd = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "show",
               "-s", fmt, commit]
    else:
        return []
    try:
        proc = subprocess.run(cmd, cwd=str(repo_dir), env=git_env(), capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=10)
        if proc.returncode != 0:
            return []
        commits = []
        trailer_re = re.compile(r"^(?:Signed-off-by|Co-authored-by|Reviewed-by|Acked-by|Change-Id):", re.IGNORECASE)
        for record in proc.stdout.split("\x1e"):
            record = record.strip()
            if not record:
                continue
            subject, _, body = record.partition("\x1f")
            subject = subject.strip()
            if not subject:
                continue
            body_lines = [
                ln.strip() for ln in body.splitlines()
                if ln.strip() and not trailer_re.match(ln.strip())
            ]
            if body_lines:
                snippet = body_lines[0][:160]
                if len(body_lines[0]) > 160:
                    snippet += "…"
                commits.append(f"{subject} — {snippet}")
            else:
                commits.append(subject)
        return commits
    except (OSError, subprocess.SubprocessError):
        return []


def find_symbol_callers(repo_dir, snapshot_ref, source_path, symbols, max_symbols=5, max_hits=5):
    """Read-only git grep index of external callers / cross-end references for changed symbols."""
    if not repo_dir or not symbols:
        return {}
    callers = {}
    checked = 0
    for sym in symbols:
        if checked >= max_symbols:
            break
        is_route = sym.startswith("/")
        if not is_route and (len(sym) < 4 or sym.lower() in GENERIC_CALLER_IGNORE):
            continue
        checked += 1
        cmd = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false",
               "grep", "-n", "-I", "-F", "-m", "15"]
        if not is_route:
            cmd.append("-w")
        if snapshot_ref == ":":
            cmd.append("--cached")
        cmd.extend(["-e", sym])
        if snapshot_ref and snapshot_ref != ":":
            cmd.append(snapshot_ref)
        cmd.append("--")
        try:
            proc = subprocess.run(cmd, cwd=str(repo_dir), env=git_env(), capture_output=True, text=True,
                                  encoding="utf-8", errors="replace", timeout=3)
        except (OSError, subprocess.SubprocessError):
            continue
        if proc.returncode != 0 or not proc.stdout:
            continue
        hits = []
        prefix = f"{snapshot_ref}:" if (snapshot_ref and snapshot_ref != ":") else ""
        for raw_line in proc.stdout.splitlines():
            line = raw_line[len(prefix):] if (prefix and raw_line.startswith(prefix)) else raw_line
            parts = line.split(":", 2)
            if len(parts) < 3:
                continue
            hit_path, hit_ln, hit_code = parts[0], parts[1], parts[2].strip()
            if hit_path == source_path or is_binary_or_lock(hit_path):
                continue
            hits.append(f"{hit_path}:{hit_ln}: {hit_code[:90]}")
            if len(hits) >= max_hits:
                break
        if hits:
            callers[sym] = hits
    return callers


def strip_diff_prefix(raw_path):
    raw_path = raw_path.strip()
    if raw_path.startswith('"') and raw_path.endswith('"'):
        raw_path = raw_path[1:-1]
    if raw_path.startswith(("a/", "b/")):
        return raw_path[2:]
    return raw_path


def parse_unified_diff(diff_text):
    """Parse unified diff into per-file hunks, exact old/new line spans, and raw diff lines."""
    files = []
    current = None
    hunk = None
    old_line = 0
    new_line = 0

    for raw in diff_text.splitlines():
        if raw.startswith("diff --git "):
            current = None
            hunk = None
            continue
        if raw.startswith("Binary files ") or raw.startswith("GIT binary patch"):
            if current is not None:
                current["binary"] = True
            continue
        if raw.startswith("--- "):
            old_p = raw[4:].split("\t", 1)[0]
            current = {
                "old_path": None if old_p == "/dev/null" else strip_diff_prefix(old_p),
                "new_path": None,
                "binary": False,
                "hunks": [],
                "old_lines": [],
                "new_lines": [],
            }
            hunk = None
            continue
        if raw.startswith("+++ ") and current is not None:
            new_p = raw[4:].split("\t", 1)[0]
            current["new_path"] = None if new_p == "/dev/null" else strip_diff_prefix(new_p)
            path = current["new_path"] or current["old_path"]
            if path:
                current["path"] = path
                files.append(current)
            else:
                current = None
            continue
        if current is None:
            continue

        m = HUNK_RE.match(raw)
        if m:
            old_start = int(m.group(1))
            old_count = int(m.group(2)) if m.group(2) is not None else 1
            new_start = int(m.group(3))
            new_count = int(m.group(4)) if m.group(4) is not None else 1
            header_ctx = m.group(5).strip()
            old_line = old_start
            new_line = new_start
            hunk = {
                "header": raw,
                "context_symbol": header_ctx,
                "old_start": old_start,
                "old_count": old_count,
                "new_start": new_start,
                "new_count": new_count,
                "lines": [],
            }
            current["hunks"].append(hunk)
            continue

        if hunk is None:
            continue
        if raw.startswith("\\ No newline at end of file"):
            hunk["lines"].append(raw)
            continue
        if raw.startswith("+") and not raw.startswith("+++"):
            text = raw[1:]
            current["new_lines"].append((new_line, text))
            hunk["lines"].append(raw)
            new_line += 1
        elif raw.startswith("-") and not raw.startswith("---"):
            text = raw[1:]
            current["old_lines"].append((old_line, text))
            hunk["lines"].append(raw)
            old_line += 1
        elif raw.startswith(" ") or raw == "":
            hunk["lines"].append(raw if raw else " ")
            old_line += 1
            new_line += 1

    return files


def compress_line_numbers(line_nums):
    if not line_nums:
        return []
    nums = sorted(set(line_nums))
    spans = []
    start = prev = nums[0]
    for n in nums[1:]:
        if n == prev + 1:
            prev = n
        else:
            spans.append((start, prev))
            start = prev = n
    spans.append((start, prev))
    return spans


def read_file_content(repo_dir, rel_path, file_entry, snapshot_ref=None):
    """Return full text of the modified file from exact Git snapshot (or disk for workspace), else added lines."""
    if repo_dir is not None and file_entry.get("new_path"):
        new_path = file_entry["new_path"]
        if snapshot_ref is not None:
            snap = git_show_file(repo_dir, snapshot_ref, new_path)
            if snap is not None:
                return snap, True
        else:
            fp = Path(repo_dir) / new_path
            if fp.is_file():
                try:
                    return fp.read_text(encoding="utf-8", errors="replace"), True
                except OSError:
                    pass
    return "\n".join(text for _, text in file_entry["new_lines"]), False


def _consume_js_regex(text, start):
    """If text[start] starts a valid single-line JS regex literal, return end index; else -1."""
    n = len(text)
    j = start + 1
    if j >= n or text[j] in ("\n", "\r", "/", "*"):
        return -1
    in_class = False
    while j < n:
        c = text[j]
        if c in ("\n", "\r"):
            return -1
        if c == "\\":
            j += 2
            continue
        if c == "[":
            in_class = True
            j += 1
            continue
        if c == "]":
            in_class = False
            j += 1
            continue
        if c == "/" and not in_class:
            j += 1
            while j < n and text[j].isalpha():
                j += 1
            return j
        j += 1
    return -1


def _scan_code_tokens(text, stack, line_offset=0):
    """Lexical scanner: strips comments/strings/regexes per line and checks ()[]{} balance."""
    pairs = {"(": ")", "[": "]", "{": "}"}
    closing = {")": "(", "]": "[", "}": "{"}
    stack_chars = []
    bracket_issue = None
    stripped_lines = []
    cur_line = []

    is_js = stack in ("js", "react")
    is_py = stack == "python"
    is_go = stack == "go"
    allow_triple_double = stack in ("java", "flutter", "python")
    allow_triple_single = stack in ("flutter", "python")
    allow_raw_prefix = stack in ("flutter", "python")

    in_single = in_double = in_template = in_go_raw = in_block_comment = False
    in_triple = None  # '"""' or "'''"
    raw_string = False
    regex_allowed = True
    last_non_ws = ""

    i = 0
    lineno = 1 + line_offset
    n = len(text)

    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""

        if ch == "\n":
            stripped_lines.append("".join(cur_line))
            cur_line = []
            lineno += 1
            in_single = False
            in_double = False
            raw_string = False
            i += 1
            continue

        if in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                cur_line.append("  ")
                i += 2
                continue
            cur_line.append(" ")
            i += 1
            continue

        if in_triple is not None:
            if not raw_string and ch == "\\":
                cur_line.append("  ")
                i += 2
                continue
            if text[i:i + 3] == in_triple:
                in_triple = None
                raw_string = False
                regex_allowed = False
                last_non_ws = ch
                cur_line.append("   ")
                i += 3
                continue
            cur_line.append(" ")
            i += 1
            continue

        if in_go_raw:
            if ch == "`":
                in_go_raw = False
                last_non_ws = "`"
            cur_line.append(" ")
            i += 1
            continue

        if in_single:
            if not raw_string and ch == "\\":
                cur_line.append("  ")
                i += 2
                continue
            if ch == "'":
                in_single = False
                raw_string = False
                regex_allowed = False
                last_non_ws = "'"
            cur_line.append(" ")
            i += 1
            continue

        if in_double:
            if not raw_string and ch == "\\":
                cur_line.append("  ")
                i += 2
                continue
            if ch == '"':
                in_double = False
                raw_string = False
                regex_allowed = False
                last_non_ws = '"'
            cur_line.append(" ")
            i += 1
            continue

        if in_template:
            if ch == "\\":
                cur_line.append("  ")
                i += 2
                continue
            if ch == "$" and nxt == "{":
                stack_chars.append(("${", lineno))
                in_template = False
                regex_allowed = True
                last_non_ws = "{"
                cur_line.append("  ")
                i += 2
                continue
            if ch == "`":
                in_template = False
                regex_allowed = False
                last_non_ws = "`"
            cur_line.append(" ")
            i += 1
            continue

        # Comments
        if is_py and ch == "#":
            nl = text.find("\n", i)
            if nl == -1:
                break
            i = nl
            continue
        if not is_py and ch == "/" and nxt == "/":
            nl = text.find("\n", i)
            if nl == -1:
                break
            i = nl
            continue
        if not is_py and ch == "/" and nxt == "*":
            in_block_comment = True
            cur_line.append("  ")
            i += 2
            continue

        # JS/TS/React regex literal
        if is_js and ch == "/" and regex_allowed and last_non_ws != "<":
            if not (nxt == ">" and last_non_ws not in ("=", "(", ",", ":", "?", "!")):
                end_re = _consume_js_regex(text, i)
                if end_re != -1:
                    cur_line.append(" " * (end_re - i))
                    regex_allowed = False
                    last_non_ws = "/"
                    i = end_re
                    continue

        # Raw string prefix (Dart r'...' / r"..." / r'''...''', Python r/rb/rf/br/fr)
        if allow_raw_prefix and ch in ("r", "R", "b", "B", "f", "F", "u", "U"):
            prev_ch = text[i - 1] if i > 0 else ""
            if not (prev_ch.isalnum() or prev_ch == "_"):
                j = i
                has_r = False
                while j < n and j - i < 2 and text[j] in ("r", "R", "b", "B", "f", "F", "u", "U"):
                    if text[j] in ("r", "R"):
                        has_r = True
                    j += 1
                if has_r and j < n and text[j] in ("'", '"'):
                    q = text[j]
                    if ((q == '"' and allow_triple_double) or (q == "'" and allow_triple_single)) and text[j:j + 3] == q * 3:
                        in_triple = q * 3
                        raw_string = True
                        cur_line.append(" " * (j - i + 3))
                        i = j + 3
                        continue
                    if q == "'":
                        in_single = True
                    else:
                        in_double = True
                    raw_string = True
                    cur_line.append(" " * (j - i + 1))
                    i = j + 1
                    continue

        # Triple-quoted strings
        if ch == '"' and allow_triple_double and text[i:i + 3] == '"""':
            in_triple = '"""'
            raw_string = False
            cur_line.append("   ")
            i += 3
            continue
        if ch == "'" and allow_triple_single and text[i:i + 3] == "'''":
            in_triple = "'''"
            raw_string = False
            cur_line.append("   ")
            i += 3
            continue

        # Regular strings / templates
        if ch == "'":
            in_single = True
            raw_string = False
            cur_line.append(" ")
            i += 1
            continue
        if ch == '"':
            in_double = True
            raw_string = False
            cur_line.append(" ")
            i += 1
            continue
        if ch == "`" and is_js:
            in_template = True
            cur_line.append(" ")
            i += 1
            continue
        if ch == "`" and is_go:
            in_go_raw = True
            cur_line.append(" ")
            i += 1
            continue

        # Identifiers (track keywords that may precede a JS regex literal)
        if ch.isalpha() or ch in ("_", "$"):
            j = i + 1
            while j < n and (text[j].isalnum() or text[j] in ("_", "$")):
                j += 1
            word = text[i:j]
            cur_line.append(word)
            regex_allowed = word in REGEX_PRECEDING_KEYWORDS
            last_non_ws = word[-1]
            i = j
            continue

        # Brackets
        if ch in pairs:
            stack_chars.append((ch, lineno))
            cur_line.append(ch)
            regex_allowed = True
            last_non_ws = ch
            i += 1
            continue
        if ch in closing:
            if ch == "}" and stack_chars and stack_chars[-1][0] == "${":
                stack_chars.pop()
                in_template = True
                cur_line.append(" ")
                last_non_ws = "}"
                i += 1
                continue
            if bracket_issue is None:
                if not stack_chars or stack_chars[-1][0] != closing[ch]:
                    bracket_issue = ("SYN-BRACKET-MISMATCH", ch, lineno)
                else:
                    stack_chars.pop()
            elif stack_chars and stack_chars[-1][0] == closing[ch]:
                stack_chars.pop()
            cur_line.append(ch)
            regex_allowed = ch == "}"
            last_non_ws = ch
            i += 1
            continue

        cur_line.append(ch)
        if not ch.isspace():
            if ch == ">" and last_non_ws == "=":
                regex_allowed = True
            elif ch in (",", ";", ":", "=", "!", "&", "|", "?", "+", "-", "*", "%", "^", "~"):
                regex_allowed = True
            else:
                regex_allowed = False
            last_non_ws = ch
        i += 1

    stripped_lines.append("".join(cur_line))
    if bracket_issue is None and stack_chars:
        open_ch, open_ln = stack_chars[-1]
        bracket_issue = ("SYN-BRACKET-UNCLOSED", open_ch, open_ln)
    return bracket_issue, stripped_lines


def _extract_vue_script_blocks(text):
    """Return list of (line_offset, script_body) for each <script> block in a Vue SFC."""
    masked = re.sub(r"<!--.*?-->", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
    blocks = []
    for m in re.finditer(r"<script\b[^>]*>(.*?)</script\s*>", masked, flags=re.I | re.S):
        offset = masked[:m.start(1)].count("\n")
        blocks.append((offset, m.group(1)))
    return blocks


def check_syntax_structure(path, stack, text, is_full_file, new_lines):
    """Offline structural syntax check: JSON parsing, Vue SFC tags & <script>, bracket balance."""
    signals = []
    if not text.strip():
        return signals
    first_line = new_lines[0][0] if new_lines else 1

    if path.lower().endswith(".json") and is_full_file:
        try:
            json.loads(text)
        except json.JSONDecodeError as err:
            signals.append({
                "rule": "SYN-JSON-INVALID",
                "category": "[语法]",
                "priority": "critical",
                "path": path,
                "side": "new",
                "line": max(1, err.lineno),
                "snippet": f"JSON parse error: {err.msg} (col {err.colno})",
                "check": "JSON 文件语法非法，无法解析！核对尾逗号、引号或括号闭合。",
            })
        return signals

    if stack == "vue" and is_full_file:
        no_comments = re.sub(r"<!--.*?-->", "", text, flags=re.S)
        for tag in ("template", "script", "style"):
            opens = len(re.findall(rf"<{tag}\b[^>]*>", no_comments))
            closes = len(re.findall(rf"</{tag}\s*>", no_comments))
            if opens != closes:
                signals.append({
                    "rule": "SYN-VUE-SFC-TAG",
                    "category": "[语法]",
                    "priority": "critical",
                    "path": path,
                    "side": "new",
                    "line": first_line,
                    "snippet": f"<{tag}> opens={opens}, </{tag}> closes={closes}",
                    "check": f"Vue SFC 顶层 <{tag}> 与 </{tag}> 标签数量不匹配，会导致编译失败！",
                })
        for offset, script_body in _extract_vue_script_blocks(text):
            issue, _ = _scan_code_tokens(script_body, "js", line_offset=offset)
            if issue is not None:
                rule_id, ch, ln = issue
                if rule_id == "SYN-BRACKET-MISMATCH":
                    signals.append({
                        "rule": rule_id, "category": "[语法]", "priority": "critical",
                        "path": path, "side": "new", "line": ln,
                        "snippet": f"Unexpected `{ch}` at line {ln} (in <script>)",
                        "check": f"Vue <script> 第 {ln} 行出现未匹配的闭合符号 `{ch}`，疑似语法错误或括号错位！",
                    })
                else:
                    signals.append({
                        "rule": rule_id, "category": "[语法]", "priority": "critical",
                        "path": path, "side": "new", "line": ln,
                        "snippet": f"Unclosed `{ch}` opened at line {ln} (in <script>)",
                        "check": f"Vue <script> 第 {ln} 行打开的 `{ch}` 未闭合，疑似编译/语法错误！",
                    })
        return signals

    if stack in ("java", "js", "react", "flutter", "go", "python") and is_full_file:
        issue, _ = _scan_code_tokens(text, stack)
        if issue is not None:
            rule_id, ch, ln = issue
            if rule_id == "SYN-BRACKET-MISMATCH":
                signals.append({
                    "rule": rule_id,
                    "category": "[语法]",
                    "priority": "critical",
                    "path": path,
                    "side": "new",
                    "line": ln,
                    "snippet": f"Unexpected `{ch}` at line {ln}",
                    "check": f"第 {ln} 行出现未匹配的闭合符号 `{ch}`，疑似语法错误或括号错位！",
                })
            else:
                signals.append({
                    "rule": rule_id,
                    "category": "[语法]",
                    "priority": "critical",
                    "path": path,
                    "side": "new",
                    "line": ln,
                    "snippet": f"Unclosed `{ch}` opened at line {ln}",
                    "check": f"第 {ln} 行打开的 `{ch}` 未闭合，疑似编译/语法错误！",
                })
    return signals


def check_manifest_dependencies(path, new_lines, full_text, repo_meta):
    """Offline dependency CVE & compatibility scanner. Triggered ONLY for changed manifest files."""
    base = Path(path).name.lower()
    if base not in MANIFEST_FILENAMES or not new_lines:
        return []
    signals = []
    added_deps = []  # (ecosystem, name, version_str, lineno)

    if base == "package.json":
        for lineno, text in new_lines:
            m = re.search(r'"([^"]+)"\s*:\s*"([^"]+)"', text)
            if m:
                pkg_name, ver = m.group(1), m.group(2)
                if pkg_name not in ("name", "version", "description", "main", "module", "type", "license"):
                    added_deps.append(("npm", pkg_name, ver, lineno))
        # Determine effective Vue version from full package.json or repo_meta
        vue_ver_raw = repo_meta.get("vue_version", "unknown")
        m_vue = re.search(r'"vue"\s*:\s*"([^"]+)"', full_text)
        if m_vue:
            v_str = m_vue.group(1)
            if re.search(r"(?:^|[~^=\s])2\.", v_str):
                vue_ver_raw = f"vue2 ({v_str})"
            elif re.search(r"(?:^|[~^=\s])3\.", v_str):
                vue_ver_raw = f"vue3 ({v_str})"

        for _, pkg_name, ver, lineno in added_deps:
            vt = parse_version_tuple(ver)
            if vue_ver_raw.startswith("vue2") and vt:
                if pkg_name in ("vue-router", "vuex") and vt[0] >= 4:
                    signals.append({
                        "rule": "DEP-VUE2-INCOMPAT",
                        "category": "[依赖]",
                        "priority": "critical",
                        "path": path, "side": "new", "line": lineno,
                        "snippet": f'"{pkg_name}": "{ver}" (with {vue_ver_raw})',
                        "check": f"当前项目为 Vue 2，但引入了仅支持 Vue 3 的 `{pkg_name}@{ver}`（Vue 2 应使用 v3.x）！",
                    })
                if pkg_name in ("element-plus", "@vue/compiler-sfc"):
                    signals.append({
                        "rule": "DEP-VUE2-INCOMPAT",
                        "category": "[依赖]",
                        "priority": "critical",
                        "path": path, "side": "new", "line": lineno,
                        "snippet": f'"{pkg_name}": "{ver}" (with {vue_ver_raw})',
                        "check": f"当前项目为 Vue 2，引入 `{pkg_name}` 与 Vue 2 不兼容！",
                    })
            elif vue_ver_raw.startswith("vue3") and vt:
                if pkg_name in ("vue-router", "vuex") and vt[0] <= 3:
                    signals.append({
                        "rule": "DEP-VUE3-INCOMPAT",
                        "category": "[依赖]",
                        "priority": "critical",
                        "path": path, "side": "new", "line": lineno,
                        "snippet": f'"{pkg_name}": "{ver}" (with {vue_ver_raw})',
                        "check": f"当前项目为 Vue 3，但引入了 Vue 2 专属的 `{pkg_name}@{ver}`（Vue 3 应使用 v4.x 或 Pinia）！",
                    })
                if pkg_name in ("element-ui", "vue-template-compiler"):
                    signals.append({
                        "rule": "DEP-VUE3-INCOMPAT",
                        "category": "[依赖]",
                        "priority": "critical",
                        "path": path, "side": "new", "line": lineno,
                        "snippet": f'"{pkg_name}": "{ver}" (with {vue_ver_raw})',
                        "check": f"当前项目为 Vue 3，引入 Vue 2 专属包 `{pkg_name}` 将导致构建或运行时崩溃！",
                    })

    elif base == "pom.xml":
        # Match <artifactId> + <version> across new lines or nearby context in full_text
        joined_new = [(ln, txt) for ln, txt in new_lines]
        for idx, (lineno, text) in enumerate(joined_new):
            m_art = re.search(r"<artifactId>([^<]+)</artifactId>", text)
            if m_art:
                art = m_art.group(1).strip()
                ver = None
                for look in range(idx + 1, min(idx + 4, len(joined_new))):
                    m_v = re.search(r"<version>([^<]+)</version>", joined_new[look][1])
                    if m_v:
                        ver = m_v.group(1).strip()
                        break
                if ver:
                    added_deps.append(("java", art, ver, lineno))
                    if art.startswith("spring-boot") and (parse_version_tuple(ver) or (0,))[0] >= 3:
                        jv = parse_version_tuple(repo_meta.get("java_version", ""))
                        if jv and jv[0] < 17:
                            signals.append({
                                "rule": "DEP-JDK-INCOMPAT",
                                "category": "[依赖]",
                                "priority": "critical",
                                "path": path, "side": "new", "line": lineno,
                                "snippet": f"{art}:{ver} (java.version={repo_meta.get('java_version')})",
                                "check": f"Spring Boot 3.x（{ver}）最低要求 Java 17 且已迁至 jakarta.*，与当前项目 JDK {repo_meta.get('java_version')} 不兼容！",
                            })

    elif base in ("build.gradle", "build.gradle.kts"):
        for lineno, text in new_lines:
            m = re.search(r"""['"]([^:'"]+):([^:'"]+):([^:'"]+)['"]""", text)
            if m:
                added_deps.append(("java", m.group(2), m.group(3), lineno))

    elif base == "pubspec.yaml":
        for lineno, text in new_lines:
            m = re.match(r"^\s{2}([a-zA-Z0-9_]+)\s*:\s*['\"]?([^'\"#\n]+)", text)
            if m:
                pkg_name, ver = m.group(1), m.group(2).strip()
                if pkg_name not in ("sdk", "flutter", "path", "git", "url", "ref"):
                    if ver == "any" or ver == "":
                        signals.append({
                            "rule": "DEP-DART-UNPINNED",
                            "category": "[依赖]",
                            "priority": "medium",
                            "path": path, "side": "new", "line": lineno,
                            "snippet": f"{pkg_name}: {ver or '(empty)'}",
                            "check": "pubspec.yaml 依赖未锁定主版本约束（any/空）：拉取破坏性升级时会导致构建不可复现！",
                        })
                    else:
                        added_deps.append(("dart", pkg_name, ver, lineno))

    elif base in ("requirements.txt", "pyproject.toml"):
        for lineno, text in new_lines:
            m = re.search(r"""['"]?([A-Za-z0-9_.-]+)\s*(?:==|>=|~=|<=|<)\s*([0-9][0-9.]*)""", text)
            if m:
                added_deps.append(("python", m.group(1), m.group(2), lineno))

    for eco, name, ver, lineno in added_deps:
        vt = parse_version_tuple(ver)
        if not vt:
            continue
        for rule_eco, rule_pkg, min_safe, prio, note in OFFLINE_CVE_RULES:
            if eco == rule_eco and name.lower() == rule_pkg.lower() and version_lt(vt, min_safe):
                signals.append({
                    "rule": f"DEP-CVE-{rule_pkg.upper().replace('-', '_')}",
                    "category": "[依赖]",
                    "priority": prio,
                    "path": path, "side": "new", "line": lineno,
                    "snippet": f"{name} @ {ver}",
                    "check": note,
                })
    return signals


def scan_hunk_context_signals(file_entry, stack, is_test=False):
    """Detect multi-line patterns inside hunks: N+1 IO inside loops & Go defer-in-loop."""
    signals = []
    path = file_entry["path"]
    if stack not in ("java", "js", "react", "vue", "flutter", "go"):
        return signals
    go_loop_re = re.compile(r"^\s*for\b")
    for hunk in file_entry["hunks"]:
        new_ln = hunk["new_start"]
        in_loop_depth = 0
        loop_countdown = 0
        for raw in hunk["lines"]:
            if raw.startswith("-") and not raw.startswith("---"):
                continue
            is_added = raw.startswith("+") and not raw.startswith("+++")
            code = raw[1:] if is_added else (raw[1:] if raw.startswith(" ") else raw)
            stripped = code.strip()
            if LOOP_START_RE.search(stripped) or (stack == "go" and go_loop_re.search(stripped)):
                in_loop_depth += 1
                loop_countdown = 12
            if is_added and in_loop_depth > 0:
                if not is_test and IO_IN_LOOP_RE.search(stripped):
                    signals.append({
                        "rule": "PERF-N-PLUS-ONE",
                        "category": "[性能]",
                        "priority": "high",
                        "path": path, "side": "new", "line": new_ln,
                        "snippet": stripped[:160],
                        "check": "疑似在循环体内执行数据库查询或远程 HTTP/RPC 调用（N+1 性能风险）：核对循环规模，能否改为批量查询/批量接口？",
                    })
                if stack == "go" and stripped.startswith("defer "):
                    signals.append({
                        "rule": "GO-DEFER-IN-LOOP",
                        "category": "[资源泄漏]",
                        "priority": "high",
                        "path": path, "side": "new", "line": new_ln,
                        "snippet": stripped[:160],
                        "check": "Go 循环体内使用 defer：defer 要等到整个外层函数返回才执行，循环打开的句柄/连接会持续堆积引发泄漏！",
                    })
            if loop_countdown > 0:
                loop_countdown -= 1
                if loop_countdown == 0:
                    in_loop_depth = 0
            if not raw.startswith("\\"):
                new_ln += 1
    return signals


def _analyze_brace_complexity(path, stack, added_line_set, raw_lines, stripped_lines, line_offset=0):
    """Brace-depth & function-length analysis on comment/string/regex-stripped lines."""
    signals = []
    max_indent_line = None
    max_depth = 0
    depth = 0
    func_start = None
    func_name = None
    func_brace_depth = None
    threshold = 6 if stack == "java" else 5
    base_offset = 2 if stack == "java" else 1

    for i, clean_line in enumerate(stripped_lines):
        idx = i + 1 + line_offset
        orig = raw_lines[i].strip() if i < len(raw_lines) else clean_line.strip()
        stripped = clean_line.strip()
        if not stripped:
            continue
        if func_start is None:
            m_fn = FUNC_DEF_RE.search(stripped)
            if m_fn and "{" in stripped:
                func_start = idx
                func_name = m_fn.group(1) or m_fn.group(3) or m_fn.group(5) or "anonymous"
                func_brace_depth = depth
        opens = stripped.count("{")
        closes = stripped.count("}")
        depth = max(0, depth + opens - closes)
        if idx in added_line_set and depth >= threshold and depth > max_depth:
            max_depth = depth
            max_indent_line = (idx, orig[:120], depth - base_offset)
        if func_start is not None and func_brace_depth is not None and depth <= func_brace_depth and closes > 0:
            func_len = idx - func_start + 1
            if func_len >= 80 and any(func_start <= ln <= idx for ln in added_line_set):
                signals.append({
                    "rule": "MAINT-LONG-FUNC",
                    "category": "[可维护性]",
                    "priority": "medium",
                    "path": path, "side": "new", "line": func_start,
                    "snippet": f"{func_name}(): {func_len} lines ({func_start}–{idx})",
                    "check": f"变更触达的函数 `{func_name}` 长达 {func_len} 行（>=80 行）：核对是否混杂多个职责导致难以测试与维护？",
                })
            func_start = func_name = func_brace_depth = None

    if max_indent_line is not None:
        ln, snip, nesting = max_indent_line
        signals.append({
            "rule": "MAINT-DEEP-NESTING",
            "category": "[可维护性]",
            "priority": "medium",
            "path": path, "side": "new", "line": ln,
            "snippet": f"nesting={nesting}: {snip}",
            "check": f"控制流嵌套深度达到 {nesting} 层（>=4 层）：建议核对能否通过早返回（Guard Clause）或提取子步骤降低维护复杂度。",
        })
    return signals


def analyze_complexity(path, stack, new_lines, full_text, is_full_file, is_test=False):
    """Quantitative maintainability checks: deep nesting (>=4), long functions (>=80), many params (>=6)."""
    signals = []
    if is_test or stack not in ("java", "js", "react", "vue", "flutter", "go", "python") or not new_lines:
        return signals
    added_line_set = {ln for ln, _ in new_lines}
    py_def_re = re.compile(r"^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)")

    # 1. Parameter count on newly added function signatures
    for ln, text in new_lines:
        stripped = text.strip()
        if not stripped or stripped.startswith(("//", "*", "/*", "<!--", "#", "import ", "package ", "from ")):
            continue
        if stack == "python":
            m_py = py_def_re.match(text)
            if m_py:
                fn_name = m_py.group(2)
                params = [p.strip() for p in m_py.group(3).split(",")
                          if p.strip() and p.strip().split("=")[0].strip() not in ("self", "cls", "*", "/")]
                if len(params) >= 6:
                    signals.append({
                        "rule": "MAINT-MANY-PARAMS",
                        "category": "[可维护性]",
                        "priority": "medium",
                        "path": path, "side": "new", "line": ln,
                        "snippet": f"{fn_name}({len(params)} params)",
                        "check": f"函数 `{fn_name}` 参数多达 {len(params)} 个（>=6）：调用方极易传错顺序，核对是否应收敛为参数对象/dataclass？",
                    })
            continue
        m_fn = FUNC_DEF_RE.search(stripped)
        if m_fn:
            fn_name = m_fn.group(1) or m_fn.group(3) or m_fn.group(5)
            params_raw = m_fn.group(2) or m_fn.group(4) or m_fn.group(6) or ""
            params = [p.strip() for p in params_raw.split(",") if p.strip()]
            if len(params) >= 6:
                signals.append({
                    "rule": "MAINT-MANY-PARAMS",
                    "category": "[可维护性]",
                    "priority": "medium",
                    "path": path, "side": "new", "line": ln,
                    "snippet": f"{fn_name}({len(params)} params)",
                    "check": f"函数 `{fn_name}` 参数多达 {len(params)} 个（>=6）：调用方极易传错顺序，核对是否应收敛为参数对象/DTO？",
                })

    if not is_full_file:
        return signals

    if stack == "vue":
        for offset, script_body in _extract_vue_script_blocks(full_text):
            _, stripped_lines = _scan_code_tokens(script_body, "js", line_offset=offset)
            signals.extend(_analyze_brace_complexity(
                path, "js", added_line_set, script_body.splitlines(), stripped_lines, line_offset=offset
            ))
        return signals

    if stack == "python":
        raw_lines = full_text.splitlines()
        func_start = None
        func_name = None
        func_indent = None

        def flush_py_func(end_ln):
            if func_start is not None:
                func_len = end_ln - func_start + 1
                if func_len >= 80 and any(func_start <= ln <= end_ln for ln in added_line_set):
                    signals.append({
                        "rule": "MAINT-LONG-FUNC",
                        "category": "[可维护性]",
                        "priority": "medium",
                        "path": path, "side": "new", "line": func_start,
                        "snippet": f"{func_name}(): {func_len} lines ({func_start}–{end_ln})",
                        "check": f"变更触达的函数 `{func_name}` 长达 {func_len} 行（>=80 行）：核对是否混杂多个职责导致难以测试与维护？",
                    })

        for idx, line in enumerate(raw_lines, 1):
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            indent = len(line) - len(line.lstrip(" "))
            if func_start is not None and indent <= func_indent:
                flush_py_func(idx - 1)
                func_start = func_name = func_indent = None
            m_py = py_def_re.match(line)
            if m_py and func_start is None:
                func_start = idx
                func_name = m_py.group(2)
                func_indent = len(m_py.group(1))
        if func_start is not None:
            flush_py_func(len(raw_lines))
        return signals

    _, stripped_lines = _scan_code_tokens(full_text, stack)
    signals.extend(_analyze_brace_complexity(path, stack, added_line_set, full_text.splitlines(), stripped_lines))
    return signals


def normalize_code_line(line):
    s = re.sub(r"//.*$", "", line).strip()
    if not s or s.startswith(("/*", "*", "*/", "import ", "package ", "export ", "from ")):
        return ""
    if s in ("{", "}", "});", ");", "],", "},", "else {", "} else {"):
        return ""
    s = re.sub(r"""(['"`])(?:\\.|(?!\1).)*\1""", "STR", s)
    s = re.sub(r"\b\d+(?:\.\d+)?\b", "NUM", s)
    s = re.sub(r"\s+", " ", s)
    return s


def detect_duplicate_blocks(file_texts, min_lines=12):
    """Quantitative duplicate code detector (>=12 normalized substantive lines, intra- & cross-file)."""
    # Build per-file normalized sequence of (orig_lineno, norm_text)
    index = defaultdict(list)  # hash -> list of (path, start_line, end_line, start_idx)
    file_seqs = {}
    for path, text, added_set in file_texts:
        seq = []
        for ln, raw in enumerate(text.splitlines(), 1):
            norm = normalize_code_line(raw)
            if norm:
                seq.append((ln, norm))
        if len(seq) < min_lines:
            continue
        file_seqs[path] = (seq, added_set)
        for i in range(len(seq) - min_lines + 1):
            window = seq[i:i + min_lines]
            # Only report duplicates touching at least one added line
            if not any(ln in added_set for ln, _ in window):
                continue
            key = hashlib.sha1("\n".join(t for _, t in window).encode("utf-8")).hexdigest()
            index[key].append((path, window[0][0], window[-1][0], i))

    duplicates = []
    reported_pairs = set()
    for occurrences in index.values():
        if len(occurrences) < 2:
            continue
        # Compare first occurrence with subsequent non-overlapping occurrences
        base_p, base_s, base_e, base_i = occurrences[0]
        for other_p, other_s, other_e, other_i in occurrences[1:]:
            if base_p == other_p and abs(base_i - other_i) < min_lines:
                continue
            pair_bucket = tuple(sorted([(base_p, base_s // min_lines), (other_p, other_s // min_lines)]))
            if pair_bucket in reported_pairs:
                continue
            reported_pairs.add(pair_bucket)
            # Extend match length
            seq_a = file_seqs[base_p][0]
            seq_b = file_seqs[other_p][0]
            length = min_lines
            while (base_i + length < len(seq_a) and other_i + length < len(seq_b)
                   and seq_a[base_i + length][1] == seq_b[other_i + length][1]):
                length += 1
            end_a = seq_a[base_i + length - 1][0]
            end_b = seq_b[other_i + length - 1][0]
            duplicates.append({
                "rule": "MAINT-DUPLICATE-BLOCK",
                "category": "[可维护性]",
                "priority": "medium",
                "path": other_p,
                "side": "new",
                "line": other_s,
                "snippet": f"{length} substantive lines duplicated: {base_p}:{base_s}–{end_a} <-> {other_p}:{other_s}–{end_b}",
                "check": f"定量检出连续 {length} 行实质代码重复（与 `{base_p}:{base_s}–{end_a}` 相同，>=12 行门槛）：核对是否为同一业务规则复制粘贴，确认是否应抽离复用！",
            })
            if len(duplicates) >= 10:
                return duplicates
    return duplicates


def scan_signals(file_entry, stack, repo_meta, full_text="", is_full_file=False, is_test=False):
    signals = []
    seen = set()
    vue_version = repo_meta.get("vue_version", "unknown") if isinstance(repo_meta, dict) else str(repo_meta)
    react_present = isinstance(repo_meta, dict) and repo_meta.get("react_version", "unknown") != "unknown"
    sb_ver = repo_meta.get("spring_boot_version", "unknown") if isinstance(repo_meta, dict) else "unknown"
    is_sb3 = sb_ver.startswith("3.")
    is_vue2 = vue_version.startswith("vue2")
    is_xml = file_entry["path"].lower().endswith(".xml")
    has_java_aop = bool(JAVA_AOP_ANNOTATION_RE.search(full_text)) if full_text else False
    has_flutter_scroll = bool(FLUTTER_SCROLL_RE.search(full_text)) if full_text else False

    for rule_id, category, rule_stack, severity, side, regex, question in RADAR_RULES:
        if is_test and rule_id in TEST_SUPPRESSED_RULES:
            continue
        if rule_stack == "vue2":
            if not (stack == "vue" and (is_vue2 or vue_version == "unknown")):
                continue
        elif rule_stack == "react":
            if not (stack == "react" or (stack == "js" and react_present)):
                continue
        elif rule_stack == "js":
            if stack not in ("js", "vue", "react"):
                continue
        elif rule_stack not in ("common", stack):
            continue

        # File-level false-positive guards
        if rule_id == "JV-TX-SELF" and not has_java_aop:
            continue
        if rule_id == "FL-SCROLL-EXPANDED" and not has_flutter_scroll:
            continue
        if rule_id == "JV-SB3-JAVAX" and not is_sb3:
            continue

        lines = file_entry["new_lines"] if side == "new" else file_entry["old_lines"]
        for lineno, text in lines:
            stripped = text.strip()
            if not stripped or stripped.startswith(("//", "*", "/*", "<!--", "#", "--")):
                continue
            if rule_id == "SEC-SQL-INJ" and not is_xml:
                if SPRING_PROP_RE.search(text):
                    continue
                if "${" in text and not SQL_CONTEXT_RE.search(text):
                    continue
            if regex.search(text):
                key = (rule_id, side, lineno)
                if key in seen:
                    continue
                seen.add(key)
                signals.append({
                    "rule": rule_id,
                    "category": category,
                    "priority": severity,
                    "path": file_entry["path"],
                    "side": side,
                    "line": lineno,
                    "snippet": stripped[:160],
                    "check": question,
                })
    return signals


def extract_symbols(file_entry):
    symbols = []
    seen = set()
    for hunk in file_entry["hunks"]:
        ctx = hunk["context_symbol"]
        if ctx:
            for pat in SYMBOL_PATTERNS:
                for m in pat.finditer(ctx):
                    name = m.group(1)
                    if name not in COMMON_IGNORE_SYMBOLS and name not in seen:
                        seen.add(name)
                        symbols.append(name)
    for _, text in file_entry["new_lines"] + file_entry["old_lines"]:
        for pat in SYMBOL_PATTERNS:
            for m in pat.finditer(text):
                name = m.group(1)
                if name not in COMMON_IGNORE_SYMBOLS and len(name) >= 3 and name not in seen:
                    seen.add(name)
                    symbols.append(name)
    # Prioritize REST route paths first for cross-end verification
    symbols.sort(key=lambda s: (0 if s.startswith("/") else 1))
    return symbols[:12]


def risk_score(path, stack, signals, added_count, deleted_count, is_test=False):
    score = 0
    if not is_test and HIGH_RISK_PATH_RE.search(path):
        score += 30
    has_critical = False
    for s in signals:
        if s["priority"] == "critical":
            has_critical = True
        score += {"critical": 25, "high": 12, "medium": 5}.get(s["priority"], 3)
    if stack in ("java", "flutter", "vue", "react", "js", "sql", "python", "go"):
        score += 5
    score += min(20, (added_count + deleted_count) // 25)
    if is_test and not has_critical:
        score = min(score // 2, 12)
    return score


def format_file_diff(file_entry, max_lines=160):
    old_hdr = f"--- a/{file_entry['old_path']}" if file_entry["old_path"] else "--- /dev/null"
    new_hdr = f"+++ b/{file_entry['new_path']}" if file_entry["new_path"] else "+++ /dev/null"
    out = [old_hdr, new_hdr]
    count = 0
    truncated = False
    for hunk in file_entry["hunks"]:
        out.append(hunk["header"])
        for line in hunk["lines"]:
            if count >= max_lines:
                truncated = True
                break
            out.append(line)
            count += 1
        if truncated:
            out.append("... [hunk truncated in brief; read full file in workspace]")
            break
    return "\n".join(out)


def build_batches(file_summaries, max_files=6, max_changed_lines=500):
    batches = []
    current = []
    current_lines = 0
    for item in file_summaries:
        lines = item["added"] + item["deleted"]
        if current and (len(current) >= max_files or current_lines + lines > max_changed_lines):
            batches.append(current)
            current = []
            current_lines = 0
        current.append(item)
        current_lines += lines
    if current:
        batches.append(current)
    return batches


def select_references(stacks, manifests_changed):
    refs = ["references/common.md", "references/contracts.md", "references/conventions.md", "references/report.md"]
    if manifests_changed:
        refs.append("references/dependencies.md")
    if "java" in stacks:
        refs.append("references/java.md")
    if "js" in stacks or "vue" in stacks or "react" in stacks:
        refs.append("references/javascript.md")
        refs.append("references/frontend.md")
    if "vue" in stacks:
        refs.append("references/vue.md")
    if "flutter" in stacks:
        refs.append("references/flutter.md")
    return refs


def render_brief_markdown(brief):
    rm = brief["repo_meta"]
    meta_parts = [
        f"Vue=`{rm['vue_version']}`",
        f"React=`{rm.get('react_version', 'unknown')}`",
        f"Java=`{rm['java_version']}`",
        f"Spring=`{rm['spring']}`" + (f" ({rm['spring_boot_version']})" if rm.get("spring_boot_version", "unknown") != "unknown" else ""),
        f"MyBatis=`{rm['mybatis']}`",
        f"JPA=`{rm['jpa']}`",
        f"Flutter SDK=`{rm['flutter_sdk']}`",
    ]
    if rm.get("python"):
        meta_parts.append("Python=`True`")
    if rm.get("go_version", "unknown") != "unknown":
        meta_parts.append(f"Go=`{rm['go_version']}`")

    lines = [
        f"# 评审预处理简报（Target: `{brief['target']}`）",
        "",
        f"- **模式**：`{brief['mode']}` · **目标文件**：{len(brief['files'])} 个 · **目标行总数**：{brief['total_target_lines']} 行 · **跳过二进制/锁文件**：{len(brief['skipped_files'])} 个",
        f"- **检测到的技术栈**：{', '.join(brief['stacks']) or '通用'} · **依赖清单是否改动**：{'是（已触发依赖安全与兼容检查）' if brief['manifests_changed'] else '否（本次跳过依赖检查）'}",
        f"- **仓库环境元数据**：{', '.join(meta_parts)}",
        f"- **本地项目规则文件**：{', '.join(rm['project_rules']) or '未发现'}",
        f"- **本次只需加载的参考手册**：{', '.join(f'`{r}`' for r in brief['recommended_references'])}",
        "",
    ]

    if brief["commits"]:
        lines.extend(["## 0. 本分支提交意图（用于核对业务漏洞与需求偏离）", ""])
        for c in brief["commits"]:
            lines.append(f"- `{c}`")
        lines.append("")

    lines.extend(["## 1. 静态雷达红灯线索（8 大维度，必须逐条核实上下文，严禁忽略）", ""])
    all_signals = brief["signals"]
    if not all_signals:
        lines.append("本次未命中静态正则/结构/重复/依赖红灯；仍须按下方批次通读函数全文，排查语法、兜底、业务漏洞、安全、死循环/资源泄漏与性能。")
    else:
        lines.append("| 维度 | 级别 | 规则 | 位置 | 代码片段 | 必查问题 |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for s in all_signals:
            loc = f"`{s['path']}:{s['line']}` ({'旧' if s['side'] == 'old' else '新'})"
            snip = s["snippet"].replace("|", "\\|").replace("`", "'")
            lines.append(f"| {s['category']} | {s['priority']} | `{s['rule']}` | {loc} | `{snip}` | {s['check']} |")

    lines.extend(["", "## 2. 按风险排序的评审批次与调用方查证线索", ""])
    for idx, batch in enumerate(brief["batches"], 1):
        lines.append(f"### 批次 {idx}（{len(batch)} 个文件）")
        for f in batch:
            syms = ", ".join(f"`{s}`" for s in f["changed_symbols"]) or "无显著导出/方法签名变更"
            test_tag = " [test]" if f.get("is_test") else ""
            lines.append(
                f"- **`{f['path']}`** [{f['stack']}]{test_tag} · 风险分 `{f['risk_score']}` · +{f['added']}/-{f['deleted']} 行 · 红灯 {f['signal_count']} 条"
            )
            lines.append(f"  - 变更符号（请核对调用方/另一端消费者）：{syms}")
            callers = f.get("callers") or {}
            if callers:
                lines.append("  - 外部调用方索引（read-only `git grep`）：")
                for sym, hits in callers.items():
                    joined = "; ".join(f"`{h}`" for h in hits[:3])
                    lines.append(f"    - `{sym}` → {joined}")
        lines.append("")

    if brief["skipped_files"]:
        lines.append("## 3. 自动跳过的二进制文件")
        for sp in brief["skipped_files"]:
            lines.append(f"- `{sp}`")
        lines.append("")

    lines.extend([
        "## 4. 产出文件说明（禁止手算行号）",
        f"- 目标行清单（传给 `render_report.py --manifest`）：`{brief['artifacts']['targets']}`",
        f"- 覆盖明细骨架（直接复制到 `report.json` 的 `coverage` 并补写每段 `note`）：`{brief['artifacts']['coverage_skeleton']}`",
        f"- 完整 JSON 简报（含每个文件的标准 diff 片段，可直接用于 `change` 字段）：`{brief['artifacts']['brief_json']}`",
    ])
    return "\n".join(lines) + "\n"


def prepare(diff_text, *, mode, target, out_dir, repo_dir=None, commits=None,
            max_files_per_batch=6, max_lines_per_batch=500, snapshot_ref=None):
    out_path = Path(out_dir).resolve()
    out_path.mkdir(parents=True, exist_ok=True)
    parsed = parse_unified_diff(diff_text)
    changed_paths = [e["path"] for e in parsed if e.get("path")]
    repo_meta = detect_repo_metadata(repo_dir, changed_paths=changed_paths)
    if snapshot_ref is None and repo_dir is not None and mode != "workspace":
        snapshot_ref = resolve_snapshot_ref(mode, target=target)

    targets_ranges = []
    coverage_lines = []
    reviewed_files = []
    skipped_files = []
    file_summaries = []
    all_signals = []
    stacks = set()
    manifests_changed = False
    dup_inputs = []

    for entry in parsed:
        path = entry["path"]
        if entry["binary"] or is_binary_file(path):
            skipped_files.append(path)
            continue

        new_spans = compress_line_numbers([ln for ln, _ in entry["new_lines"]])
        old_spans = compress_line_numbers([ln for ln, _ in entry["old_lines"]])
        if not new_spans and not old_spans:
            continue

        reviewed_files.append(path)
        stack = detect_file_stack(path)
        if stack != "other":
            stacks.add(stack)
        test_file = is_test_file(path)
        lock_or_gen = is_lock_or_generated(path)

        is_manifest = Path(path).name.lower() in MANIFEST_FILENAMES
        if is_manifest:
            manifests_changed = True

        full_text, is_full_file = read_file_content(repo_dir, path, entry, snapshot_ref=snapshot_ref)
        file_signals = []
        if not lock_or_gen:
            file_signals.extend(scan_signals(entry, stack, repo_meta, full_text, is_full_file, is_test=test_file))
            file_signals.extend(scan_hunk_context_signals(entry, stack, is_test=test_file))
            file_signals.extend(check_syntax_structure(path, stack, full_text, is_full_file, entry["new_lines"]))
        if is_manifest:
            file_signals.extend(check_manifest_dependencies(path, entry["new_lines"], full_text, repo_meta))
        elif not lock_or_gen:
            file_signals.extend(analyze_complexity(path, stack, entry["new_lines"], full_text, is_full_file, is_test=test_file))
            if entry["new_lines"] and not test_file:
                dup_inputs.append((path, full_text, {ln for ln, _ in entry["new_lines"]}))

        all_signals.extend(file_signals)
        changed_symbols = [] if lock_or_gen else extract_symbols(entry)

        for start, end in old_spans:
            targets_ranges.append({"path": path, "side": "old", "from": start, "to": end})
            coverage_lines.append({
                "path": path, "side": "old", "from": start, "to": end,
                "status": "reviewed",
                "note": "待填写：记录实际核对的删除影响与调用方验证结果",
            })
        for start, end in new_spans:
            targets_ranges.append({"path": path, "side": "new", "from": start, "to": end})
            coverage_lines.append({
                "path": path, "side": "new", "from": start, "to": end,
                "status": "reviewed",
                "note": "待填写：记录实际核对的分支、调用方与规则检查结果",
            })

        added_count = len(entry["new_lines"])
        deleted_count = len(entry["old_lines"])
        score = 1 if lock_or_gen else risk_score(path, stack, file_signals, added_count, deleted_count, is_test=test_file)
        file_summaries.append({
            "path": path,
            "stack": stack,
            "is_test": test_file,
            "added": added_count,
            "deleted": deleted_count,
            "signal_count": len(file_signals),
            "risk_score": score,
            "changed_symbols": changed_symbols,
            "callers": {},
            "diff": format_file_diff(entry),
        })

    dup_signals = detect_duplicate_blocks(dup_inputs, min_lines=12)
    if dup_signals:
        all_signals.extend(dup_signals)
        dup_by_path = defaultdict(int)
        for ds in dup_signals:
            dup_by_path[ds["path"]] += 1
        for fs in file_summaries:
            extra = dup_by_path.get(fs["path"], 0)
            if extra:
                fs["signal_count"] += extra
                fs["risk_score"] += extra * 5

    file_summaries.sort(key=lambda item: (-item["risk_score"], item["path"]))

    # Build bounded read-only caller index for highest-risk non-test files
    if repo_dir is not None:
        caller_budget = 24
        for fs in file_summaries:
            if caller_budget <= 0:
                break
            if fs["is_test"] or not fs["changed_symbols"]:
                continue
            per_file_cap = min(5, caller_budget)
            found = find_symbol_callers(
                repo_dir, snapshot_ref, fs["path"], fs["changed_symbols"],
                max_symbols=per_file_cap, max_hits=5,
            )
            fs["callers"] = found
            caller_budget -= min(per_file_cap, len(fs["changed_symbols"]))

    prio_order = {"critical": 0, "high": 1, "medium": 2}
    all_signals.sort(key=lambda s: (prio_order.get(s["priority"], 9), s["category"], s["path"], s["line"]))

    total_target_lines = sum(r["to"] - r["from"] + 1 for r in targets_ranges)
    targets_doc = {
        "target": target,
        "exhaustive": len(skipped_files) == 0,
        "ranges": targets_ranges,
    }
    coverage_skeleton = {
        "mode": mode,
        "target": target,
        "state": "complete" if (total_target_lines > 0 and not skipped_files) else ("partial" if total_target_lines > 0 else "unavailable"),
        "reviewed": sorted(reviewed_files),
        "skipped": sorted(skipped_files),
        "lines": coverage_lines,
    }

    targets_path = out_path / "targets.json"
    skeleton_path = out_path / "coverage_skeleton.json"
    brief_json_path = out_path / "review_brief.json"
    brief_md_path = out_path / "review_brief.md"

    batches = build_batches(file_summaries, max_files=max_files_per_batch, max_changed_lines=max_lines_per_batch)
    brief = {
        "mode": mode,
        "target": target,
        "total_target_lines": total_target_lines,
        "stacks": sorted(stacks),
        "manifests_changed": manifests_changed,
        "commits": commits or [],
        "repo_meta": repo_meta,
        "recommended_references": select_references(stacks, manifests_changed),
        "signal_count": len(all_signals),
        "signals": all_signals,
        "files": file_summaries,
        "batches": [[{k: v for k, v in f.items() if k != "diff"} for f in b] for b in batches],
        "skipped_files": sorted(skipped_files),
        "artifacts": {
            "targets": str(targets_path),
            "coverage_skeleton": str(skeleton_path),
            "brief_json": str(brief_json_path),
            "brief_md": str(brief_md_path),
        },
    }

    targets_path.write_text(json.dumps(targets_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    skeleton_path.write_text(json.dumps(coverage_skeleton, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    brief_json_path.write_text(json.dumps(brief, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    brief_md_path.write_text(render_brief_markdown(brief), encoding="utf-8")
    return brief


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, help="Read-only Git repository root")
    parser.add_argument("--range", dest="diff_range", help="Git diff range, e.g. base...head")
    parser.add_argument("--commit", help="Single Git commit SHA")
    parser.add_argument("--staged", action="store_true", help="Review staged index changes")
    parser.add_argument("--workspace", action="store_true", help="Review working tree vs HEAD")
    parser.add_argument("--patch", type=Path, help="Offline unified diff patch file")
    parser.add_argument("--target", help="Explicit snapshot target identifier")
    parser.add_argument("--out", type=Path, required=True, help="Output directory for review artifacts")
    parser.add_argument("--batch-size", type=int, default=6, help="Max files per review batch")
    parser.add_argument("--batch-lines", type=int, default=500, help="Max changed lines per batch")
    args = parser.parse_args()

    try:
        commits = []
        snapshot_ref = None
        if args.patch:
            diff_text = args.patch.read_text(encoding="utf-8", errors="replace")
            mode = "patch"
            target = args.target or f"patch:{args.patch.name}"
        else:
            if not args.repo:
                raise ValueError("--repo is required unless --patch is provided")
            if args.diff_range:
                mode, target = "range", args.target or args.diff_range
                commits = run_git_commits(args.repo, diff_range=args.diff_range)
            elif args.commit:
                mode, target = "commit", args.target or args.commit
                commits = run_git_commits(args.repo, commit=args.commit)
            elif args.staged:
                mode, target = "staged", args.target or "staged"
            elif args.workspace:
                mode, target = "workspace", args.target or "workspace"
            else:
                raise ValueError("Provide --range, --commit, --staged, --workspace, or --patch")
            snapshot_ref = resolve_snapshot_ref(
                mode, diff_range=args.diff_range, commit=args.commit,
                staged=args.staged, workspace=args.workspace, target=target,
            )
            diff_text = run_git_diff(
                args.repo, diff_range=args.diff_range, staged=args.staged,
                workspace=args.workspace, commit=args.commit,
            )

        brief = prepare(
            diff_text,
            mode=mode,
            target=target,
            out_dir=args.out,
            repo_dir=args.repo,
            commits=commits,
            max_files_per_batch=max(1, args.batch_size),
            max_lines_per_batch=max(50, args.batch_lines),
            snapshot_ref=snapshot_ref,
        )
        print(json.dumps({
            "target": brief["target"],
            "mode": brief["mode"],
            "files": len(brief["files"]),
            "total_target_lines": brief["total_target_lines"],
            "batches": len(brief["batches"]),
            "signals": brief["signal_count"],
            "manifests_changed": brief["manifests_changed"],
            "stacks": brief["stacks"],
            "recommended_references": brief["recommended_references"],
            "artifacts": brief["artifacts"],
        }, ensure_ascii=False))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        parser.exit(1, f"prepare_review failed: {error}\n")


if __name__ == "__main__":
    main()
