---
name: scrapling
description: 基于 Rust 单文件二进制的离线网页抓取、正文清洗与结构化抽取技能。用于抓公开网页正文（转干净 Markdown/纯文本省 Token）、按 CSS 选择器抽取结构化字段并导出 CSV/JSON、批量抓多页列表，以及调用本机 Chrome/Edge 渲染 JS 动态页。零 Python 依赖、不从外网拉包，开箱即用。
whenToUse: 当用户需要抓取公开网页正文、批量采集结构化数据导出 CSV/JSON、或抓取 JS 动态渲染公开页时使用；需要交互操作/登录/调试/接管本机 Chrome 时改用 agent-browser 或 Playwright。
---

# Scrapling 离线网页采集与结构化抽取（Rust 单文件版）

面向 AI Agent 的低 Token、零依赖网页采集技能：由 Rust 原生可执行文件在本地完成抓取、GBK/UTF-8 自动解码、正文清洗、CSS 结构化提取与 CSV/JSON 落盘，只把干净结果和摘要返回给模型。

## 工具路由边界（先判断，再动手）

| 场景 | 应该用什么 |
|---|---|
| 抓公开网页正文总结、批量采列表/多页导出 CSV/JSON、单页 JS 静态化抽取 | **本技能（`scrapling`）** |
| 日常打开网页浏览、点击按钮、常规表单交互 | `agent-browser` |
| 复杂 iframe / Shadow DOM、拖拽、上传下载、抓 Network/Console、接管本机已登录 Chrome（CDP） | `Playwright MCP` |

## 严格合规边界

- 仅用于抓取**公开可访问**或**已获授权**的网页数据。
- **禁止**绕过或破解验证码（CAPTCHA / Turnstile / 人机验证）、付费墙、权限控制或未授权登录接口。遇到需要人工登录、付费或人机验证的页面时，**立即停止并向用户说明拦截原因**。
- 批量抓取务必保留礼貌限速（默认 `--delay 1.0` 秒），避免高频请求冲击目标站点。

---

## 完全离线运行（零安装、零外网拉包、三端通用）

本技能直接内置 Rust 原生二进制（`bin/scrapling-darwin-arm64`、`bin/scrapling-darwin-x64`、`bin/scrapling-win32-x64.exe`，合计约 9.3 MB）：
- **零外部依赖**：不需要 Python、不需要 `pip`/`uv`、不连外网下任何包；
- **动态渲染免下浏览器**：`--engine dynamic` 自动调用本机已安装的 Google Chrome 或 Microsoft Edge（`--headless=new --dump-dom`）；
- **启动入口**：
  - macOS：`bash <skill_dir>/scripts/run.sh <命令>`
  - Windows：`"<skill_dir>\scripts\run.cmd" <命令>`（或直接执行 `<skill_dir>\bin\scrapling-win32-x64.exe`）

自检命令：
```bash
bash <skill_dir>/scripts/run.sh doctor
```

---

## 标准执行流程（优先省 Token）

1. **先用轻量 HTTP 引擎（`--engine http`，默认）**：冷启动 ~10ms、支持系统 TLS、HTTP/2、gzip/brotli 与 GBK/UTF-8 自动解码。
2. **返回正文过短或页面依赖前端 JS 渲染时**，再升级为 `--engine dynamic`（可加 `--network-idle` 或 `--wait-ms 8000`、`--disable-resources`）。
3. **优先用 `--selector` / `extract` 精准提取**，大批量数据必须通过 `--output` 直接落盘 JSON/CSV，只向对话输出行数统计与前几条样例，不要把整页 HTML 贴进上下文。

---

## 常用命令速查

### 1. 单页抓取正文（转干净 Markdown / 纯文本）

```bash
# 提取整页清洗后的 Markdown 正文（自动去 script/style/svg，链接自动补全绝对地址）
bash <skill_dir>/scripts/run.sh fetch "https://example.com/article" --format markdown

# 只抓正文主容器，进一步省 Token，并保存到文件
bash <skill_dir>/scripts/run.sh fetch "https://example.com/article" \
  --selector "article, main" \
  --format markdown \
  --output ./article.md

# JS 动态渲染页面（自动调用本机 Chrome/Edge）
bash <skill_dir>/scripts/run.sh fetch "https://example.com/spa" \
  --engine dynamic \
  --network-idle \
  --format markdown
```

### 2. 结构化列表抽取（直接导出 JSON / CSV）

使用 `--item` 指定每条记录的容器选择器，用多个 `--field 名称=选择器` 指定字段：
- `::text` 提取文本（或省略，默认提文本）
- `::attr(href)` 或 `@href` 提取属性（`href`/`src` 自动补全为绝对 URL）
- 末尾加 `[]` 提取多值数组；选择器留空或写 `.` 表示取容器自身属性

```bash
bash <skill_dir>/scripts/run.sh extract "https://quotes.toscrape.com/" \
  --item ".quote" \
  --field "text=.text::text" \
  --field "author=.author::text" \
  --field "tags=.tags .tag::text[]" \
  --output ./quotes.csv
```

### 3. 批量多 URL 采集

```bash
# 从 urls.txt（每行一个 URL，支持 # 注释）批量提取并导出 CSV，默认间隔 1 秒
bash <skill_dir>/scripts/run.sh batch \
  --urls-file ./urls.txt \
  --item ".product" \
  --field "name=h3::text" \
  --field "price=.price::text" \
  --field "url=a@href" \
  --delay 1.2 \
  --output ./products.csv
```

---

## 常见异常与处理

| 现象 | 原因 | 处理 |
|---|---|---|
| `--engine dynamic` 报错找不到浏览器 | 本机未检测到 Chrome/Edge | 安装 Chrome/Edge，或通过环境变量 `SCRAPLING_CHROME` 指定可执行文件路径 |
| 返回 `blocked` / 401 / 403 / 429 | 目标站需登录、限流或有人机验证 | **不要硬绕**，停止并告知用户 |
| 抓回来的正文几乎为空 | 目标页为纯前端 SPA 渲染 | 切 `--engine dynamic --network-idle`（或 `--wait-ms 8000`）重试 |
| 仅支持 CSS 选择器 | Rust 版内置 CSS 引擎（无 XPath） | 改用标准 CSS 选择器（如 `div.card > a@href`） |
