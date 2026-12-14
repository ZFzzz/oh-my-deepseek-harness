# NQ Web 类 ChatGPT 外壳设计

[English](2026-11-11-nq-web-chatgpt-like-shell-design.md) | 中文

## 目标

把 DSH Web 外壳重塑为持久的全局导航栏、项目/会话列表列和对话列。布局遵循已批准的三栏目标，不复制 ChatGPT 资产，也不写入硬编码产品样式。

## 已批准结构

```text
shell.rail | sidebar.workspaces | conversation/main | optional rightbar
```

- `shell.rail` 是由框架持有的固定 56px 全局导航列。
- `sidebar` 变成项目/会话列表；关闭意味着宽度为 0，而不是第二个图标栏。
- 主面板保留既有对话和全局面板行为。
- 右侧面板保留既有展示契约。

## 用户体验

- 导航栏承载品牌、置顶全局面板、More 菜单、底部操作和 Settings。
- 项目列承载 New Chat、既有工作区/会话浏览器和项目分组操作。
- 工作区分组、搜索、归档、置顶、重命名、拖动排序和访问规则继续留在 `ui-workspace`。
- 收起项目列时导航栏保持可见。
- 窄视口保留导航栏，并把项目列表呈现为覆盖式 drawer。
- 焦点顺序是导航栏、项目列表、会话行、对话、composer。

## 视觉系统

- 只使用 DSH 主题别名和既有组件 token。
- 导航栏：56px 宽，24px 居中图标目标，选中态使用主题强调。
- 项目列：320-424px 可调，默认 344px；紧凑的项目标题和会话行。
- 对话：约 760px 居中阅读宽度；用户消息可用浅色气泡；助手文本保持轻量阅读块；工具过程默认收起。
- Composer：20-24px 圆角，左侧工具/附件入口，右侧模型和发送控件。

## 实现边界

- `ui-layout`：添加 rail 轨道和 `shell.rail` slot；调整列几何和 drawer 处理。
- `ui-sidebar`：添加 `NavigationRail`；把 `SidebarRoot` 收敛为项目/会话外壳；保留 slot 契约和回调。
- `ui-workspace`：只调整展示；保留其 API 和浏览器行为。
- `ui-chat` / `ui-conversation`：只做阅读和 composer 展示细化。
- 不修改 agent loop、Session 协议、工作区 API 或工具执行。

## 验证

- 布局、sidebar、workspace、chat 和 conversation 的聚焦测试。
- 全仓库 typecheck 和 Web build。
- 生成目录、模块图、依赖、product-use 和翻译检查。
- 针对项目列表展开/收起、drawer、右侧栏、明暗主题和键盘导航做视觉冒烟测试。

## 延期

- 项目列中的文件系统树。
- Office、金融、终端、LSP 或 persona 集成。
- 任何 ChatGPT 专有资产复制品。
