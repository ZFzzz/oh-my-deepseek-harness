# Nous·Quest 使用指南

[English](nous-quest.md) | 中文

Nous·Quest 是在 DeepSeek Harness 之上构建的个人 agent 工作台。它保留上游的 agent loop 与工具接缝，并叠加中文工程人设、三层记忆、提示词缓存诊断、每日心跳、一组精选内置插件，以及 Nous·Quest 界面。请通过[根目录 README](../../../README.zh.md#run) 启动服务器；本指南从服务器已经运行的状态开始。

## 启动与停止

仓库内置本地启动脚本，会把进程号与日志记录在 `.nq/` 下。请在仓库根目录运行。

```bash
pnpm run nq:web:bg
pnpm run nq:status
pnpm run nq:stop
```

后台启动脚本会打印带 token 的访问地址。同一组脚本也可以启动其他界面。

- `pnpm run nq:web` 在前台启动 Web UI。
- `pnpm run nq:headless` 启动 headless agent。
- `pnpm run nq:desktop` 启动桌面外壳。

## 配置模型

打开**设置 → 模型**，保存 [DeepSeek API 密钥](https://platform.deepseek.com/)，或把密钥写进项目 `.env` 文件。[模型配置指南](./providers.zh.md)介绍其他提供方与自定义 OpenAI 兼容端点。

```bash
cp .env.example .env
```

`DSH_HOME`、`DSH_PERMISSION_MODE`、`DEEPSEEK_BASE_URL` 等引导期变量不能写进 `.env`，必须在启动前 export。`DEEPSEEK_API_KEY` 是例外，可以留在 `.env` 中。

## 权限档位

三档预设把上游的沙箱与审批开关映射为中文显示文本，默认档位为工作区写入。

| 预设 | 沙箱 | 审批 |
| --- | --- | --- |
| 只读 | read-only | ask |
| 工作区写入 | workspace-write | ask |
| 完全访问 | danger-full-access | never |

headless 在启动时读取 `DSH_PERMISSION_MODE`；Web UI 通过会话权限控件切换预设。

## 内置插件

Web profile 在 base 与 Web bundle 之上组合 NQ 层及以下精选插件。每个插件都通过托管包装器挂载，上游字节被固定校验。

| 插件 | 用途 |
| --- | --- |
| nq-memory | 三层记忆，快照按会话冻结 |
| nq-cache-guard | 提示词缓存命中诊断 |
| nq-context | 只读上下文组合洞察 |
| nq-notify-me | 完成与审批通知 |
| nq-rewind | 窗口内对话回退 |
| nq-docs | Excel/Word/PPT/PDF 读写与转换 |
| nq-skill-store | ClawHub 技能搜索、静态审查与安装 |
| nq-lanhu | 蓝湖设计稿需求上下文（需令牌） |

## 三层记忆

记忆分为三层，使持久化写入不会在对话中途改写已缓存的提示词前缀。

- 上下文：当前轮次的实时工作集。
- 短期记忆：同一渠道内跨对话的记忆，保留窗口可配置。
- 长期记忆：跨对话、跨渠道的持久记忆。

记忆中心面板可以浏览与编辑记录。快照按会话冻结（`snapshotMode: session`）以保证缓存命中；缓存守卫负责报告命中率。

## 每日心跳巡检

心跳每天 09:00（Asia/Shanghai）播种一条有界只读巡检任务。它按标题幂等，可在计划面板中删除。在 Web 宿主上，它会等待会话控制器就绪后再布防，因此不具备会话创建能力的宿主保持惰性。

## 文档处理

内置文档工作台（`nq-docs`）提供四个固定工具：`docs_read`、`docs_write`、`docs_edit`、`docs_convert`。无需安装 Python 或 Office：agent 直接读取 xlsx/xls/docx/pptx/pdf，创建和定点编辑 Office 文件，并在部署挂载 LibreOffice 套件时把 Office 文档转换为 PDF。生成文件写入工作区的交付目录，覆盖既有文件需要显式确认。

## 技能商店

技能商店（`nq-skill-store`，Web 面板入口在侧边栏）对接公开的 ClawHub 注册表。搜索、查看详情后，安装永远走两阶段：先下载并做静态安全扫描，产出审查报告（判定、发现项、文件清单）；只有你确认该报告，技能才写入受管技能目录 `~/.dsh/skills`，并在下一次会话被 agent 发现。判定为高危的技能会被直接拒绝，商店从不执行下载内容。“已安装”标签页可查看与卸载商店安装的技能。agent 侧同样暴露 `skill_store_search` 与 `skill_store_install` 两个工具，流程一致：先看报告，再确认安装。

## 插件开发

用内置模板脚手架创建编译型插件（默认目标 `packages/experimental/<slug>`）：

```bash
pnpm run nq:plugin:new my-plugin --name @nq-plugins/my-plugin
pnpm install
```

模板自带一个可配置问候工具、schemastery 配置 schema、测试骨架与 `cordis.patch.example.yml` 挂载示例。把示例行复制进 profile 的 `cordis.patch.yml` 覆盖层即可挂载；开发时用 `pnpm run dev:web` 热重载，源码变更自动重建 client bundle；包测试用 `pnpm exec vitest run packages/experimental/my-plugin/tests`。调试可在 Web 面板查看工具调用卡片与原始输入输出。分发：编译型插件经插件市场索引或 Git 仓库分发；技能（提示词层能力）经 ClawHub 技能商店分发。模板与完整说明见 `examples/plugin-template/`。

## 蓝湖设计稿上下文

`nq-lanhu` 把蓝湖（Lanhu）设计稿与需求标注接入 agent 上下文：读取 PRD、模块与标注数据。它默认惰性挂载——需要配置 `LANHU_TOKEN`（环境变量或 profile 配置 `nq-lanhu` 行的 `token`）后才会启用；未配置时不影响其他能力。

## 环境变量与 profile 模板

非敏感 profile 模板位于 `apps/cli/config/examples/profiles/`。把模板目录复制到 `~/.dsh/profiles/`，即可从一个已知组合开始，然后编辑其 `cordis.patch.yml` 覆盖层。

```bash
cp -r apps/cli/config/examples/profiles/nq-web ~/.dsh/profiles/nq-web
```

覆盖层使用按 id 定位的行：只写需要修改的字段，例如主题、记忆保留期、权限预设或心跳时间。

## 故障排查

- 模型端点返回 HTTP 401 表示没有有效密钥；请在 设置 → 模型 中配置有效密钥。
- 计算机使用 bundle 需要完整 Xcode，而非仅 Command Line Tools；在此之前它保持可选。
- 若心跳未布防，请确认 Web 宿主暴露了会话控制器，并检查计划面板。
- 查看 `.nq/web.log` 的末尾；日志在多次重启间追加，较早的错误可能已过期。

## 数据与隐私

会话、记忆、交付物与缓存都存放在 `~/.dsh` 下。凭证保留在凭证存储中，不进入源码、会话文本、记忆、日志与交付物。

- 删除 `~/.dsh/profiles/` 下的目录即可移除一个 profile。
- 从 cost-meter 账本中清理成本历史。
- 重大升级前备份 `~/.dsh`。

## 打包与升级

Nous·Quest 以源码 fork 形式分发，因此一次发布就是本地构建，而不是安装包。在仓库根目录执行 `pnpm install` 后构建。

```bash
pnpm run build:lib
pnpm run build:web
```

- `build:lib` 编译 host 与 client 库，含桌面 bundle。
- `build:web` 生成 `dsh web` 服务的 Web UI。
- 工具链完整时，`pnpm run build:desktop` 额外打包桌面外壳。

想要真正的桌面安装包（免签、本机可用），在仓库根目录各跑一条命令：

```bash
pnpm run package:desktop:mac:arm64:unsigned
pnpm run package:desktop:mac:x64:unsigned
```

产物在 `apps/desktop/.desktop-build/targets/<目标>/unsigned-artifacts/` 下，命名为 `nous-quest-<版本>-mac-<架构>-unsigned.dmg`，每次打包都会自动运行冒烟验证（启动打包后的 dsh web、LibreOffice 文档转 PDF、技能 CLI 发现）。Windows x64 的安装器界面必须在 Windows 构建机上编译：把仓库推到 GitHub 后，在 Actions 里手动运行 `Package Desktop · Nous·Quest · Windows · x64 · Unsigned` 工作流即可得到 `NousQuest Setup.exe`；或在 Windows 机器上直接跑 `pnpm run package:desktop:win:x64:unsigned`（需要 Node 24、pnpm、PowerShell 7 与 Visual C++ Build Tools）。免签包的首次打开提示：macOS 右键选择打开，或用 `xattr -dr com.apple.quarantine` 移除隔离属性；Windows 在 SmartScreen 上选择更多信息→仍要运行。

升级时用户数据与代码分离：会话、记忆、profile 与账本在 `~/.dsh` 下，仓库只保存源码与构建产物。拉取或合并上游变更、重装依赖、重新构建，然后先 `pnpm run nq:stop` 再 `pnpm run nq:web:bg` 重启。profile 覆盖层按 id 定位，上游新增很少与你的自定义行冲突。会话格式与持久化目录都有门禁检查；格式变化会随上游发布说明附带迁移说明。

## 备份与清理

在服务器停止时备份整个 `~/.dsh` 目录；它包含 profile、会话、结构化存储与插件状态。

```bash
pnpm run nq:stop
tar -czf ~/dsh-backup.tar.gz -C ~ .dsh
```

- 会话：`~/.dsh/sessions/` 下按工作区分组的 JSONL 转录；在界面中删除单个对话。
- 记忆：`~/.dsh/storages/` 下的 `nq_memory` 域；短期记录按配置的保留期过期（默认 14 天），长期记录持久保存，直到在记忆中心审阅并删除。
- 计划与账本：`~/.dsh/storages/` 下的 `schedule.json` 与 cost-meter 账本；在计划面板删除任务，从账本清理成本历史。
- 缓存与日志：`.nq/` 日志与构建产物可再生；删除它们不会移除用户数据。

恢复时先停止服务器，用备份替换 `~/.dsh`，再重新启动。交付物留在各自的工作区目录中，随工作区备份，而不随 `~/.dsh` 备份。

## 继续

- [配置模型](./providers.zh.md)
- [会话内提醒](./schedule.zh.md)
- [记忆 MCP](./mcp-memory.zh.md)
- [插件索引](./plugin-market.zh.md)
