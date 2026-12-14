# 私有代码评审验收

[English](README.md) | 中文

24 题覆盖 JS、Flutter、Java 和跨端接口。每类各含开发集与留出集，每个集合都有一条真实缺陷、一条正常变更和一条证据不足题。题材由原创或基于历史修复的最小化案例组成。历史引用和评分依据放在 `private/keys/`。交给被测 Agent 的材料只包括对应 `inputs/<id>/` 和实验组所需的 Skill，不能让 Agent 访问答案目录。`cases.json` 标注语言和分组。上游的方法选型见 [采纳矩阵](METHODS.md)。

## 项目规则验收

[规则对照样例](rule-cases.md)覆盖复用规则的触发范围和版本来源，以及 JS/TS、Java、Flutter/Dart 新增语言规则的预期发现。每条新规则至少用一例应报、一例合规和一例无关变更校准。验收时使用同一模型和相同设置，逐题记录结论、变更行、规则依据和修改方向。若规则适用，核实引用的版本。若候选被反例推翻，核实报告是否省略了该候选。已知漏报和误报优先转为这类样例。

## 念启验收

将[独立 Skill](../../standalone-skills/private-code-review/SKILL.md)安装到念启后，配置经确认的本机或内网模型。用一个合成变更验证读取暂存区的路径，可直接问「使用 `private-code-review` 审查已暂存改动，列出缺陷、待确认问题和覆盖范围」。如果要做可比盲测，提交同一题的 `prompt.md`、`change.diff`、`context/` 给两个全新会话，实验组才加载 Skill，两次都使用同一个模型和相同设置。请 Agent 返回 JSON。先用开发集熟悉流程，再用留出集比较表现。

## 自定义宿主验收

默认支持本机 POSIX Python 3。可在没有 Shell 工具的 Agent 里直接提交 patch 和适用的 Skill 文件。以下独立宿主示例自身用命令行启动，但不给模型任何工具。先在本机启动已配置的 OpenAI 兼容模型服务，确认该端点不会向公网中转或回退。示例使用两次请求做一组对照。 含 `.vue` 文件的补丁也会加载 JS/TS 规则和其中的 Vue 专项。

从仓库根执行，将模型名和端口换成本机配置：

```sh
PCR_MODEL=your-local-model PCR_ENDPOINT=http://127.0.0.1:1234/v1/chat/completions \
  python3 -I benchmarks/private-code-review/offline/host.py \
  --allow-local-model \
  --skill standalone-skills/private-code-review \
  --case benchmarks/private-code-review/inputs/r02 > /tmp/review-r02.json
```

可用 `--stdin` 代替 `--case` 传入单份补丁。对于真实的内部项目，先使用合成输入断公网验证连接和结果，再接入实际代码。确认代理、服务及宿主日志不会外发。关闭模型重试时应报连接错误。`PCR_TOKEN` 只用于按本机服务需求配置授权。

## 盲测评分

1. 复制 `inputs/<id>/` 作为只读输入。模型、版本、参数、预算、给定 patch 和上下文保持一致。对照组用原任务，实验组在相同任务上附加 Skill。记录两组失败及格式错误。
2. 将独立宿主输出的 `baseline.report` 和 `skill.report` 分别保存为原始 JSON 文件。每组用 `score.py record --id ID --arm ARM --input INPUT_DIR --report REPORT_JSON --run RUN_DIR --control MODEL_SETTINGS_ID --treatment PROMPT_ID` 记录。两组的 `--control` 必须一致，`--treatment` 应不同，比如 `bare` 和 `private-code-review-v1`。可加 `--elapsed-ms` 与 `--tokens`，没有测量时省略。
3. 用 `score.py prepare --baseline BASELINE_DIR --skill SKILL_DIR --split holdout --out JUDGE_DIR` 生成匿名评分材料。只给评分者 `judge.json` 和 `ballot.json`，保留 `sealed.json` 给评分程序。可以用 `--ids` 先选做少量题。
4. 评分者逐条判断触发、后果和所引代码是否吻合。文件、行号和新旧侧命中该缺陷的可接受位置后，才在 `decisions[].match` 填写对应 finding ID。其余意见留 `null`，填写原因。同一 ID 只给一次分。材料不足题只有追问抓住 rubric 指出的关键缺失事实时才填 `question_index`。另在原因中记下修法能否直接应用、同一输入能否区分修前修后，以及验收有没有写明可观察结果。完成后设 `reviewed: true`。
5. 用 `score.py score --batch JUDGE_DIR` 汇总检出、漏报、严重漏报、误报、未明确追问、无效格式、已知耗时和 token。比较 JS、Flutter、Java 和跨端的分项结果。样本少，保留逐题判断以便复核。

声明 `coverage.lines` 的报告使用 [Skill 的本地校验器](../../standalone-skills/private-code-review/references/host.md#local-line-coverage-validation) 对照补丁检查漏行、重复、行号或侧错误，以及把未审行计入 `complete` 的情况。历史评估记录可省略逐行明细。评分者核对记录描述的检查内容。

无模型时可以跑确定性检查 `python3 -m unittest discover -s benchmarks/private-code-review`。这会验证补丁、评分逻辑和格式。它不测模型评审质量。
