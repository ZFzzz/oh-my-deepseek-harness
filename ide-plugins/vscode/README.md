# Nous·Quest 念起 — VS Code 插件

在 VS Code 侧边栏直接嵌入完整的 **Nous·Quest（念起）AI Agent 工作台**，并与 VS Code 编辑器实现双向联动。

## 核心能力
- **零配置自动直连**：自动发现本机运行的 Nous·Quest 桌面端（`nousquest-ide/desktop.json`），支持桌面端重启自动重连；也支持在设置中配置自定义/远程 Web 地址（`nousquest.serverUrl`）。
- **完整工作台体验**：对话、Agent 工具、本地知识库、分层记忆、代码评审、互联聊天、模型配置 100% 完整保留。
- **编辑器 → 念起**：
  - 自动同步当前 VS Code 工作区根目录和当前文件；
  - 右键「发送到念起」（快捷键 `Cmd+Alt+L` / `Ctrl+Alt+L`）；
  - 右键「让念起解释选中代码」；
  - 右键「让念起修复当前文件报错」（自动采集当前文件 Problems 报错列表及周边代码）；
  - 侧边栏标题栏 / 右键「让念起评审当前变更」。
- **念起 → 编辑器**：在念起回复中点击 `file://` 文件链接可直接跳回 VS Code 并定位到对应行号。

## 离线安装方法
1. 打开 VS Code → 左侧 **扩展（Extensions）** 面板；
2. 点击右上角 `...` 菜单 → 选择 **从 VSIX 安装（Install from VSIX...）**；
3. 选择生成的 `nousquest-vscode-2.3.3.vsix` 完成安装；
4. 点击左侧 Activity Bar 的 **念起** 图标即可使用（确保念起桌面端已启动，或在侧边栏直接点「启动念起桌面端」）。

## 本地开发与打包
```bash
cd ide-plugins/vscode
npm test
npm run package
# 输出：ide-plugins/vscode/out/nousquest-vscode-2.3.3.vsix
```
