# 私有代码评审：上游方法采纳矩阵

下表把上游文档描述的做法与本地评审的取舍分开。**一手来源链接仅供维护者选读，不是运行依赖。** 评审和验收只使用获准的本地材料；不访问链接，不向上游发送补丁、源码或报告。

| 上游与一手来源 | 文档描述的方法 | 本地借鉴 | 不引入 | 可验收例（原创输入 → 预期结果） |
| --- | --- | --- | --- | --- |
| Open Code Review（Alibaba）· [项目说明：文件分组与规则匹配](https://github.com/alibaba/open-code-review/blob/main/README.md) | 把相关文件分组审查，并按文件特征选取规则。 | 以同一行为的生产者和消费者为一组；允许用另一文件的证据解释变更。 | 不调用 `ocr`、不另起模型，也不移植提示词或规则库。 | 新版 Java 发送端删除单位字段；随附的受支持 Dart 接收端在字段缺失时拒收 → 在删除处报一项兼容性缺陷，并引用接收端分支。若未提供接收端或协议约定，只记待确认。 |
| Open Code Review（Alibaba）· [Delegate Skill](https://github.com/alibaba/open-code-review/blob/main/skills/open-code-review-delegate/SKILL.md) | `delegate preview` 列目标与文件，`delegate rule` 按同一目标分组规则。宿主 Agent 审查 diff，核对每个文件的覆盖状态，并丢弃疑似误报。 | 用宿主提供的快照或 patch 核对清单及规则。在本地增加候选复核，找出从变更到错误行为的完整链条，并检查反例。 | `ocr`、其原生审查模块及可选的自动修复。 | 候选称松手后会再次放大。已知后续事件到达，且监听确实再调用放大函数并修改尺寸 → 在本次变更处报缺陷。监听只执行复位 → 丢弃。材料缺监听时 → 只问该事件进入哪个处理函数。 |
| OpenAI · [Codex 自定义评审规则](https://developers.openai.com/blog/custom-code-review-rules-for-codex) | 在适用目录的 `AGENTS.md` 写清约束和安全路径。用应报、合规、无关三个变更校验规则。 | 本地规则同时写明作用域、触发条件、成立证据和例外。用成组样例校验触发范围。 | 托管评审和 GitHub 集成。 | 以现有业务函数复用为例，分别评审重复实现、正确调用现有函数、同文件无关改动。 |
| Anthropic · [Claude Code Code Review](https://code.claude.com/docs/en/code-review) | 从基准或默认分支取得 `REVIEW.md`，对候选做验证，再去重和排序。 | 固定宿主确认的规则基准。用原始 diff、调用者和生效配置验证候选，优先查找能推翻判断的条件。 | 云端评审、并行 Agent 投票和发布评论。 | 即使同一补丁删除了要求复用的规则，仍在本次评审使用已确认的基准规则。 |
| PR-Agent · [Review 工具：分段结果的合并](https://github.com/The-PR-Agent/pr-agent/blob/main/docs/docs/tools/review.md) | 大补丁可分段审查，合并时去除重复的关键问题。 | 合并依据是根因和证据，而不是评论措辞；未审部分单列。 | 不接入 PR 平台、不发布评论，也不用分数代替覆盖范围。 | 两个分组都发现共享日期解析器把二月读成三月，第三组因补丁截断未审 → 一条缺陷列出两个受影响入口，另记第三组未审；不能报两次或称全部审完。 |
| reviewdog · [Filter mode](https://github.com/reviewdog/reviewdog#filter-mode) | 区分新增或修改行、差异上下文、整份变更文件等过滤范围。 | 将增量缺陷定位到改变行为的行；上下文可作证，但出现在同一文件不等于本次引入。 | 不运行分析器或 reporter，不照搬仅保留新侧行的过滤方式。 | 补丁只删除旧侧第 27 行的零分母检查；不变的第 30 行执行整数除法，入口允许零 → 报在旧侧第 27 行。文件里另一个未变且未受影响的除法不报。 |
| ESLint · [RuleTester：有效和无效用例](https://eslint.org/docs/latest/integrate/nodejs-api#ruletester) | 一条规则分别给出不应产生诊断和应产生指定诊断的输入。 | 每对用例只改变一个决定行为的条件；分别核对应报内容和不应报项。 | 不依赖 Node.js 执行规则，不搬运 ESLint 的测试或自动修复。 | 输入 A 在异步写入完成前返回“已保存”，拒绝时调用方已收到成功；输入 B 只改为等待写入成功后返回 → A 报提前确认，B 不报该项。只在 A 命中不足以通过这对用例。 |
| Dart Linter · [Dart 分析配置：规则启停与继承](https://dart.dev/tools/analysis) | 项目可包含共享配置，并在生效的配置中启停单项 lint。 | 把“此模块启用了该规范”与“代码造成行为错误”分别判定。 | 不默认套用推荐规则集，不安装 Dart 或 Flutter 分析器。 | 同一条调试输出分别放在两个包中，二者继承禁止 `print` 的配置，乙包明确关闭 `avoid_print`；无其他行为影响 → 只在甲包记一项规范违反，乙包不报，两者都不记行为缺陷。 |
| Error Prone · [CheckReturnValue：返回值约定与例外](https://errorprone.info/bugpattern/CheckReturnValue) | 返回值是否必须消费取决于方法约定；方法还可以明确允许忽略返回值。 | 先查方法声明、实现和调用点，再判断丢弃结果是否改变业务状态。 | 不安装编译器插件，不要求项目添加注解，也不把检查器的严重度直接用作本地评级。 | 不可变票据的改签方法只返回新票；调用方丢弃结果并持久化旧票 → 报改签未保存。对照方法原地改签并返回自身以便链式调用，持久化的已是新状态 → 不报。 |
| Agent Skills · [规范：按需加载与参考文件](https://agentskills.io/specification#progressive-disclosure) | 入口说明与按需读取的参考资料分开。 | 入口负责选择本地规则；维护者的上游资料不参与评审。 | 不下载远程 skill，不因规范允许附带脚本就执行脚本。 | 给出仅含 Java 资源关闭问题的补丁，宿主断网、可读本地 Java 规则 → 能定位泄漏，不要求 Dart 规则或在线页面。若 Java 规则文件不可读，标明缺口而不是联网补取。 |

| TC39、ESLint、Microsoft · [ECMA-262 可选链](https://tc39.es/ecma262/multipage/ecmascript-language-expressions.html#sec-optional-chains)、[ESLint 对不安全可选链的检查](https://eslint.org/docs/latest/rules/no-unsafe-optional-chaining)、[TypeScript Skills](https://github.com/microsoft/typescript-skills) | ECMAScript 定义可选链的求值。ESLint 检查短路结果仍被解引用的用法。Microsoft 的开发 Skill 注重目标模块的类型检查和运行时行为。 | JS-23、JS-24 用具体的缺失输入追踪链外访问或动态索引，检查调用方和实际配置。 | 不启用新编译选项，不接入迁移脚本或全量 lint。 | 匿名会话进入 `(profile?.contact).email` → 报页面抛错。链连续保护且缺失时回退 → 省略该项。 |
| Oracle、Google · [JDK `Object`](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Object.html)、[JDK `BigDecimal`](https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/math/BigDecimal.html)、[Google Java Style](https://google.github.io/styleguide/javaguide.html)、[Error Prone `EqualsHashCode`](https://errorprone.info/bugpattern/EqualsHashCode) | JDK 定义相等和哈希约定，以及 `BigDecimal` 各种比较的语义。Google 提供团队风格指南和具体错误模式。 | JV-23 检查相等键的实际哈希和调用者。JV-24 依据业务对 scale 的要求检查金额分支。命名检查定位到项目采用的条款。 | 不默认启用 Google 风格或编译器插件。 | `0.00` 经 `equals(BigDecimal.ZERO)` 被判未结清 → 报错归类。明确要求区分 scale 的比较 → 省略该项。 |
| Flutter、Dart · [官方 Agent Skills](https://docs.flutter.dev/ai/get-started)、[Flutter 架构建议](https://docs.flutter.dev/app-architecture/recommendations)、[Effective Dart Style](https://dart.dev/effective-dart/style) | 架构资料说明仓库层对数据的职责。Effective Dart 给出标识符和文件命名建议。官方开发 Skill 还有架构、组件测试和布局流程。 | FL-23 沿现有写入入口和订阅者验证数据是否刷新。FL-24 按目标包适用的命名条款报告。 | 不引入 MCP、应用改造流程或固定状态管理方案。 | 改为直接调用 API，订阅者仍读旧快照 → 在调用处报告。现有订阅链能刷新同一快照 → 省略该项。 |

这些例子是验收预期，不是已跑出的基准成绩。判定时看缺陷、位置、反例或覆盖缺口是否符合对应行，不要求报告复述表中文字。

本表记录方法取舍，不收录上游源码、提示词、规则正文、测试夹具或数据集，也不对它们的再分发权限作结论。以后若要纳入具体材料，须先单独核对该文件、版本及随附的许可和通知；本表不是引入授权。
