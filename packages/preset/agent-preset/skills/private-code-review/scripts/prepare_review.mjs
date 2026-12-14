/**
 * Node.js twin of prepare_review.py — zero external dependencies (Node 20+ built-ins only).
 * Strictly read-only on the repository: runs read-only git diff/log/show/grep, enumerates exact
 * target line ranges (targets.json + coverage_skeleton.json), detects tech stacks, runs 8-dimension
 * offline static radar & complexity/duplication/CVE checks, builds risk-ordered batches, and writes
 * review_brief.md + review_brief.json.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/u
const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.pdf',
  '.zip', '.tar', '.gz', '.jar', '.war', '.class', '.so', '.dylib', '.dll',
  '.exe', '.wasm', '.ttf', '.otf', '.woff', '.woff2', '.mp4', '.mp3',
])
const LOCK_OR_GENERATED_RE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|pubspec\.lock|gradle\.lockfile|Cargo\.lock|.*\.g\.dart|.*\.freezed\.dart|.*\.pb\.dart|.*\.min\.js|.*\.min\.css)$/u
const MANIFEST_FILENAMES = new Set([
  'package.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'pubspec.yaml',
  'pyproject.toml', 'requirements.txt', 'go.mod',
])
const TEST_PATH_RE = /(?:^|\/)(?:test|tests|__tests__|spec|specs|fixtures|__fixtures__|mocks|__mocks__|e2e)\/|(?:^|\/)src\/test\/|\.(?:spec|test)\.[A-Za-z0-9]+$|(?:Test|Tests)\.(?:java|kt)$|_test\.(?:dart|go|py)$|(?:^|\/)test_[^/]+\.py$/iu
const TEST_SUPPRESSED_RULES = new Set([
  'SEC-HARDCODED-SECRET', 'SEC-SENSITIVE-LOG', 'PERF-SQL-SELECT-STAR', 'PERF-SQL-LEADING-LIKE',
  'PERF-N-PLUS-ONE', 'LOOP-UNBOUNDED', 'MAINT-LONG-FUNC', 'MAINT-DEEP-NESTING',
  'MAINT-MANY-PARAMS', 'MAINT-DUPLICATE-BLOCK', 'JS-FETCH-OK', 'JS-UNSAFE-PARSE',
  'JS-PROMISE-ALL', 'FL-PLATFORM-IO',
])
const HIGH_RISK_PATH_RE = /(?:auth|login|token|jwt|perm|acl|security|guard|middleware|pay|payment|order|bill|money|price|amount|wallet|ledger|refund|trade|settlement|tx|transaction|dao|mapper|repository|migration|schema|sql|controller|endpoint|router|api|dto|vo|protocol|contract|sync|cache|lock|queue|worker|package\.json|pom\.xml|build\.gradle|pubspec\.yaml)/iu

// [id, category, stack, priority, side, regex, question]
const RADAR_RULES = [
  ['SYN-ASSIGN-IN-COND', '[语法]', 'common', 'high', 'new', /\bif\s*\(\s*[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?\s*=(?!=|>)\s*[^=)]+\)/, '条件判断 if (...) 中疑似误写单等号赋值 `=` 而非 `==`/`===`：核对是否为语法/逻辑笔误？'],
  ['SYN-DUP-SEMICOLON-CTRL', '[语法]', 'common', 'high', 'new', /\b(?:if|for|while)\s*\([^)]*\)\s*;/, '控制语句 if/for/while 括号后紧跟空分号 `;`：后续代码块将无条件执行，核对是否为笔误？'],
  ['JV-TX-SELF', '[业务]', 'java', 'high', 'new', /\bthis\.[A-Za-z_]\w*\s*\(/, '类内直接 this.xxx() 调用：核对所在类是否有 @Transactional / AOP 注解，是否绕过了 Spring 代理？'],
  ['JV-TX-ROLLBACK', '[业务]', 'java', 'high', 'new', /@Transactional\b(?!.*rollbackFor)/, '@Transactional 未显式声明 rollbackFor：核对是否会抛出受检异常导致事务不回滚？'],
  ['JV-EQ-STR', '[业务]', 'java', 'high', 'new', /(?:==|!=)\s*"[^"]*"|"[^"]*"\s*(?:==|!=)/, 'Java 使用 == / != 比较字符串字面量：核对是否应改用 Objects.equals / .equals？'],
  ['JV-BIGDEC-EQ', '[业务]', 'java', 'high', 'new', /\b(?:amount|price|money|balance|fee|rate|total|cost|tax|qty|quantity|decimal)\w*\.equals\s*\(/i, '疑似对 BigDecimal 使用 .equals()（0.0 与 0.00 为 false）：核对是否应使用 compareTo(...) == 0？'],
  ['JV-CONC-SHARED', '[业务]', 'java', 'high', 'new', /\b(?:SimpleDateFormat|static\s+(?:final\s+)?(?:HashMap|ArrayList|HashSet|LinkedList))\b/, '疑似共享非线程安全实例（SimpleDateFormat / static 可变集合）：核对是否会并发读写？'],
  ['JV-ATOMIC-RMW', '[业务]', 'java', 'high', 'new', /\.\s*set\s*\([^)]*\.\s*get\s*\(\s*\)/, '疑似对 Atomic 变量做 get()+set() 非原子复合更新：核对并发下是否丢更新？'],
  ['JV-JDBC-NULL', '[兜底]', 'java', 'medium', 'new', /\.\s*get(?:Int|Long|Double|Float|Boolean|Short)\s*\(/, 'JDBC 基本类型 getter 读取可空列会返回 0/false：核对是否需要 wasNull() 或包装类型？'],
  ['JV-UPDATE-RET', '[业务]', 'java', 'high', 'new', /^\s*(?:[\w.]+\.)?(?:executeUpdate|updateById|updateByPrimaryKey|compareAndSet)\s*\(/, '疑似忽略更新/CAS 返回值：核对乐观锁/条件更新返回 0 行或 false 时是否误报成功？'],
  ['JV-EMPTY-CATCH', '[兜底]', 'java', 'high', 'new', /catch\s*\([^)]+\)\s*\{\s*(?:\/\/[^\n]*)?\s*\}/, '空 catch 块：核对是否静默吞掉了关键业务异常？'],
  ['JV-RESOURCE-OPEN', '[资源泄漏]', 'java', 'high', 'new', /\b(?:new\s+(?:FileInputStream|FileOutputStream|FileReader|FileWriter|BufferedReader|BufferedWriter|Socket)|Files\.lines|DriverManager\.getConnection|Executors\.new\w+ThreadPool)\s*\(/, '打开了流/连接/线程池资源：核对是否在 try-with-resources 中关闭或 shutdown()？'],
  ['JV-SB3-JAVAX', '[依赖]', 'java', 'critical', 'new', /^\s*import\s+javax\.(?:persistence|servlet|validation|transaction|annotation\.(?:PostConstruct|PreDestroy))\b/, 'Spring Boot 3.x 已迁移至 jakarta.* 命名空间：残留 javax.* 导入会导致编译或注解失效！'],
  ['SEC-SQL-INJ', '[安全]', 'java', 'critical', 'new', /\$\{[^}]+\}|(?:SELECT|INSERT|UPDATE|DELETE)\b[^\n;]*["']\s*\+|\+\s*['"]\s*(?:WHERE|AND|OR|ORDER\s+BY|GROUP\s+BY|FROM|SET|VALUES)\b/i, '疑似 MyBatis ${...} 插值或 SQL 字符串拼接：核对入参来源是否可控，是否存在 SQL 注入？'],
  ['SEC-XSS-DOM', '[安全]', 'common', 'critical', 'new', /\bv-html\s*=|\binnerHTML\s*=|\bouterHTML\s*=|\bdangerouslySetInnerHTML\b|\bdocument\.write\s*\(/, '疑似直接渲染未转义 HTML（v-html / innerHTML / dangerouslySetInnerHTML）：核对内容是否受用户输入控制及消毒？'],
  ['SEC-CMD-EVAL', '[安全]', 'common', 'critical', 'new', /\b(?:Runtime\.getRuntime\(\)\.exec|new\s+ProcessBuilder|eval\s*\(|new\s+Function\s*\()/, '危险的动态代码/系统命令执行：核对参数是否拼接了外部输入？'],
  ['SEC-HARDCODED-SECRET', '[安全]', 'common', 'critical', 'new', /(?:api[_-]?key|secret[_-]?key|access[_-]?token|private[_-]?key|passwd|password)\s*[:=]\s*["'][A-Za-z0-9_\-+/=]{12,}["']/i, '疑似硬编码密钥/Token/密码字面量：核对是否应改为环境变量或凭据库读取！'],
  ['SEC-SENSITIVE-LOG', '[安全]', 'common', 'critical', 'new', /(?:log(?:ger)?\.\w+|console\.\w+|print|debugPrint)\s*\([^)]*(?:password|passwd|pwd|secret|token|apiKey|authorization|cookie|privateKey)/i, '疑似在日志/控制台输出敏感字段（密码/Token/密钥/Cookie）：核对是否泄露凭据？'],
  ['SEC-AUTH-CHANGE', '[安全]', 'common', 'critical', 'old', /@(?:PreAuthorize|Secured|RolesAllowed|RequirePermission)\b|\b(?:requireAuth|checkPermission|verifyToken|authenticate|authorize)\b/, '删除或修改了鉴权/权限校验逻辑：务必核对入口是否存在越权访问漏洞！'],
  ['SEC-PATH-TRAVERSAL', '[安全]', 'common', 'high', 'new', /(?:new\s+File|Paths\.get|path\.join|path\.resolve)\s*\([^)]*(?:req\.|request\.|params\.|query\.|fileName|filename|filePath)/i, '疑似用外部请求参数直接拼接文件路径：核对是否防止 `../` 路径穿越？'],
  ['LOOP-UNBOUNDED', '[死循环]', 'common', 'high', 'new', /\bwhile\s*\(\s*true\s*\)|\bfor\s*\(\s*;\s*;\s*\)/, '出现无条件死循环 while(true) / for(;;)：核对每条分支是否有必然可达的退出条件？'],
  ['PERF-SQL-SELECT-STAR', '[性能]', 'java', 'medium', 'new', /\bSELECT\s+\*\s+FROM\b(?![^\n;]*\bLIMIT\b)/i, '疑似无 LIMIT 的 SELECT * 查询：核对表规模，是否会导致全表拉取 OOM 或慢查询？'],
  ['PERF-SQL-LEADING-LIKE', '[性能]', 'java', 'medium', 'new', /\bLIKE\s+['"]%|CONCAT\s*\(\s*['"]%/i, 'SQL 使用前导通配符 LIKE \'%...\'：索引失效导致全表扫描！'],
  ['PERF-HIGH-FREQ-EVENT', '[性能]', 'js', 'medium', 'new', /addEventListener\s*\(\s*['"](?:scroll|resize|mousemove|touchmove|wheel)['"]/, '注册了高频 DOM 事件：核对是否做了节流/防抖或 rAF 合批？'],
  ['JS-ASYNC-FOREACH', '[业务]', 'js', 'high', 'new', /\.forEach\s*\(\s*async\b/, 'forEach(async ...) 不会等待内部 Promise 完成！核对是否提前返回成功或丢失异常？'],
  ['JS-FALSY-OR', '[兜底]', 'js', 'medium', 'new', /\b(?:timeout|retry|retries|count|limit|page|pageSize|index|idx|offset|amount|price|rate|min|max|enabled|flag|delay|interval|port|weight|score|zero)\w*\s*\|\|\s*(?!['"]\s*$)/, '对可能为 0/false 的业务字段使用了 || 兜底：合法 0/false 会被误覆盖，核对是否应改用 ??？'],
  ['JS-FINDINDEX-SPLICE', '[兜底]', 'js', 'high', 'new', /\.splice\s*\([^)]*(?:findIndex|indexOf)\s*\(/, '直接把 findIndex/indexOf 结果传给 splice：未命中返回 -1 会误删数组最后一项！'],
  ['JS-MUTATE-INPLACE', '[业务]', 'js', 'medium', 'new', /\b(?:props|state|store|items|list|rows|data|orders|records)\w*(?:\.\w+)*\.(?:sort|reverse|splice)\s*\(/, '疑似原地修改共享数组（sort/reverse/splice）：核对是否来自 props/store/缓存？'],
  ['JS-FETCH-OK', '[兜底]', 'js', 'high', 'new', /\bfetch\s*\(/, '新增/修改 fetch 调用：HTTP 4xx/5xx 不会 reject！核对是否校验 response.ok 与超时？'],
  ['JS-PROMISE-ALL', '[性能]', 'js', 'medium', 'new', /Promise\.all\s*\(\s*\w+\.map\s*\(/, '对动态列表执行无并发上限的 Promise.all：核对列表规模与单项失败兜底？'],
  ['JS-UNSAFE-PARSE', '[兜底]', 'js', 'medium', 'new', /\bJSON\.parse\s*\(/, 'JSON.parse 解析外部/持久化输入：核对是否有 try/catch 与字段校验？'],
  ['JS-OPT-CHAIN-BREAK', '[兜底]', 'js', 'high', 'new', /\([^)]*\?\.[^)]*\)\s*(?:\.|\[|\()|\?\.[^;\n]*!\./, '可选链 ?. 短路后被直接解引用：上游为空时仍会抛 TypeError！'],
  ['JS-LISTENER-LEAK', '[资源泄漏]', 'js', 'high', 'new', /\b(?:addEventListener|setInterval|ResizeObserver|MutationObserver|IntersectionObserver|new\s+WebSocket|new\s+EventSource)\b/, '注册了全局监听/定时器/Observer/长连接：核对卸载时是否清理？'],
  ['JS-IOS-DATE', '[兜底]', 'js', 'medium', 'new', /new\s+Date\s*\(\s*['"]\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/, 'iOS Safari/微信 WebView 不兼容 `new Date(\'YYYY-MM-DD HH:mm:ss\')`：应改用 `/` 或 `T`！'],
  ['VUE-IF-FOR', '[语法]', 'vue', 'high', 'new', /<[^>]*(?:v-if\b[^>]*v-for\b|v-for\b[^>]*v-if\b)/, '同一元素混用 v-if 和 v-for：Vue 2/3 优先级相反且易报错！'],
  ['VUE-KEY-INDEX', '[业务]', 'vue', 'medium', 'new', /:key\s*=\s*['"](?:index|idx|i)['"]/, 'v-for 使用数组下标作 :key：列表增删重排会导致状态错位。'],
  ['VUE-PROP-MUTATE', '[业务]', 'vue', 'high', 'new', /\bprops\.\w+(?:\.\w+)*\s*(?:=(?!=)|\+=|-=|\+\+|--|\.(?:push|pop|splice|sort)\s*\()|v-model(?::\w+)?\s*=\s*['"]props\./, '疑似直接修改 prop（破坏单向数据流）：核对是否应通过 emit / defineModel 更新？'],
  ['VUE-WATCH-SCALAR', '[业务]', 'vue', 'high', 'new', /\bwatch\s*\(\s*(?:props|state|form|store|route)\.\w+\s*,/, 'Vue 3 watch() 直接传入属性标量快照（非 getter）：应改为 () => obj.prop。'],
  ['VUE-REACTIVE-DESTRUCT', '[业务]', 'vue', 'high', 'new', /\bconst\s*\{[^}]+\}\s*=\s*(?:reactive\s*\(|use\w+Store\s*\(\s*\))/, '对 reactive() 或 Pinia store 直接对象解构会失去响应式（需 storeToRefs/toRefs）！'],
  ['VUE-ASYNC-WATCH', '[业务]', 'vue', 'high', 'new', /\bwatch(?:Effect)?\s*\([^)]*async\b/, 'watch/watchEffect 中执行异步操作：核对是否有 onCleanup/AbortController 防竞态？'],
  ['VUE-DEEP-WATCH', '[性能]', 'vue', 'medium', 'new', /\bdeep\s*:\s*true\b/, '启用了 deep: true 深度监听：核对对象规模与重复触发风险？'],
  ['VUE2-REACTIVITY', '[业务]', 'vue2', 'high', 'new', /\bthis\.[A-Za-z_]\w*\[[^\]]+\]\s*=(?!=)|\bdelete\s+this\.[A-Za-z_]\w*\./, 'Vue 2 直接按索引改数组或 delete 属性无法触发视图更新：应改用 $set/$delete/splice。'],
  ['VUE-COMPUTED-MUTATE', '[死循环]', 'vue', 'high', 'new', /\bcomputed\s*\([^)]*(?:\.value\s*=|\.sort\s*\(|\.reverse\s*\()/, '疑似在 computed getter 中产生副作用或原地排序！'],
  ['FL-ASYNC-CTX', '[兜底]', 'flutter', 'high', 'new', /\b(?:Navigator\.|ScaffoldMessenger\.|showDialog\s*\(|showModalBottomSheet\s*\(|setState\s*\()/, '状态/路由/弹窗操作：核对 await 后是否检查 mounted / context.mounted？'],
  ['FL-RESOURCE-LEAK', '[资源泄漏]', 'flutter', 'high', 'new', /\b(?:TextEditingController|ScrollController|AnimationController|TabController|PageController|FocusNode|ValueNotifier|StreamController|Timer\.periodic)\s*\(/, '创建了 Controller/Timer/StreamController：核对 dispose() 是否释放？'],
  ['FL-SUBSCRIPTION', '[资源泄漏]', 'flutter', 'high', 'new', /\.listen\s*\(|addListener\s*\(/, '新增 Stream.listen 或 addListener：核对 dispose() 是否 cancel/removeListener？'],
  ['FL-FUTURE-BUILD', '[性能]', 'flutter', 'high', 'new', /FutureBuilder\s*(?:<[^>]+>)?\s*\([^)]*future\s*:\s*\w+\s*\(/, '疑似在 build() 内直接把函数调用传给 FutureBuilder.future，每次重建都会重复请求！'],
  ['FL-NOTIFIER-MUTATE', '[业务]', 'flutter', 'high', 'new', /\.value\.(?:add|addAll|remove|removeAt|clear|sort)\s*\(/, '对 ValueNotifier.value 集合原地修改不会触发刷新！'],
  ['FL-JSON-CAST', '[兜底]', 'flutter', 'high', 'new', /\b(?:json|map|data|payload|resp|body)\[[^\]]+\]\s+as\s+(?:int|double|num|String|bool|List|Map)\b/, '反序列化字段硬转 `as T`：服务端返回 null 或类型变动会直接抛 TypeError！'],
  ['REACT-ASYNC-EFFECT', '[资源泄漏]', 'react', 'high', 'new', /\buse(?:Layout)?Effect\s*\(\s*async\b/, 'useEffect 直接传入 async 回调会导致清理函数失效！'],
  ['REACT-INDEX-KEY', '[业务]', 'react', 'medium', 'new', /\bkey\s*=\s*\{\s*(?:index|idx|i)\s*\}/, 'React 列表使用数组下标作 key：增删排序时易导致状态错位！'],
  ['REACT-HOOK-COND', '[语法]', 'react', 'critical', 'new', /\bif\s*\([^)]*\)\s*(?:return\b[^;]*;\s*)?use(?:State|Effect|Memo|Callback|Ref|Context|Reducer)\s*\(/, '疑似在条件语句中调用 React Hook：违反 Hooks 调用顺序规则！'],
  ['SQL-ADD-NOT-NULL-NO-DEFAULT', '[业务]', 'sql', 'high', 'new', /\bALTER\s+TABLE\b[^\n;]*\bADD\b[^\n;]*\bNOT\s+NULL\b(?![^\n;]*\bDEFAULT\b)/i, 'SQL 迁移新增 NOT NULL 列但未指定 DEFAULT：存量非空表上执行将失败或锁表！'],
  ['SQL-DROP-NO-IF-EXISTS', '[兜底]', 'sql', 'medium', 'new', /\bDROP\s+(?:TABLE|INDEX|VIEW)\s+(?!IF\s+EXISTS\b)/i, 'SQL DROP 语句未带 IF EXISTS：重放时易报错中断！'],
  ['SQL-DML-NO-WHERE', '[安全]', 'sql', 'critical', 'new', /^\s*(?:DELETE\s+FROM|UPDATE\s+[\w.`"']+\s+SET)\b(?![^\n;]*\bWHERE\b)[^\n;]*;/i, '无 WHERE 条件的全表 UPDATE/DELETE 语句！'],
  ['PY-SHELL-TRUE', '[安全]', 'python', 'critical', 'new', /\bsubprocess\.\w+\s*\([^)]*shell\s*=\s*True/, 'subprocess 启用了 shell=True：存在命令注入风险！'],
  ['PY-UNSAFE-LOAD', '[安全]', 'python', 'critical', 'new', /\b(?:pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*(?:SafeLoader|BaseLoader|Loader\s*=))|eval\s*\(|exec\s*\()/, '不安全的反序列化或动态执行：核对输入是否不可信？'],
  ['PY-MUTABLE-DEFAULT', '[业务]', 'python', 'high', 'new', /^\s*(?:async\s+)?def\s+\w+\s*\([^)]*=\s*(?:\[\s*\]|\{\s*\}|set\s*\(\s*\))/, 'Python 默认参数使用可变容器 []/{}/set() 会在调用间共享状态！'],
  ['PY-BARE-EXCEPT', '[兜底]', 'python', 'high', 'new', /^\s*except\s*:/, '裸 except: 会吞掉 SystemExit/KeyboardInterrupt 并掩盖真实异常类型！'],
  ['GO-SQL-FMT', '[安全]', 'go', 'critical', 'new', /\.(?:Query|QueryRow|Exec)(?:Context)?\s*\([^)]*fmt\.Sprintf\b/, '使用 fmt.Sprintf 拼接 SQL 语句：应改用参数占位符防 SQL 注入！'],
  ['GO-IGNORED-ERR', '[兜底]', 'go', 'high', 'new', /\b_\s*=\s*[\w.]+\.(?:Close|Write|Flush|Commit|Rollback|Exec)\s*\(/, '显式丢弃了关键 IO/事务调用的 error 返回值！'],
  ['API-CONTRACT-DEL', '[业务]', 'common', 'high', 'old', /@(?:JsonProperty|SerializedName|RequestParam|PathVariable|RequestMapping|GetMapping|PostMapping|PutMapping|DeleteMapping)\b|\b(?:fromJson|toJson|defineProps|defineEmits)\b/, '删除/修改了接口注解、序列化键、fromJson/toJson 或 Props/Emits：核对跨端兼容性！'],
]

const OFFLINE_CVE_RULES = [
  ['java', 'log4j-core', [2, 17, 1], 'critical', 'Log4j2 < 2.17.1 存在 Log4Shell 远程代码执行漏洞（CVE-2021-44228）'],
  ['java', 'fastjson', [1, 2, 83], 'critical', 'Fastjson < 1.2.83 存在 AutoType 反序列化 RCE 漏洞'],
  ['java', 'snakeyaml', [2, 0, 0], 'critical', 'SnakeYAML < 2.0 存在反序列化 RCE（CVE-2022-1471）'],
  ['java', 'commons-text', [1, 10, 0], 'critical', 'Apache Commons Text < 1.10.0 存在 Text4Shell 漏洞（CVE-2022-42889）'],
  ['java', 'shiro-core', [1, 13, 0], 'critical', 'Apache Shiro < 1.13.0 存在鉴权绕过漏洞'],
  ['java', 'spring-webmvc', [5, 3, 18], 'critical', 'Spring WebMVC < 5.3.18 存在 Spring4Shell 漏洞'],
  ['java', 'tomcat-embed-core', [9, 0, 98], 'critical', 'Tomcat < 9.0.98 存在条件竞争 RCE（CVE-2024-50379）'],
  ['npm', 'lodash', [4, 17, 21], 'high', 'lodash < 4.17.21 存在原型污染漏洞（CVE-2021-23337）'],
  ['npm', 'axios', [1, 7, 4], 'high', 'axios < 1.7.4 存在 SSRF/CSRF/ReDoS 漏洞'],
  ['npm', 'jsonwebtoken', [9, 0, 0], 'high', 'jsonwebtoken < 9.0.0 存在算法验证与密钥解析漏洞'],
  ['npm', 'qs', [6, 10, 3], 'high', 'qs < 6.10.3 存在原型污染漏洞（CVE-2022-24999）'],
  ['npm', 'dompurify', [3, 0, 6], 'high', 'dompurify < 3.0.6 存在 mXSS 绕过漏洞'],
  ['npm', 'next', [14, 2, 25], 'critical', 'Next.js < 14.2.25 存在中间件鉴权绕过漏洞（CVE-2025-29927）'],
  ['npm', 'vite', [5, 4, 15], 'high', 'Vite < 5.4.15 存在任意文件读取漏洞（CVE-2025-30208）'],
  ['npm', 'express', [4, 21, 0], 'high', 'Express < 4.21.0 存在开放重定向与 XSS 漏洞'],
  ['npm', 'tar', [6, 2, 1], 'high', 'node-tar < 6.2.1 存在目录穿越漏洞'],
  ['npm', 'ws', [7, 5, 10], 'high', 'ws < 7.5.10 存在 DoS 漏洞'],
]

function gitEnv() {
  return { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
}

function runGit(repoDir, args, allowFail = false) {
  const res = spawnSync('git', ['-C', String(repoDir), ...args], {
    env: gitEnv(),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  if (res.error) {
    if (allowFail) return ''
    throw res.error
  }
  if (res.status !== 0 && !allowFail) {
    throw new Error(`git ${args.slice(0, 3).join(' ')} failed: ${(res.stderr || '').trim()}`)
  }
  return res.stdout || ''
}

function parseVersionTuple(raw) {
  const m = /(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/.exec(String(raw || ''))
  if (!m) return null
  return m.slice(1).filter(Boolean).map(Number)
}

function versionLt(actual, minSafe) {
  const len = Math.max(actual.length, minSafe.length)
  for (let i = 0; i < len; i++) {
    const a = actual[i] ?? 0
    const b = minSafe[i] ?? 0
    if (a !== b) return a < b
  }
  return false
}

function detectFileStack(filePath) {
  const ext = extname(filePath).toLowerCase()
  const name = basename(filePath).toLowerCase()
  if (ext === '.java' || ext === '.kt' || name === 'pom.xml' || name.startsWith('build.gradle')) return 'java'
  if (ext === '.vue') return 'vue'
  if (ext === '.tsx' || ext === '.jsx') return 'react'
  if (['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts'].includes(ext) || name === 'package.json') return 'js'
  if (ext === '.dart' || name === 'pubspec.yaml') return 'flutter'
  if (ext === '.py' || name === 'pyproject.toml' || name === 'requirements.txt') return 'python'
  if (ext === '.go' || name === 'go.mod') return 'go'
  if (ext === '.sql') return 'sql'
  if (['.css', '.scss', '.less', '.html'].includes(ext)) return 'frontend'
  if (ext === '.json') return 'json'
  return 'other'
}

function stripDiffPrefix(raw) {
  let cleaned = raw.trim().replace(/^"|"$/gu, '')
  cleaned = cleaned.replace(/^(?:a\/|b\/)/u, '')
  return cleaned
}

function parseUnifiedDiff(diffText) {
  const entries = []
  let current = null
  let oldLine = 0
  let newLine = 0
  let currentHunk = null

  const flush = () => {
    if (current) entries.push(current)
  }

  for (const rawLine of diffText.replace(/\r\n/gu, '\n').split('\n')) {
    if (rawLine.startsWith('diff --git ')) {
      flush()
      const m = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/u.exec(rawLine)
      current = {
        old_path: m ? m[1] : null,
        path: m ? m[2] : '',
        binary: false,
        old_lines: [],
        new_lines: [],
        hunks: [],
      }
      currentHunk = null
      continue
    }
    if (!current) continue
    if (rawLine.startsWith('Binary files ') || rawLine === 'GIT binary patch') {
      current.binary = true
      continue
    }
    if (rawLine.startsWith('--- ')) {
      const p = rawLine.slice(4).trim()
      if (p !== '/dev/null') current.old_path = stripDiffPrefix(p)
      continue
    }
    if (rawLine.startsWith('+++ ')) {
      const p = rawLine.slice(4).trim()
      if (p !== '/dev/null') current.path = stripDiffPrefix(p)
      else if (current.old_path) current.path = current.old_path
      continue
    }
    const hm = HUNK_RE.exec(rawLine)
    if (hm) {
      oldLine = Number(hm[1])
      newLine = Number(hm[3])
      currentHunk = { header: rawLine, lines: [] }
      current.hunks.push(currentHunk)
      continue
    }
    if (!currentHunk) continue
    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      const text = rawLine.slice(1)
      current.new_lines.push([newLine, text])
      currentHunk.lines.push(['+', newLine, text])
      newLine++
    } else if (rawLine.startsWith('-') && !rawLine.startsWith('---')) {
      const text = rawLine.slice(1)
      current.old_lines.push([oldLine, text])
      currentHunk.lines.push(['-', oldLine, text])
      oldLine++
    } else if (rawLine.startsWith(' ')) {
      const text = rawLine.slice(1)
      currentHunk.lines.push([' ', newLine, text])
      oldLine++
      newLine++
    }
  }
  flush()
  return entries
}

function compressLineNumbers(nums) {
  if (!nums.length) return []
  const sorted = [...new Set(nums)].sort((a, b) => a - b)
  const spans = []
  let start = sorted[0]
  let end = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) end = sorted[i]
    else {
      spans.push([start, end])
      start = end = sorted[i]
    }
  }
  spans.push([start, end])
  return spans
}

function resolveSnapshotRef(mode, { diffRange, commit, staged, workspace, target } = {}) {
  if (mode === 'workspace' || workspace) return null
  if (mode === 'staged' || staged) return ''
  if (mode === 'commit' && commit) return commit
  const r = diffRange || target || ''
  if (r.includes('...')) return r.split('...').pop()?.trim() || 'HEAD'
  if (r.includes('..')) return r.split('..').pop()?.trim() || 'HEAD'
  return 'HEAD'
}

function readFileContent(repoDir, filePath, entry, snapshotRef) {
  if (repoDir && snapshotRef !== null && snapshotRef !== undefined) {
    const spec = snapshotRef === '' ? `:${filePath}` : `${snapshotRef}:${filePath}`
    const res = spawnSync('git', ['-C', String(repoDir), 'show', spec], {
      env: gitEnv(),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    })
    if (res.status === 0 && typeof res.stdout === 'string') return [res.stdout, true]
  }
  if (repoDir) {
    const full = join(String(repoDir), filePath)
    if (existsSync(full)) {
      try {
        return [readFileSync(full, 'utf8'), true]
      } catch { /* fall through */ }
    }
  }
  return [entry.new_lines.map(([, txt]) => txt).join('\n'), false]
}

function detectRepoMetadata(repoDir, changedPaths) {
  const meta = { frameworks: [], rule_files: [] }
  if (!repoDir) return meta
  const dirs = new Set([String(repoDir)])
  for (const rel of changedPaths) {
    let cur = dirname(join(String(repoDir), rel))
    while (cur.startsWith(String(repoDir)) && cur.length >= String(repoDir).length) {
      dirs.add(cur)
      const parent = dirname(cur)
      if (parent === cur) break
      cur = parent
    }
  }
  for (const dir of dirs) {
    const pkgPath = join(dir, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
        if (deps.vue) {
          const v = parseVersionTuple(deps.vue)
          meta.frameworks.push(v && v[0] === 2 ? `Vue 2 (${deps.vue})` : `Vue 3 (${deps.vue})`)
        }
        if (deps.react) meta.frameworks.push(`React (${deps.react})`)
        if (deps.next) meta.frameworks.push(`Next.js (${deps.next})`)
        if (deps.typescript) meta.frameworks.push(`TypeScript (${deps.typescript})`)
      } catch { /* ignore */ }
    }
    for (const ruleFile of ['.nqh/review-rules.md', 'REVIEW.md', 'AGENTS.md']) {
      const candidate = join(dir, ruleFile)
      if (existsSync(candidate) && !meta.rule_files.includes(ruleFile)) meta.rule_files.push(ruleFile)
    }
  }
  meta.frameworks = [...new Set(meta.frameworks)]
  return meta
}

function scanSignals(entry, stack, repoMeta, isTest) {
  const signals = []
  const isVue2 = repoMeta.frameworks.some(f => f.startsWith('Vue 2'))
  const scanSide = (lines, side) => {
    for (const [lineNo, text] of lines) {
      for (const [id, category, ruleStack, priority, ruleSide, regex, question] of RADAR_RULES) {
        if (ruleSide !== side) continue
        if (isTest && TEST_SUPPRESSED_RULES.has(id)) continue
        const matchesStack = ruleStack === 'common'
          || ruleStack === stack
          || (ruleStack === 'js' && ['js', 'react', 'vue', 'frontend'].includes(stack))
          || (ruleStack === 'vue2' && stack === 'vue' && isVue2)
        if (!matchesStack) continue
        if (regex.test(text)) {
          signals.push({
            id, category, priority, path: entry.path, line: lineNo, side,
            snippet: text.trim().slice(0, 160), question,
          })
        }
      }
    }
  }
  scanSide(entry.new_lines, 'new')
  scanSide(entry.old_lines, 'old')
  return signals
}

function checkSyntaxStructure(filePath, stack, fullText, isFullFile, newLines) {
  const signals = []
  if (!isFullFile || !newLines.length) return signals
  if (stack === 'json' || filePath.endsWith('.json')) {
    try {
      JSON.parse(fullText)
    } catch (err) {
      signals.push({
        id: 'SYN-JSON-INVALID', category: '[语法]', priority: 'critical',
        path: filePath, line: newLines[0][0], side: 'new',
        snippet: String(err instanceof Error ? err.message : err).slice(0, 140),
        question: 'JSON 文件语法解析失败：核对是否存在尾随逗号、缺引号或括号不匹配！',
      })
    }
  }
  return signals
}

function checkManifestDependencies(filePath, newLines) {
  const signals = []
  const name = basename(filePath).toLowerCase()
  const ecosystem = name === 'package.json' ? 'npm' : (name === 'pom.xml' || name.startsWith('build.gradle')) ? 'java' : null
  if (!ecosystem) return signals
  for (const [lineNo, text] of newLines) {
    for (const [eco, pkg, minSafe, priority, note] of OFFLINE_CVE_RULES) {
      if (eco !== ecosystem) continue
      if (!text.toLowerCase().includes(pkg.toLowerCase())) continue
      const verMatch = /["']?[~^>=<]*(\d+\.\d+(?:\.\d+)?(?:\.\d+)?)["']?/.exec(text)
      if (!verMatch) continue
      const parsed = parseVersionTuple(verMatch[1])
      if (parsed && versionLt(parsed, minSafe)) {
        signals.push({
          id: `DEP-CVE-${pkg.toUpperCase()}`, category: '[依赖]', priority,
          path: filePath, line: lineNo, side: 'new',
          snippet: text.trim().slice(0, 160), question: `${note}（检测到版本 ${verMatch[1]}）`,
        })
      }
    }
  }
  return signals
}

function detectDuplicateBlocks(dupInputs, minLines = 12) {
  const seen = new Map()
  const signals = []
  for (const [filePath, fullText, changedSet] of dupInputs) {
    const rawLines = fullText.replace(/\r\n/gu, '\n').split('\n')
    const norm = rawLines.map(l => l.trim().replace(/\s+/gu, ' '))
    for (let i = 0; i + minLines <= norm.length; i++) {
      let touchesChanged = false
      let meaningful = 0
      const window = []
      for (let j = 0; j < minLines; j++) {
        const lineNo = i + j + 1
        if (changedSet.has(lineNo)) touchesChanged = true
        const n = norm[i + j]
        if (n.length > 3 && !/^[{}\[\]();,]+$/u.test(n) && !n.startsWith('//')) meaningful++
        window.push(n)
      }
      if (!touchesChanged || meaningful < Math.floor(minLines * 0.7)) continue
      const hash = createHash('sha1').update(window.join('\n')).digest('hex')
      const prev = seen.get(hash)
      if (prev && (prev.path !== filePath || Math.abs(prev.line - (i + 1)) >= minLines)) {
        signals.push({
          id: 'MAINT-DUPLICATE-BLOCK', category: '[可维护性]', priority: 'medium',
          path: filePath, line: i + 1, side: 'new',
          snippet: rawLines[i].trim().slice(0, 140),
          question: `连续 ≥${minLines} 行代码与 ${prev.path}:${prev.line} 实质重复：核对是否应抽取共享函数？`,
        })
        break
      }
      if (!prev) seen.set(hash, { path: filePath, line: i + 1 })
    }
  }
  return signals
}

function extractSymbols(entry) {
  const symbols = new Set()
  const re = /\b(?:function|class|interface|type|const|let|def|func)\s+([A-Za-z_]\w{2,})/g
  for (const [, text] of [...entry.new_lines, ...entry.old_lines]) {
    for (const m of text.matchAll(re)) {
      if (m[1]) symbols.add(m[1])
      if (symbols.size >= 12) return [...symbols]
    }
  }
  return [...symbols]
}

function findSymbolCallers(repoDir, snapshotRef, selfPath, symbols, maxSymbols = 5, maxHits = 5) {
  const callers = {}
  const refArg = snapshotRef && snapshotRef.length > 0 ? [snapshotRef] : []
  for (const sym of symbols.slice(0, maxSymbols)) {
    const out = runGit(repoDir, ['grep', '-n', '-F', '-w', '--max-count=3', sym, ...refArg], true)
    if (!out) continue
    const hits = []
    for (const line of out.split(/\r?\n/u)) {
      if (!line.trim()) continue
      const cleaned = snapshotRef && line.startsWith(`${snapshotRef}:`) ? line.slice(snapshotRef.length + 1) : line
      const colon = cleaned.indexOf(':')
      if (colon <= 0) continue
      const hitPath = cleaned.slice(0, colon)
      if (hitPath === selfPath) continue
      hits.push(cleaned.slice(0, 120))
      if (hits.length >= maxHits) break
    }
    if (hits.length > 0) callers[sym] = hits
  }
  return callers
}

function formatFileDiff(entry) {
  const out = []
  for (const h of entry.hunks) {
    out.push(h.header)
    for (const [sign, , text] of h.lines) out.push(`${sign}${text}`)
  }
  return out.join('\n').slice(0, 32_000)
}

function selectReferences(stacks, manifestsChanged) {
  const refs = ['references/common.md', 'references/contracts.md', 'references/conventions.md', 'references/report.md', 'references/report.schema.json']
  if (manifestsChanged) refs.push('references/dependencies.md')
  if (stacks.has('java')) refs.push('references/java.md')
  if (stacks.has('js') || stacks.has('react') || stacks.has('vue')) refs.push('references/javascript.md', 'references/frontend.md')
  if (stacks.has('vue')) refs.push('references/vue.md')
  if (stacks.has('flutter')) refs.push('references/flutter.md')
  return [...new Set(refs)]
}

function buildBatches(fileSummaries, maxFiles = 6, maxLines = 500) {
  const batches = []
  let cur = []
  let curLines = 0
  for (const f of fileSummaries) {
    const size = f.added + f.deleted
    if (cur.length > 0 && (cur.length >= maxFiles || curLines + size > maxLines)) {
      batches.push(cur)
      cur = []
      curLines = 0
    }
    cur.push(f)
    curLines += size
  }
  if (cur.length > 0) batches.push(cur)
  return batches
}

function renderBriefMarkdown(brief) {
  const lines = [
    `# 代码评审预处理简报（${brief.target}）`,
    '',
    `- **模式**：\`${brief.mode}\` · **目标行总数**：\`${brief.total_target_lines}\` · **变更文件**：\`${brief.files.length}\` · **静态红灯**：\`${brief.signal_count}\` · **批次数**：\`${brief.batches.length}\``,
    `- **命中技术栈**：${brief.stacks.length ? brief.stacks.map(s => `\`${s}\``).join(', ') : '通用'}`,
    `- **检测框架**：${brief.repo_meta.frameworks.length ? brief.repo_meta.frameworks.join(' / ') : '未检测到特定框架'}`,
    `- **推荐参考手册**：${brief.recommended_references.map(r => `\`${r}\``).join(', ')}`,
    '',
  ]
  if (brief.commits.length > 0) {
    lines.push('## 0. 分支提交意图（Git Commit Log）')
    for (const c of brief.commits.slice(0, 20)) lines.push(`- \`${c.sha}\` ${c.subject}`)
    lines.push('')
  }
  if (brief.signals.length > 0) {
    lines.push('## 1. 8 维度静态红灯雷达（必须逐条核实）')
    for (const s of brief.signals.slice(0, 80)) {
      lines.push(`- **[${s.priority.toUpperCase()}] ${s.category} \`${s.id}\`** \`${s.path}:${s.line}\` (${s.side}) — ${s.question}`)
      if (s.snippet) lines.push(`  - 片段：\`${s.snippet}\``)
    }
    lines.push('')
  }
  lines.push('## 2. 风险排序评审批次')
  brief.batches.forEach((batch, idx) => {
    lines.push(`### 批次 ${idx + 1}（${batch.length} 个文件）`)
    for (const f of batch) {
      const syms = f.changed_symbols.length ? f.changed_symbols.map(s => `\`${s}\``).join(', ') : '无'
      lines.push(`- **\`${f.path}\`** [${f.stack}]${f.is_test ? ' [test]' : ''} · 风险分 \`${f.risk_score}\` · +${f.added}/-${f.deleted} 行 · 红灯 ${f.signal_count} 条`)
      lines.push(`  - 变更符号：${syms}`)
      const callerEntries = Object.entries(f.callers || {})
      if (callerEntries.length > 0) {
        lines.push('  - 外部调用方索引（read-only `git grep`）：')
        for (const [sym, hits] of callerEntries) {
          lines.push(`    - \`${sym}\` → ${hits.slice(0, 3).map(h => `\`${h}\``).join('; ')}`)
        }
      }
    }
    lines.push('')
  })
  if (brief.skipped_files.length > 0) {
    lines.push('## 3. 自动跳过的二进制文件')
    for (const sp of brief.skipped_files) lines.push(`- \`${sp}\``)
    lines.push('')
  }
  lines.push(
    '## 4. 产出文件说明（禁止手算行号）',
    `- 目标行清单（传给 \`render_report.py --manifest\` 或 \`render_report.mjs --manifest\`）：\`${brief.artifacts.targets}\``,
    `- 覆盖明细骨架（直接复制到 \`report.json\` 的 \`coverage\` 并补写每段 \`note\`）：\`${brief.artifacts.coverage_skeleton}\``,
    `- 完整 JSON 简报（含每个文件的标准 diff 片段）：\`${brief.artifacts.brief_json}\``,
  )
  return `${lines.join('\n')}\n`
}

function runGitCommits(repoDir, { diffRange, commit }) {
  const args = ['log', '--max-count=30', '--format=%h\t%s']
  if (diffRange) args.push(diffRange)
  else if (commit) args.push('-n', '1', commit)
  else return []
  const out = runGit(repoDir, args, true)
  return out.split(/\r?\n/u).filter(Boolean).map((line) => {
    const [sha, ...rest] = line.split('\t')
    return { sha: sha || '', subject: rest.join('\t').trim() }
  })
}

function parseArgs(argv) {
  const args = { repo: null, diffRange: null, commit: null, staged: false, workspace: false, patch: null, target: null, out: null, batchSize: 6, batchLines: 500 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--repo' && argv[i + 1]) args.repo = argv[++i]
    else if (a === '--range' && argv[i + 1]) args.diffRange = argv[++i]
    else if (a === '--commit' && argv[i + 1]) args.commit = argv[++i]
    else if (a === '--staged') args.staged = true
    else if (a === '--workspace') args.workspace = true
    else if (a === '--patch' && argv[i + 1]) args.patch = argv[++i]
    else if (a === '--target' && argv[i + 1]) args.target = argv[++i]
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i]
    else if (a === '--batch-size' && argv[i + 1]) args.batchSize = Math.max(1, Number(argv[++i]) || 6)
    else if (a === '--batch-lines' && argv[i + 1]) args.batchLines = Math.max(50, Number(argv[++i]) || 500)
  }
  return args
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  try {
    const args = parseArgs(process.argv.slice(2))
    if (!args.out) throw new Error('--out is required')
    let diffText = ''
    let mode = ''
    let target = ''
    let commits = []
    let snapshotRef = null

    if (args.patch) {
      diffText = readFileSync(resolve(args.patch), 'utf8')
      mode = 'patch'
      target = args.target || `patch:${basename(args.patch)}`
    } else {
      if (!args.repo) throw new Error('--repo is required unless --patch is provided')
      const repoDir = resolve(args.repo)
      const diffArgs = ['diff', '--no-ext-diff', '--no-textconv', '--unified=3', '--no-color']
      if (args.diffRange) {
        mode = 'range'
        target = args.target || args.diffRange
        commits = runGitCommits(repoDir, { diffRange: args.diffRange })
        diffText = runGit(repoDir, [...diffArgs, args.diffRange])
      } else if (args.commit) {
        mode = 'commit'
        target = args.target || args.commit
        commits = runGitCommits(repoDir, { commit: args.commit })
        diffText = runGit(repoDir, ['show', '--no-ext-diff', '--no-textconv', '--unified=3', '--no-color', '--format=', args.commit])
      } else if (args.staged) {
        mode = 'staged'
        target = args.target || 'staged'
        diffText = runGit(repoDir, [...diffArgs, '--cached'])
      } else if (args.workspace) {
        mode = 'workspace'
        target = args.target || 'workspace'
        diffText = runGit(repoDir, [...diffArgs, 'HEAD'])
      } else {
        throw new Error('Provide --range, --commit, --staged, --workspace, or --patch')
      }
      snapshotRef = resolveSnapshotRef(mode, { diffRange: args.diffRange, commit: args.commit, staged: args.staged, workspace: args.workspace, target })
    }

    const outPath = resolve(args.out)
    mkdirSync(outPath, { recursive: true })
    const repoDir = args.repo ? resolve(args.repo) : null
    const parsed = parseUnifiedDiff(diffText)
    const repoMeta = detectRepoMetadata(repoDir, parsed.map(e => e.path).filter(Boolean))

    const targetsRanges = []
    const coverageLines = []
    const reviewedFiles = []
    const skippedFiles = []
    const fileSummaries = []
    const allSignals = []
    const stacks = new Set()
    let manifestsChanged = false
    const dupInputs = []

    for (const entry of parsed) {
      const filePath = entry.path
      if (!filePath) continue
      if (entry.binary || BINARY_EXTS.has(extname(filePath).toLowerCase())) {
        skippedFiles.push(filePath)
        continue
      }
      const newSpans = compressLineNumbers(entry.new_lines.map(([ln]) => ln))
      const oldSpans = compressLineNumbers(entry.old_lines.map(([ln]) => ln))
      if (!newSpans.length && !oldSpans.length) continue

      reviewedFiles.push(filePath)
      const stack = detectFileStack(filePath)
      if (stack !== 'other') stacks.add(stack)
      const isTest = TEST_PATH_RE.test(filePath)
      const lockOrGen = LOCK_OR_GENERATED_RE.test(filePath)
      const isManifest = MANIFEST_FILENAMES.has(basename(filePath).toLowerCase())
      if (isManifest) manifestsChanged = true

      const [fullText, isFullFile] = readFileContent(repoDir, filePath, entry, snapshotRef)
      const fileSignals = []
      if (!lockOrGen) {
        fileSignals.push(...scanSignals(entry, stack, repoMeta, isTest))
        fileSignals.push(...checkSyntaxStructure(filePath, stack, fullText, isFullFile, entry.new_lines))
      }
      if (isManifest) fileSignals.push(...checkManifestDependencies(filePath, entry.new_lines))
      else if (!lockOrGen && entry.new_lines.length > 0 && !isTest) {
        dupInputs.push([filePath, fullText, new Set(entry.new_lines.map(([ln]) => ln))])
      }
      allSignals.push(...fileSignals)

      for (const [start, end] of oldSpans) {
        targetsRanges.push({ path: filePath, side: 'old', from: start, to: end })
        coverageLines.push({ path: filePath, side: 'old', from: start, to: end, status: 'reviewed', note: '待填写：记录实际核对的删除影响与调用方验证结果' })
      }
      for (const [start, end] of newSpans) {
        targetsRanges.push({ path: filePath, side: 'new', from: start, to: end })
        coverageLines.push({ path: filePath, side: 'new', from: start, to: end, status: 'reviewed', note: '待填写：记录实际核对的分支、调用方与规则检查结果' })
      }

      const added = entry.new_lines.length
      const deleted = entry.old_lines.length
      let risk = lockOrGen ? 1 : (HIGH_RISK_PATH_RE.test(filePath) ? 20 : 5) + Math.min(30, added + deleted) + fileSignals.length * 8
      if (isTest) risk = Math.max(1, Math.floor(risk / 4))
      fileSummaries.push({
        path: filePath, stack, is_test: isTest, added, deleted,
        signal_count: fileSignals.length, risk_score: risk,
        changed_symbols: lockOrGen ? [] : extractSymbols(entry),
        callers: {}, diff: formatFileDiff(entry),
      })
    }

    const dupSignals = detectDuplicateBlocks(dupInputs, 12)
    for (const ds of dupSignals) {
      allSignals.push(ds)
      const f = fileSummaries.find(item => item.path === ds.path)
      if (f) { f.signal_count += 1; f.risk_score += 5 }
    }

    fileSummaries.sort((a, b) => (b.risk_score !== a.risk_score ? b.risk_score - a.risk_score : a.path.localeCompare(b.path)))

    if (repoDir) {
      let budget = 24
      for (const fs of fileSummaries) {
        if (budget <= 0) break
        if (fs.is_test || !fs.changed_symbols.length) continue
        const cap = Math.min(5, budget)
        fs.callers = findSymbolCallers(repoDir, snapshotRef, fs.path, fs.changed_symbols, cap, 5)
        budget -= Math.min(cap, fs.changed_symbols.length)
      }
    }

    const prio = { critical: 0, high: 1, medium: 2 }
    allSignals.sort((a, b) => (prio[a.priority] ?? 9) - (prio[b.priority] ?? 9) || a.path.localeCompare(b.path) || a.line - b.line)

    const totalTargetLines = targetsRanges.reduce((acc, r) => acc + (r.to - r.from + 1), 0)
    const targetsDoc = { target, exhaustive: skippedFiles.length === 0, ranges: targetsRanges }
    const coverageSkeleton = {
      mode, target,
      state: totalTargetLines > 0 && skippedFiles.length === 0 ? 'complete' : totalTargetLines > 0 ? 'partial' : 'unavailable',
      reviewed: [...reviewedFiles].sort(),
      skipped: [...skippedFiles].sort(),
      lines: coverageLines,
    }
    const targetsPath = join(outPath, 'targets.json')
    const skeletonPath = join(outPath, 'coverage_skeleton.json')
    const briefJsonPath = join(outPath, 'review_brief.json')
    const briefMdPath = join(outPath, 'review_brief.md')

    const batches = buildBatches(fileSummaries, args.batchSize, args.batchLines)
    const brief = {
      mode, target, total_target_lines: totalTargetLines,
      stacks: [...stacks].sort(), manifests_changed: manifestsChanged, commits, repo_meta: repoMeta,
      recommended_references: selectReferences(stacks, manifestsChanged),
      signal_count: allSignals.length, signals: allSignals, files: fileSummaries,
      batches: batches.map(b => b.map(({ diff: _d, ...rest }) => rest)),
      skipped_files: [...skippedFiles].sort(),
      artifacts: { targets: targetsPath, coverage_skeleton: skeletonPath, brief_json: briefJsonPath, brief_md: briefMdPath },
    }
    writeFileSync(targetsPath, `${JSON.stringify(targetsDoc, null, 2)}\n`, 'utf8')
    writeFileSync(skeletonPath, `${JSON.stringify(coverageSkeleton, null, 2)}\n`, 'utf8')
    writeFileSync(briefJsonPath, `${JSON.stringify(brief, null, 2)}\n`, 'utf8')
    writeFileSync(briefMdPath, renderBriefMarkdown(brief), 'utf8')

    process.stdout.write(`${JSON.stringify({
      target: brief.target, mode: brief.mode, files: brief.files.length,
      total_target_lines: brief.total_target_lines, batches: brief.batches.length,
      signals: brief.signal_count, manifests_changed: brief.manifests_changed,
      stacks: brief.stacks, recommended_references: brief.recommended_references, artifacts: brief.artifacts,
    })}\n`)
  } catch (error) {
    process.stderr.write(`prepare_review failed: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
