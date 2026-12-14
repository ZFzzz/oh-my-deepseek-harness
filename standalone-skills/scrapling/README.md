# Scrapling 独立离线 Skill（Rust 三端单文件版）

**100% 离线、零依赖、三端开箱即用**的网页抓取、正文清洗与 CSS 结构化抽取技能（总大小约 **9.3 MB**，包含 macOS arm64 / macOS x64 / Windows x64 三个原生可执行文件）。

- **零外部拉包**：不依赖 Python、不依赖 `pip`/`uv`、不链接任何第三方动态库（仅依赖操作系统自带系统库）；
- **冷启动 ~10ms**：支持 HTTP/2、gzip/brotli、Cookie、GBK/UTF-8 自动解码、HTML→Markdown 正文清洗、CSS 字段抽取导出 JSON/CSV、批量限速抓取；
- **动态渲染不下载浏览器**：`--engine dynamic` 自动调用本机已安装的 Google Chrome 或 Microsoft Edge（支持通过 `SCRAPLING_CHROME` 指定路径）；
- **独立可迁移**：不绑定念起，可直接复制给念起、Claude Code、Cursor、Antigravity 或终端单独使用。源码位于同级 [../scrapling-rs](../scrapling-rs)。

## 安装到念起（一步即用，无需任何初始化）

### macOS
```bash
cp -R standalone-skills/scrapling ~/.nqh/skills/scrapling
bash ~/.nqh/skills/scrapling/scripts/run.sh doctor
```

### Windows（PowerShell）
```powershell
Copy-Item -Recurse standalone-skills\scrapling "$env:USERPROFILE\.nqh\skills\scrapling"
& "$env:USERPROFILE\.nqh\skills\scrapling\scripts\run.cmd" doctor
```

## 命令行示例

```bash
# 自检
bash ~/.nqh/skills/scrapling/scripts/run.sh doctor

# 单页抓取清洗为 Markdown
bash ~/.nqh/skills/scrapling/scripts/run.sh fetch "https://example.com" --format markdown

# JS 动态渲染（自动调用本机 Chrome/Edge）
bash ~/.nqh/skills/scrapling/scripts/run.sh fetch "https://example.com" --engine dynamic --format json

# CSS 列表抽取并直接导出 CSV
bash ~/.nqh/skills/scrapling/scripts/run.sh extract "https://quotes.toscrape.com/" \
  --item ".quote" \
  --field "text=.text::text" \
  --field "author=.author::text" \
  --output ./quotes.csv
```
