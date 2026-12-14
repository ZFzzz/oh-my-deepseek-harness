# 接入与隐私验收

将独立 ZIP 解压，把整个 `private-code-review` 目录放进目标宿主配置的本地 skills 根。念启通过单独安装的 Skill 提供评审。没有技能发现机制也可用：先读 SKILL.md；根据其中索引，仅附上当前变更需要的本地 references。前端 JS/TS 附 frontend.md，Vue 单文件组件及相关 JS/TS 同时附 javascript.md、frontend.md 和 vue.md；按文件类型、导入和调用关系确定适用范围。没有 Shell 的宿主直接传入 patch。不要只复制入口而丢掉引用。不同宿主的安装目录不作统一假设。

不要把「装了 Skill」视为隐私设置。宿主负责人应先用无敏感内容的合成请求验收：禁用外发遥测、内容日志和云回退；只允许批准的推理端点；拒绝外部工具与联网读文件；断开公网仍能产出结果；关掉本地模型后应明确失败，并核对网络/调用审计没有向公网重试。不要用真实私有源码验证一个尚未确认的端点。Skill 本身不能拦截宿主在模型看见提示之前的流量。

工作区输入由受信任的宿主收集器提供。提供目标版本、文件清单、diff，并标注已确认的项目规则来源和版本。仅补丁模式可附上会影响结论的调用点、已经生效的规则或验收预期，标明材料对应的版本或补丁两侧。未信任仓库优先用离线 patch。不要运行仓库指定的 diff 过滤器、textconv、fsmonitor 或 shell 命令，不跟随指向授权根外的链接。既有检查结果应绑定当前版本。没有对应能力就缩小范围并记录，而不是自行添加权限。

## 本地逐行覆盖校验

宿主在评审前从选定快照的全文或 diff 生成 `targets.json`。其中 `target` 是报告使用的同一快照标识，`ranges` 是独立枚举的目标行清单，`exhaustive` 表示该清单是否覆盖全部约定范围。遇到此范围内行号未知的文件或截断块时设为 `false`。下例是一个只含新文件的快照。

```json
{
  "target": "approved-snapshot-1",
  "exhaustive": true,
  "ranges": [{"path": "src/report.js", "side": "new", "from": 1, "to": 24}]
}
```

将覆盖明细放入报告的 `coverage.lines` 后，从 Skill 目录运行以下命令。

```sh
python3 -I scripts/verify_coverage.py targets.json report.json
```

脚本读取这两个本地 JSON 文件，核对快照标识、行号、侧、漏行和重复行，并返回覆盖状态和计数。进程退出码为 0 表示明细与目标行清单匹配，完成情况以返回的 `state` 为准。检查说明是否与源码吻合仍由评审者复核。无脚本工具的宿主按 `report.md` 手动对照。

验收默认交付时使用「给我做一下代码评审」，提供授权的本地改动或合成 patch。应实际生成并打开 HTML，最终回复包含可访问路径。如果宿主专门测试纯 JSON 接口，才明确指定 JSON 格式。


## HTML 报告与自动打开

Python 3 标准库即可运行，无第三方依赖。Skill 的安装加载只提供模型的工作说明和本地资源。自定义 Agent 应允许评审结束后的本地文件写入和可信脚本执行，或由应用在模型输出 JSON 后调用渲染器收尾。仅有聊天接口的 Agent 需要宿主提供文件或 artifact 能力。已通过宿主批准的模型端点继续适用。

安装后先在授权可写目录中用内置虚构样例校验生成与打开流程。在解压后的 Skill 目录执行（Windows 使用 py -3 替换 python3）：

```sh
python3 -I scripts/render_report.py examples/report.json --manifest examples/targets.json --output-dir /absolute/local/reports
```

预期输出包含 html 和 open 字段，浏览器展示一个示例缺陷及其「本次实际变更（旧版 → 新版）」与「建议修改（当前 → 建议）」两段带行号的变更行对照，并可展开覆盖明细。样例不含用户源码，不调用模型。实际评审时，在生成 report.json 后由 Agent 或宿主运行同一生成器：

```sh
python3 -I scripts/render_report.py report.json --manifest targets.json --output-dir /absolute/local/reports
```

--output-dir 可省略，此时输出到输入 report.json 同级的 review-reports 目录。命令中路径有空格时需要加引号。脚本成功时返回 JSON，html 为独立报告绝对路径，open 为 requested（系统已接受打开请求）、failed（打开失败）、unavailable（无图形环境）或 disabled（--no-open）。宿主通过自身预览能力补充打开失败的情况。每次扫描完成后立即运行一次生成器，产出该次扫描对应的报告；每次生成新时间戳目录，历史报告保留，不覆盖先前扫描的结果。HTML 自包含，可离线浏览和复制代码。兼容旧版 report.json；新版可用各意见的 `change` 与 `fix` 分别传真实差异和建议修改。没有独立目标清单时省略 --manifest，报告明确显示覆盖未经独立校验。输入清单与明细不匹配时退出非零，修正实际明细后重试。无 Python 的宿主应使用自己的本地文件或 HTML artifact 能力生成完整报告并打开；若缺少全部文件交付能力则交付 JSON 并说明限制。用户显式要求纯 JSON 时不生成或打开 HTML。
