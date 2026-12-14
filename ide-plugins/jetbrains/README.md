# Nous·Quest 念起 — Android Studio / JetBrains 插件

适用于 **Android Studio（2023.3+ / Koala / Ladybug / Meerkat / Narwhal）** 以及 **IntelliJ IDEA、WebStorm、PyCharm、GoLand** 等全系 JetBrains IDE。

## 核心能力
- **完整工作台内嵌**：右侧 `Nous·Quest` ToolWindow 通过内置 JCEF 完整嵌入念起工作台（对话、Agent 工具、本地知识库、记忆、代码评审、互联聊天 100% 保留）。
- **零配置自动直连**：自动发现本机运行的 Nous·Quest 桌面端（`nousquest-ide/desktop.json`），自动绕过公司 HTTP 代理直连 `127.0.0.1`；也支持在 `Settings → Tools → Nous·Quest 念起` 中配置自定义/远程 Web 地址。
- **编辑器双向联动**：
  - 自动同步当前 Android / Gradle 项目根目录与当前活动文件；
  - 编辑器右键「Nous·Quest 念起」菜单支持：
    - **发送到念起**（快捷键 `Alt+Shift+L`）
    - **让念起解释选中代码**
    - **让念起修复当前文件报错**（自动采集当前文件高亮报错及周边代码）
    - **让念起评审当前变更**
  - 点击念起回复中的 `file://` 文件链接可直接跳回 Android Studio 编辑器并定位到精确行号。

## 构建 `.zip` 离线安装包（需要 JDK 17+）
### 方式一：在装有 Android Studio 的电脑上直接打包（推荐，无需额外装 JDK）
1. 直接复用 Android Studio 内置的 JBR（JDK 17/21）：
   - **macOS**：
     ```bash
     export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
     export PATH="$JAVA_HOME/bin:$PATH"
     cd ide-plugins/jetbrains
     ./build-plugin.sh
     ```
   - **Windows (PowerShell)**：
     ```powershell
     $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
     $env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
     cd ide-plugins\jetbrains
     .\build-plugin.ps1
     ```
2. 或者直接用 Android Studio / IntelliJ IDEA 打开 `ide-plugins/jetbrains` 目录，在右侧 **Gradle** 面板运行 `Tasks → intellij platform → buildPlugin`。
3. 构建完成后，离线安装包位于：`ide-plugins/jetbrains/build/distributions/nousquest-jetbrains-2.3.3.zip`。

## 离线安装到 Android Studio
1. 打开 Android Studio → `Settings / Preferences` → `Plugins`；
2. 点击右上角齿轮图标 `⚙️` → 选择 **Install Plugin from Disk...**；
3. 选择 `nousquest-jetbrains-2.3.3.zip` 并重启 Android Studio；
4. 点击右侧边栏 **Nous·Quest** 图标即可使用。
