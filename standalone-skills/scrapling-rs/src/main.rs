//! scrapling: offline single-binary web fetch, clean-to-Markdown and CSS
//! extraction CLI for AI agents. No runtime downloads: HTTP uses the system TLS
//! stack, dynamic pages are rendered by the locally installed Chrome/Edge.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use clap::{Args, Parser, Subcommand, ValueEnum};
use reqwest::blocking::Client;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE, USER_AGENT};
use scraper::{ElementRef, Html, Node, Selector};
use serde_json::{json, Map, Value};
use url::Url;

type R<T> = Result<T, String>;
type Row = Map<String, Value>;

#[cfg(target_os = "windows")]
const DEFAULT_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
#[cfg(target_os = "macos")]
const DEFAULT_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
const DEFAULT_UA: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

const BLOCK_MARKERS: &[&str] = &[
    "verify you are human",
    "just a moment...",
    "cf-turnstile",
    "g-recaptcha",
    "h-captcha",
    "please complete the security check",
    "attention required! | cloudflare",
    "access denied",
];

const SKIP_TAGS: &[&str] = &["head", "script", "style", "noscript", "svg", "template", "iframe", "canvas", "img"];
const BLOCK_TAGS: &[&str] = &[
    "p", "div", "section", "article", "header", "footer", "main", "aside", "nav", "blockquote", "pre",
    "ul", "ol", "table", "tr", "form", "figure", "figcaption", "dl", "dt", "dd",
];

// ---------------------------------------------------------------- CLI

#[derive(Parser)]
#[command(name = "scrapling", version, about = "离线网页抓取、正文清洗与结构化抽取工具")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// 检查运行环境（本机 Chrome/Edge 是否可用于动态渲染）
    Doctor,
    /// 抓取单页并清洗为 Markdown / 纯文本 / JSON / HTML
    Fetch(FetchArgs),
    /// 按 CSS 选择器抽取结构化字段并导出 JSON/CSV
    Extract(ExtractArgs),
    /// 批量抓取多个 URL 并汇总导出
    Batch(BatchArgs),
}

#[derive(Clone, Copy, PartialEq, ValueEnum)]
enum Engine {
    Http,
    Dynamic,
}

#[derive(Clone, Copy, ValueEnum)]
enum Format {
    Markdown,
    Text,
    Json,
    Html,
}

#[derive(Args, Clone)]
struct Common {
    /// 抓取引擎：http（默认，快）或 dynamic（本机 Chrome/Edge 渲染 JS）
    #[arg(long, value_enum, default_value_t = Engine::Http)]
    engine: Engine,
    /// 超时秒数
    #[arg(long, default_value_t = 25)]
    timeout: u64,
    /// dynamic 模式下给页面更长的异步加载时间（8 秒）
    #[arg(long)]
    network_idle: bool,
    /// dynamic 模式下页面渲染等待毫秒数（默认 3000，--network-idle 时 8000）
    #[arg(long)]
    wait_ms: Option<u64>,
    /// dynamic 模式下不加载图片以提速
    #[arg(long)]
    disable_resources: bool,
    /// 自定义请求头 'Key: Value'，可重复（dynamic 模式仅 User-Agent 生效）
    #[arg(long = "header")]
    header: Vec<String>,
    /// 代理地址，例如 http://127.0.0.1:7890
    #[arg(long)]
    proxy: Option<String>,
}

#[derive(Args)]
struct FetchArgs {
    url: String,
    #[command(flatten)]
    common: Common,
    /// 限定提取区域的 CSS 选择器，例如 'article, main'
    #[arg(long)]
    selector: Option<String>,
    #[arg(long, value_enum, default_value_t = Format::Markdown)]
    format: Format,
    /// 标准输出最大字符数（0 为不截断）
    #[arg(long, default_value_t = 16000)]
    max_chars: usize,
    /// 写入文件（指定后 stdout 只打印摘要）
    #[arg(long)]
    output: Option<PathBuf>,
}

#[derive(Args)]
struct ExtractArgs {
    url: String,
    #[command(flatten)]
    common: Common,
    /// 单条记录的容器选择器，例如 '.quote'
    #[arg(long)]
    item: Option<String>,
    /// 字段映射 'name=selector'（支持 ::text / ::attr(x) / @x / 结尾 []），可重复
    #[arg(long = "field", required = true)]
    field: Vec<String>,
    /// 输出 .json 或 .csv
    #[arg(long)]
    output: Option<PathBuf>,
}

#[derive(Args)]
struct BatchArgs {
    urls: Vec<String>,
    /// URL 列表文件（每行一个，支持 # 注释）
    #[arg(long)]
    urls_file: Option<PathBuf>,
    #[command(flatten)]
    common: Common,
    /// 未传 --field 时限定正文区域的 CSS 选择器
    #[arg(long)]
    selector: Option<String>,
    #[arg(long)]
    item: Option<String>,
    #[arg(long = "field")]
    field: Vec<String>,
    /// 相邻请求间隔秒数
    #[arg(long, default_value_t = 1.0)]
    delay: f64,
    #[arg(long)]
    output: Option<PathBuf>,
}

// ---------------------------------------------------------------- fetching

struct Page {
    final_url: String,
    status: Option<u16>,
    html: String,
}

struct Fetcher {
    opts: Common,
    client: Option<Client>,
    user_agent: String,
}

impl Fetcher {
    fn new(opts: &Common) -> R<Self> {
        let headers = build_headers(&opts.header)?;
        let user_agent = headers
            .get(USER_AGENT)
            .and_then(|v| v.to_str().ok())
            .unwrap_or(DEFAULT_UA)
            .to_string();
        let client = if opts.engine == Engine::Http {
            let mut builder = Client::builder()
                .default_headers(headers)
                .timeout(Duration::from_secs(opts.timeout))
                .cookie_store(true);
            if let Some(proxy) = &opts.proxy {
                builder = builder.proxy(reqwest::Proxy::all(proxy).map_err(|e| format!("无效代理地址: {e}"))?);
            }
            Some(builder.build().map_err(|e| format!("初始化 HTTP 客户端失败: {}", chain(&e)))?)
        } else {
            None
        };
        Ok(Self { opts: opts.clone(), client, user_agent })
    }

    fn fetch(&self, url: &str) -> R<Page> {
        match &self.client {
            Some(client) => fetch_http(client, url),
            None => fetch_chrome(url, &self.opts, &self.user_agent),
        }
    }
}

fn build_headers(raw: &[String]) -> R<HeaderMap> {
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(DEFAULT_UA));
    headers.insert(ACCEPT, HeaderValue::from_static("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"));
    headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_static("zh-CN,zh;q=0.9,en;q=0.8"));
    for item in raw {
        let (key, value) = item
            .split_once(':')
            .ok_or_else(|| format!("无效 header（需要 'Key: Value' 格式）: {item}"))?;
        let name = HeaderName::from_bytes(key.trim().as_bytes()).map_err(|e| format!("无效 header 名称 {key}: {e}"))?;
        let value = HeaderValue::from_str(value.trim()).map_err(|e| format!("无效 header 值 {value}: {e}"))?;
        headers.insert(name, value);
    }
    Ok(headers)
}

fn chain(err: &dyn std::error::Error) -> String {
    let mut text = err.to_string();
    let mut source = err.source();
    while let Some(inner) = source {
        text.push_str(": ");
        text.push_str(&inner.to_string());
        source = inner.source();
    }
    text
}

fn fetch_http(client: &Client, url: &str) -> R<Page> {
    let resp = client.get(url).send().map_err(|e| format!("请求失败: {}", chain(&e)))?;
    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    let content_type = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let bytes = resp.bytes().map_err(|e| format!("读取响应失败: {}", chain(&e)))?;
    Ok(Page { final_url, status: Some(status), html: decode_body(&bytes, &content_type) })
}

/// Decode by the Content-Type charset, else a `<meta charset>` in the first
/// 4 KB (common on GBK Chinese sites), else UTF-8. BOMs win over both.
fn decode_body(bytes: &[u8], content_type: &str) -> String {
    let label = find_charset(&content_type.to_ascii_lowercase()).or_else(|| {
        let head = &bytes[..bytes.len().min(4096)];
        find_charset(&String::from_utf8_lossy(head).to_ascii_lowercase())
    });
    let encoding = label
        .and_then(|l| encoding_rs::Encoding::for_label(l.as_bytes()))
        .unwrap_or(encoding_rs::UTF_8);
    encoding.decode(bytes).0.into_owned()
}

fn find_charset(text: &str) -> Option<String> {
    let start = text.find("charset=")? + "charset=".len();
    let rest = text[start..].trim_start_matches(['"', '\'']);
    let end = rest
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        .unwrap_or(rest.len());
    (end > 0).then(|| rest[..end].to_string())
}

fn chrome_candidates() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(custom) = std::env::var("SCRAPLING_CHROME") {
        paths.push(PathBuf::from(custom));
    }
    #[cfg(target_os = "macos")]
    {
        for app in ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge"] {
            paths.push(Path::new("/Applications").join(app));
            if let Ok(home) = std::env::var("HOME") {
                paths.push(Path::new(&home).join("Applications").join(app));
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        for var in ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"] {
            if let Ok(base) = std::env::var(var) {
                paths.push(Path::new(&base).join(r"Google\Chrome\Application\chrome.exe"));
            }
        }
        for var in ["ProgramFiles(x86)", "ProgramFiles"] {
            if let Ok(base) = std::env::var(var) {
                paths.push(Path::new(&base).join(r"Microsoft\Edge\Application\msedge.exe"));
            }
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        for bin in ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"] {
            paths.push(PathBuf::from(bin));
        }
    }
    paths
}

fn detect_chrome() -> Option<PathBuf> {
    chrome_candidates().into_iter().find(|p| p.is_file())
}

/// Render with the local browser's headless `--dump-dom`; a throwaway profile
/// keeps it from attaching to the user's running browser.
fn fetch_chrome(url: &str, opts: &Common, user_agent: &str) -> R<Page> {
    let chrome = detect_chrome().ok_or("动态渲染需要本机已安装 Google Chrome 或 Microsoft Edge（不会从外网下载浏览器）")?;
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default();
    let profile = std::env::temp_dir().join(format!("scrapling-chrome-{}-{nanos}", std::process::id()));
    let budget = opts.wait_ms.unwrap_or(if opts.network_idle { 8000 } else { 3000 });

    let mut cmd = Command::new(&chrome);
    cmd.args([
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-sync",
        "--mute-audio",
        "--hide-scrollbars",
    ])
    .arg(format!("--user-data-dir={}", profile.display()))
    .arg(format!("--virtual-time-budget={budget}"))
    .arg(format!("--user-agent={user_agent}"));
    if let Some(proxy) = &opts.proxy {
        cmd.arg(format!("--proxy-server={proxy}"));
    }
    if opts.disable_resources {
        cmd.arg("--blink-settings=imagesEnabled=false");
    }
    cmd.arg("--dump-dom").arg(url);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());

    let mut child = cmd.spawn().map_err(|e| format!("无法启动浏览器 {}: {e}", chrome.display()))?;
    let mut stdout = child.stdout.take().ok_or("无法读取浏览器输出")?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        let _ = tx.send(buf);
    });

    let deadline = Instant::now() + Duration::from_secs(opts.timeout) + Duration::from_millis(budget);
    let outcome = loop {
        match child.try_wait() {
            Ok(Some(_)) => break Ok(()),
            Ok(None) if Instant::now() >= deadline => break Err(format!("浏览器渲染超时（{} 秒）", opts.timeout)),
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(e) => break Err(format!("等待浏览器进程失败: {e}")),
        }
    };
    if outcome.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    // Helper processes may briefly hold the pipe; never block forever on it.
    let buf = rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
    let _ = fs::remove_dir_all(&profile);
    outcome?;

    let html = String::from_utf8_lossy(&buf).into_owned();
    if html.trim().is_empty() {
        return Err("浏览器未返回页面内容（URL 无法访问或渲染失败）".into());
    }
    Ok(Page { final_url: url.to_string(), status: None, html })
}

fn prefix(text: &str, max_bytes: usize) -> &str {
    let mut end = max_bytes.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn detect_block(status: Option<u16>, html: &str) -> Option<String> {
    if let Some(code @ (401 | 403 | 407 | 429)) = status {
        return Some(format!("HTTP {code}（目标站点拒绝访问、需要登录认证或触发限流）"));
    }
    let sample = prefix(html, 8000).to_lowercase();
    BLOCK_MARKERS
        .iter()
        .find(|marker| sample.contains(*marker))
        .map(|marker| format!("检测到人机验证或访问拦截标记 ({marker})，按合规策略停止采集"))
}

// ---------------------------------------------------------------- HTML → text

fn css(selector: &str) -> R<Selector> {
    Selector::parse(selector).map_err(|e| format!("无效 CSS 选择器 `{selector}`: {e}"))
}

fn collapse_ws(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn absolutize(base: Option<&Url>, href: &str) -> String {
    base.and_then(|b| b.join(href).ok())
        .map(|u| u.to_string())
        .unwrap_or_else(|| href.to_string())
}

fn element_text(el: ElementRef<'_>) -> String {
    collapse_ws(&el.text().collect::<Vec<_>>().join(" "))
}

fn page_title(doc: &Html) -> String {
    css("title")
        .ok()
        .and_then(|sel| doc.select(&sel).next().map(element_text))
        .unwrap_or_default()
}

struct Render<'a> {
    base: Option<&'a Url>,
    plain: bool,
}

impl Render<'_> {
    fn children(&self, el: ElementRef<'_>, out: &mut String) {
        for child in el.children() {
            if let Some(child_el) = ElementRef::wrap(child) {
                self.element(child_el, out);
            } else if let Node::Text(text) = child.value() {
                push_text(text, out);
            }
        }
    }

    fn element(&self, el: ElementRef<'_>, out: &mut String) {
        let name = el.value().name();
        if SKIP_TAGS.contains(&name) {
            return;
        }
        if let Some(level) = heading_level(name) {
            out.push_str("\n\n");
            if !self.plain {
                out.push_str(&"#".repeat(level));
                out.push(' ');
            }
            self.children(el, out);
            out.push('\n');
            return;
        }
        match name {
            "br" => out.push('\n'),
            "hr" => out.push_str(if self.plain { "\n\n" } else { "\n\n---\n\n" }),
            "li" => {
                out.push_str("\n- ");
                self.children(el, out);
            }
            "td" | "th" => {
                out.push_str(" | ");
                self.children(el, out);
            }
            "a" => {
                let mut label = String::new();
                self.children(el, &mut label);
                let label = collapse_ws(&label);
                if label.is_empty() {
                    return;
                }
                let href = el.value().attr("href").map(str::trim).filter(|h| {
                    !h.is_empty() && !h.starts_with('#') && !h.to_ascii_lowercase().starts_with("javascript:")
                });
                match href {
                    Some(h) if !self.plain => {
                        out.push_str(&format!("[{label}]({})", absolutize(self.base, h)));
                    }
                    _ => out.push_str(&label),
                }
            }
            _ if BLOCK_TAGS.contains(&name) => {
                out.push_str("\n\n");
                self.children(el, out);
                out.push('\n');
            }
            _ => self.children(el, out),
        }
    }
}

fn heading_level(name: &str) -> Option<usize> {
    match name {
        "h1" => Some(1),
        "h2" => Some(2),
        "h3" => Some(3),
        "h4" => Some(4),
        "h5" => Some(5),
        "h6" => Some(6),
        _ => None,
    }
}

fn push_text(text: &str, out: &mut String) {
    let mut last_space = out.is_empty() || out.ends_with(char::is_whitespace);
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !last_space {
                out.push(' ');
                last_space = true;
            }
        } else {
            out.push(ch);
            last_space = false;
        }
    }
}

fn normalize(raw: &str) -> String {
    let mut lines: Vec<&str> = Vec::new();
    let mut blank = false;
    for line in raw.lines().map(str::trim) {
        if line.is_empty() {
            if !lines.is_empty() && !blank {
                lines.push("");
            }
            blank = true;
        } else {
            lines.push(line);
            blank = false;
        }
    }
    while lines.last() == Some(&"") {
        lines.pop();
    }
    lines.join("\n")
}

fn render(targets: &[ElementRef<'_>], base: Option<&Url>, plain: bool) -> String {
    let renderer = Render { base, plain };
    let mut out = String::new();
    for el in targets {
        renderer.element(*el, &mut out);
        out.push_str("\n\n");
    }
    normalize(&out)
}

// ---------------------------------------------------------------- extraction

struct Field {
    name: String,
    selector: Option<Selector>,
    attr: Option<String>,
    many: bool,
}

/// `name=selector` where selector may end with `[]` (list), `::text`,
/// `::attr(x)` or `@x`; an empty selector or `.` means the container itself.
fn parse_field(spec: &str) -> R<Field> {
    let (name, expr) = spec
        .split_once('=')
        .ok_or_else(|| format!("--field 必须为 '字段名=选择器' 格式，收到: {spec}"))?;
    let name = name.trim();
    let mut expr = expr.trim().to_string();
    if name.is_empty() || expr.is_empty() {
        return Err(format!("--field 字段名与选择器不能为空: {spec}"));
    }
    let mut many = false;
    if let Some(rest) = expr.strip_suffix("[]") {
        expr = rest.trim().to_string();
        many = true;
    }
    let mut attr = None;
    if let (Some(start), true) = (expr.rfind("::attr("), expr.ends_with(')')) {
        attr = Some(expr[start + "::attr(".len()..expr.len() - 1].trim().to_string());
        expr = expr[..start].trim().to_string();
    } else if let Some(rest) = expr.strip_suffix("::text") {
        expr = rest.trim().to_string();
    } else if let Some((base, candidate)) = expr.rsplit_once('@') {
        if !candidate.is_empty() && candidate.chars().all(|c| c.is_ascii_alphanumeric() || "_:-".contains(c)) {
            attr = Some(candidate.to_string());
            expr = base.trim().to_string();
        }
    }
    let selector = if expr.is_empty() || expr == "." { None } else { Some(css(&expr)?) };
    Ok(Field { name: name.to_string(), selector, attr, many })
}

fn extract_rows(doc: &Html, base: Option<&Url>, item: Option<&str>, fields: &[Field]) -> R<Vec<Row>> {
    let containers: Vec<ElementRef<'_>> = match item {
        Some(selector) => {
            let sel = css(selector)?;
            doc.select(&sel).collect()
        }
        None => vec![doc.root_element()],
    };
    let mut rows = Vec::new();
    for container in containers {
        let mut row = Row::new();
        let mut filled = false;
        for field in fields {
            let matches: Vec<ElementRef<'_>> = match &field.selector {
                Some(sel) => container.select(sel).collect(),
                None => vec![container],
            };
            let values: Vec<String> = matches
                .into_iter()
                .map(|el| match &field.attr {
                    None => element_text(el),
                    Some(attr) => {
                        let raw = el.value().attr(attr).unwrap_or("").trim();
                        if !raw.is_empty() && (attr == "href" || attr == "src") {
                            absolutize(base, raw)
                        } else {
                            raw.to_string()
                        }
                    }
                })
                .filter(|v| !v.is_empty())
                .collect();
            filled |= !values.is_empty();
            let value = if field.many {
                Value::Array(values.into_iter().map(Value::String).collect())
            } else {
                Value::String(values.into_iter().next().unwrap_or_default())
            };
            row.insert(field.name.clone(), value);
        }
        if filled {
            rows.push(row);
        }
    }
    Ok(rows)
}

fn cell(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    }
}

fn ensure_parent(path: &Path) -> R<()> {
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => fs::create_dir_all(parent).map_err(|e| format!("无法创建目录 {}: {e}", parent.display())),
        _ => Ok(()),
    }
}

fn write_rows(rows: &[Row], path: &Path) -> R<()> {
    ensure_parent(path)?;
    let is_csv = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("csv"));
    let io = |e: std::io::Error| format!("写入 {} 失败: {e}", path.display());
    if !is_csv {
        let text = serde_json::to_string_pretty(rows).map_err(|e| e.to_string())?;
        return fs::write(path, text + "\n").map_err(io);
    }
    let mut keys: Vec<&String> = Vec::new();
    for row in rows {
        for key in row.keys() {
            if !keys.contains(&key) {
                keys.push(key);
            }
        }
    }
    let mut file = fs::File::create(path).map_err(io)?;
    file.write_all("\u{feff}".as_bytes()).map_err(io)?;
    let mut writer = csv::Writer::from_writer(file);
    let csv_err = |e: csv::Error| format!("写入 {} 失败: {e}", path.display());
    if !keys.is_empty() {
        writer.write_record(keys.iter().map(|k| k.as_str())).map_err(csv_err)?;
    }
    for row in rows {
        writer.write_record(keys.iter().map(|k| cell(row.get(*k)))).map_err(csv_err)?;
    }
    writer.flush().map_err(io)
}

fn absolute(path: &Path) -> String {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()).display().to_string()
}

fn print_json(value: &Value) {
    println!("{}", serde_json::to_string_pretty(value).unwrap_or_default());
}

fn engine_name(engine: Engine) -> &'static str {
    match engine {
        Engine::Http => "http",
        Engine::Dynamic => "dynamic",
    }
}

// ---------------------------------------------------------------- commands

fn cmd_doctor() -> R<u8> {
    let chrome = detect_chrome();
    let mut hints = Vec::new();
    if chrome.is_none() {
        hints.push("未检测到本机 Chrome/Edge：http 引擎正常可用，dynamic 引擎需要本机安装 Google Chrome 或 Microsoft Edge（可用 SCRAPLING_CHROME 指定路径）");
    }
    print_json(&json!({
        "offline_bundle": true,
        "engine": "rust",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
        "http_fetcher_ready": true,
        "dynamic_fetcher_ready": chrome.is_some(),
        "local_chrome": chrome.map(|p| p.display().to_string()),
        "hints": hints,
    }));
    Ok(0)
}

fn cmd_fetch(args: FetchArgs) -> R<u8> {
    let fetcher = Fetcher::new(&args.common)?;
    let page = fetcher.fetch(&args.url)?;
    if let Some(reason) = detect_block(page.status, &page.html) {
        print_json(&json!({"ok": false, "url": args.url, "status": page.status, "blocked": reason}));
        return Ok(3);
    }
    let doc = Html::parse_document(&page.html);
    let base = Url::parse(&page.final_url).ok();
    let title = page_title(&doc);
    let targets: Vec<ElementRef<'_>> = match &args.selector {
        Some(selector) => {
            let sel = css(selector)?;
            let found: Vec<_> = doc.select(&sel).collect();
            if found.is_empty() {
                print_json(&json!({"ok": false, "url": args.url, "status": page.status, "error": format!("选择器未匹配到内容: {selector}")}));
                return Ok(4);
            }
            found
        }
        None => vec![doc.root_element()],
    };
    let content = match args.format {
        Format::Markdown => render(&targets, base.as_ref(), false),
        Format::Text => render(&targets, base.as_ref(), true),
        Format::Html if args.selector.is_none() => page.html.clone(),
        Format::Html => targets.iter().map(|el| el.html()).collect::<Vec<_>>().join("\n"),
        Format::Json => serde_json::to_string_pretty(&json!({
            "ok": true,
            "url": args.url,
            "final_url": page.final_url,
            "status": page.status,
            "title": title,
            "engine": engine_name(args.common.engine),
            "content": render(&targets, base.as_ref(), false),
        }))
        .unwrap_or_default(),
    };

    if let Some(output) = &args.output {
        ensure_parent(output)?;
        fs::write(output, format!("{}\n", content.trim_end())).map_err(|e| format!("写入 {} 失败: {e}", output.display()))?;
        print_json(&json!({
            "ok": true,
            "url": args.url,
            "status": page.status,
            "title": title,
            "chars": content.chars().count(),
            "output": absolute(output),
            "preview": content.chars().take(600).collect::<String>(),
        }));
        return Ok(0);
    }

    let total = content.chars().count();
    if args.max_chars > 0 && total > args.max_chars {
        let shown: String = content.chars().take(args.max_chars).collect();
        println!("{shown}\n\n...[truncated; total {total} chars. Use --output to save full content]");
    } else {
        println!("{content}");
    }
    Ok(0)
}

fn cmd_extract(args: ExtractArgs) -> R<u8> {
    let fields = args.field.iter().map(|f| parse_field(f)).collect::<R<Vec<_>>>()?;
    let fetcher = Fetcher::new(&args.common)?;
    let page = fetcher.fetch(&args.url)?;
    if let Some(reason) = detect_block(page.status, &page.html) {
        print_json(&json!({"ok": false, "url": args.url, "status": page.status, "blocked": reason}));
        return Ok(3);
    }
    let doc = Html::parse_document(&page.html);
    let base = Url::parse(&page.final_url).ok();
    let rows = extract_rows(&doc, base.as_ref(), args.item.as_deref(), &fields)?;
    match &args.output {
        Some(output) => {
            write_rows(&rows, output)?;
            print_json(&json!({
                "ok": true, "url": args.url, "status": page.status, "count": rows.len(),
                "output": absolute(output), "sample": &rows[..rows.len().min(3)],
            }));
        }
        None => print_json(&json!({"ok": true, "url": args.url, "status": page.status, "count": rows.len(), "rows": rows})),
    }
    Ok(0)
}

fn cmd_batch(args: BatchArgs) -> R<u8> {
    let mut urls = args.urls.clone();
    if let Some(file) = &args.urls_file {
        let text = fs::read_to_string(file).map_err(|e| format!("无法读取 {}: {e}", file.display()))?;
        urls.extend(text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).map(String::from));
    }
    if urls.is_empty() {
        return Err("请提供至少一个 URL（位置参数或 --urls-file）".into());
    }
    let fields = args.field.iter().map(|f| parse_field(f)).collect::<R<Vec<_>>>()?;
    let content_selector = args.selector.as_deref().map(css).transpose()?;
    let fetcher = Fetcher::new(&args.common)?;
    let mut rows: Vec<Row> = Vec::new();
    let mut errors: Vec<Value> = Vec::new();

    for (index, url) in urls.iter().enumerate() {
        if index > 0 && args.delay > 0.0 {
            thread::sleep(Duration::from_secs_f64(args.delay));
        }
        let page = match fetcher.fetch(url) {
            Ok(page) => page,
            Err(error) => {
                errors.push(json!({"url": url, "error": error}));
                continue;
            }
        };
        if let Some(reason) = detect_block(page.status, &page.html) {
            errors.push(json!({"url": url, "status": page.status, "error": reason}));
            continue;
        }
        let doc = Html::parse_document(&page.html);
        let base = Url::parse(&page.final_url).ok();
        if fields.is_empty() {
            let targets: Vec<ElementRef<'_>> = match &content_selector {
                Some(sel) => doc.select(sel).collect(),
                None => vec![doc.root_element()],
            };
            let mut row = Row::new();
            row.insert("_source_url".into(), json!(url));
            row.insert("status".into(), json!(page.status));
            row.insert("title".into(), json!(page_title(&doc)));
            row.insert("content".into(), json!(render(&targets, base.as_ref(), false)));
            rows.push(row);
        } else {
            for mut row in extract_rows(&doc, base.as_ref(), args.item.as_deref(), &fields)? {
                row.entry("_source_url").or_insert_with(|| json!(url));
                rows.push(row);
            }
        }
    }

    let mut summary = json!({
        "ok": errors.is_empty(),
        "urls_total": urls.len(),
        "rows_extracted": rows.len(),
        "errors_count": errors.len(),
        "errors": &errors[..errors.len().min(10)],
    });
    if let Some(output) = &args.output {
        write_rows(&rows, output)?;
        summary["output"] = json!(absolute(output));
        summary["sample"] = json!(&rows[..rows.len().min(3)]);
    } else {
        summary["rows"] = json!(rows);
    }
    print_json(&summary);
    Ok(if !rows.is_empty() || errors.is_empty() { 0 } else { 1 })
}

fn main() -> ExitCode {
    let result = match Cli::parse().cmd {
        Cmd::Doctor => cmd_doctor(),
        Cmd::Fetch(args) => cmd_fetch(args),
        Cmd::Extract(args) => cmd_extract(args),
        Cmd::Batch(args) => cmd_batch(args),
    };
    match result {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!("{}", serde_json::to_string_pretty(&json!({"ok": false, "error": error})).unwrap_or_default());
            ExitCode::from(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> Html {
        Html::parse_document(
            r#"<html><head><title>T</title><script>x()</script></head><body>
            <div class="card" data-id="42"><h2>Hello <span>World</span></h2><a href="/item/42">Open</a>
            <span class="t">a</span><span class="t">b</span></div>
            <div class="card" data-id="43"><h2>Second</h2></div></body></html>"#,
        )
    }

    #[test]
    fn extracts_text_absolute_links_lists_and_container_attrs() {
        let fields: Vec<Field> = ["title=h2::text", "link=a@href", "tags=.t::text[]", "id=::attr(data-id)"]
            .iter()
            .map(|s| parse_field(s).unwrap())
            .collect();
        let base = Url::parse("https://example.com/list").unwrap();
        let rows = extract_rows(&doc(), Some(&base), Some(".card"), &fields).unwrap();
        assert_eq!(
            Value::Array(rows.into_iter().map(Value::Object).collect()),
            json!([
                {"title": "Hello World", "link": "https://example.com/item/42", "tags": ["a", "b"], "id": "42"},
                {"title": "Second", "link": "", "tags": [], "id": "43"}
            ])
        );
    }

    #[test]
    fn renders_markdown_without_scripts_and_with_absolute_links() {
        let d = doc();
        let base = Url::parse("https://example.com/list").unwrap();
        let md = render(&[d.root_element()], Some(&base), false);
        assert!(md.contains("## Hello World"));
        assert!(md.contains("[Open](https://example.com/item/42)"));
        assert!(!md.contains("x()") && !md.contains("T\n"));
        assert!(!render(&[d.root_element()], Some(&base), true).contains("]("));
    }

    #[test]
    fn decodes_gbk_from_meta_charset() {
        let (bytes, _, _) = encoding_rs::GBK.encode("<meta charset=\"gbk\"><p>中文</p>");
        assert!(decode_body(&bytes, "text/html").contains("中文"));
    }

    #[test]
    fn detects_blocks_and_rejects_bad_fields() {
        assert!(detect_block(Some(403), "").is_some());
        assert!(detect_block(Some(200), "<div class=\"cf-turnstile\"></div>").is_some());
        assert!(detect_block(Some(200), "<p>ok</p>").is_none());
        assert!(parse_field("noequals").is_err());
        assert!(parse_field("x=div[").is_err());
    }
}
