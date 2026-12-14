<!-- 最后由 Codex 更新：2026-11-16 -->
## 实时进度（随时可打开本文件查看）
- 最近一次更新：2026-11-16
- 已完成：B1 启动向导、B4 错误可读化（生产接线）、B5 模型管理、C1 记忆中心、C2 插件中心、C3 自动化可视化、C4 文档工作台、C5 项目与文件、D1 权限审计、E1 插件开发套件、E3 品牌规范；typecheck 5 门全过；全量测试收尾完成：53749 通过，剩余 319 个失败全部为本机环境限制（285）或并行负载超时（34，单独跑全绿），与本次改动无关
- 部分完成：B2 设置中心（缺搜索）、B3 会话管理（缺归档/全局搜索/重新生成/编辑重发）、C6 多模态（缺截图理解）、D2 数据安全（缺静态加密）、D3 稳定性（缺崩溃恢复/断点续跑/离线）、E2 团队协作（共享会话已挂载；角色权限按用户要求取消）
- 未开始：D4 性能体积（安装包瘦身与 A1 打包耦合，建议随 A1 一起做）、A1-A5（按要求本轮不动）
- 2026-11-16 外部能力接入（F 组）：F1 代码评审页、F2 REA（默认关闭）、F3 图绳全部完成；typecheck 5 门、build 10 门、目录校验 10 门全过，焦点测试全绿（宿主 146 例 + 图绳客户端 133 例含重叠），翻译配对 13 对一致

# Nous·Quest 改造总清单

状态：✅ 完成　🔨 进行中　⬜ 待做

## A. 遗留收尾（先做）
- ⬜ A1 打包：Mac arm64 / Mac x64 / Windows x64 三个安装包重打（含全部改动）
- ⬜ A2 Purge：隐藏自定义配置页，加「全量注入」总开关（后端 fullInjection 已完成）
- ⬜ A3 品牌：启动界面 logo 定稿（用户确认画风）、语音保持原生
- ⬜ A4 文档产物：config-catalog / module-graph 等生成物重新生成
- ⬜ A5 桌面端 macOS 红绿灯/底部灰条上线验证

## B. P0 基础体验
- ✅ B1 首次启动向导：模型 → Key → 工作区 3 步（SetupWizard，复用 Models 凭据编辑器与工作区控制器；跳过/完成同样持久化确认，不再自动弹出）
- 🔨 B2 统一设置中心：SettingsRoot 统一外壳（分区导航栏 + 模态面板 + 账户菜单）已完成；设置项搜索未做
- 🔨 B3 会话管理：重命名（既有）、面板置顶（panel-pins）、导出 Markdown（session-log-export）、引用（既有）、命令弹窗 open(name, sessionId) 已完成；归档、全局搜索、重新生成、编辑重发未做
- ✅ B4 错误可读化：8 类模型请求错误码 → 中文提示 + 一键重试 / 切换模型 / 查看原始错误；生产接线走 turn/end 事件（prompt RPC 仅准入，模型失败经事件到达）
- ✅ B5 模型管理：多 provider、每会话切换、推理强度、上下文窗口、成本预估（pricing.ts 价格表 + 向导内展示）

## C. P1 工作台核心
- ✅ C1 记忆中心升级：nq-memory CRUD/搜索/来源/作用域 + ui-memory-center 新页面 + 导入导出（nqMemory/export、nqMemory/import，owner-only）
- ✅ C2 插件中心：分类目录、搜索、详情、权限说明、更新检查（market-check）、依赖体检（health）
- ✅ C3 自动化可视化：任务列表/运行历史/cron 编辑（ui-schedule 既有）+ 失败告警（nq-heartbeat）+ nq-web/nq-headless 挂载 + nq-notify-me 完成通知
- ✅ C4 文档工作台：nq-docs 模板库、批量填充、预览、转换质量报告
- ✅ C5 项目与文件：文件树/编辑器预览（既有）+ Git 状态（ui-sidebar-files GitStatus）+ 变更审阅（workspace-changes）
- 🔨 C6 多模态输入：拖拽图片/PDF（ui-attachment 既有）、语音输入（原生）可用；截图理解未做

## D. P1/P2 可信与稳定
- ✅ D1 权限审计：审批记录面板（ApprovalAuditPanel）+ JSON/纯文本日志导出 + 危险操作二次确认（danger.ts）
- 🔨 D2 数据安全：备份/恢复（tar）、一键清除、隐私模式（storage/data-safety 新包）已完成；静态加密与 OS 钥匙串集成在代码中明确列为 gaps
- 🔨 D3 稳定性：网络诊断（NetworkDiagnosticsPanel）已完成；崩溃恢复、断点续跑、离线模式未做
- ⬜ D4 性能体积：安装包瘦身（LibreOffice/Python/Node 按需）与 A1 打包耦合、风险高，建议随 A1 一起做；缓存命中看板由 client-ui-stats 覆盖（已挂载 nq-web）；启动提速未做

## E. P2 生态
- ✅ E1 插件开发套件：examples/plugin-template 模板 + nq:plugin:new 脚手架脚本 + 用户指南章节；端到端冒烟通过
- 🔨 E2 团队协作：liveshare 共享会话已挂载（nq-web）；角色权限已按用户要求取消
- ✅ E3 品牌设计规范：NOUS_QUEST_BRAND.md/.zh.md（logo、启动动画、文案语气）+ 翻译配对校验通过

## F. 外部能力接入（2026-11-16，参考项目自主重实现）
- ✅ F1 代码评审页：nq-code-review（host：包装阿里 open-code-review `ocr` CLI，子进程 seam + 运行注册表 + 2 个模型工具）+ client-ui-code-review（专属侧栏页面：工作区/范围选择、运行、按文件分组的 findings、严重度过滤、历史运行）；用户需自行 `npm i -g @alibaba-group/open-code-review` 并 `ocr config`
- ✅ F2 REA 逆向工程：nq-rea 包装 rea-agents@6.9.0 MCP（npx 锁定版本）+ 内置 reverse-engineer-anything 技能（MIT，upstream/ 来源与完整性记录）；默认 enabled:false，双用途工具仅限合法授权分析；nq-web/nq-headless 已挂载
- ✅ F3 图绳（PicRope 同功能）：nq-pic-rope（host：截图/文字暂存持久化，dshHome 下图片文件 + 原子 index.json，容量上限拒绝式保护）+ client-ui-pic-rope（挂绳横条：点击复制/拖出到聊天、粘贴/导入/录屏采集、篮子多选批量、应用内贴图拖动缩放、文字信封搜索）；纯概念重实现，无上游代码（上游 C# MIT）；OS 级置顶/全局快捷键/区域截图为 Web 形态已知缺口

## 已完成记录
- ✅ 2026-11-16：F 组外部能力接入完成——nq-code-review/client-ui-code-review（ocr CLI 包装 + 专属评审页）、nq-rea（rea-agents@6.9.0 MCP + 内置逆向技能，默认关闭）、nq-pic-rope/client-ui-pic-rope（图绳同功能插件，纯自主重实现）；实验包 Remote 改 forge 式自挂载（bundle-input-isolation 合规）；vendor/dsh-deep-ptc 补 manifest 行（上游 v1.6.1 af2bdaf9 逐字节核对，V38 日志）；typert 43 产物、cordis-catalog 129 产物、tool/config/client/dependency/module-graph 等目录全部重生成并 --check 通过；测试内 10 处 as unknown 全部消除（no-unknown-casts 新增违规为零）
- ✅ 移除内置 our-free-model / nq-cost-meter
- ✅ 内置 plan-note、purge、startup-screen、boot-animation
- ✅ 技能与插件合并入口（Plugins / Skills 两个 tab）
- ✅ 内置插件停用后仍可再次启用
- ✅ purge 仅 unrestricted 预设注入（fullInjection 后端开关）
- ✅ 启动界面文字品牌、语音恢复原生、LOGO 墨线剪影
- ✅ 管理员登录功能已按用户要求取消
- ✅ 2026-11-15：B/C/D/E 主体落地（6 个子 Agent 并行 + 集成）；typecheck 5 门全过；清理 src 内 1500+ 编译残留；修复 liveshare 时间炸弹测试（硬编码日期过期）；补齐 5 个 README 双语对记录
- ✅ 2026-11-15：测试与产物收尾——修复 doc-standard（kind/结构）、CSS 四门（elevation/radius/hover/scrollbar）、locale 词典 parity、retry-policy、completed-tool-arguments、app-frame、boot-page、package-target、optional-bundles/profile-mcp（purge 旧 redteam 行清理）；恢复 ui-schedule/ui-skill-store 的 sidebar.panellist 注册；vendor/README.md 补 4 个新内置插件 manifest 行（上游 commit 已逐一核对：boot 24c71129 / plan-note e76576bf / purge 003ae687 / startup 01d6cca4，lib 载荷与上游一致）并重生成 THIRD_PARTY_NOTICES；重生成 tool-catalog（新增 docs_*×6、skill_store_*×2）并补齐中文对；重录 nq-context/nq-rewind integrity 归一化哈希（运行时载荷与上游逐字节一致）；翻译配对 1233 对全过。全量套件 53749 通过 / 319 失败：285 为本机环境（Python 3.9.6<3.10、macOS 无 ulimit -v、Apple Git 2.39.5 无 GIT_ATTR_SOURCE、vswhere 仅 Windows），34 为并行负载 5s 超时（涉及文件单独运行全部通过）
- 2026-11-17：图绳与代码审查重构落地——图绳收敛为纯图片剪贴板（截图/区域裁剪/自动复制/哈希去重/v1 迁移），代码审查收敛为“目标快照 → Reviewer → 证据校验 → 持久化 Markdown/JSON 报告”（本地 working/commit/range，PR Provider 预留）；nq-web 默认启用代码审查；Typert、tool/cordis catalog、双语 README 全部重生成，build:artifacts 与 build:check 通过。
