# 依赖版本安全与兼容性离线审查手册

**触发条件**：仅当本次变更修改了依赖清单文件（`package.json`、`pom.xml`、`build.gradle`、`build.gradle.kts`、`pubspec.yaml`）时加载并检查。只审查**本次新增、升级或降级的依赖项**，对照完整清单中的框架/JDK/SDK 版本核对安全性与兼容性；未改动的历史旧依赖不刷屏（若发现新增依赖与现有核心框架直接冲突，标明两处版本号）。严禁联网查询或执行安装命令。

## 1. 高危历史 CVE 离线基线（Java / npm / Flutter）

| 生态 | 包名 / Artifact | 高危版本范围 | 风险说明与最低安全建议 |
| --- | --- | --- | --- |
| Java | `log4j-core` | `< 2.17.1` | Log4Shell 远程代码执行（CVE-2021-44228/45046），必须升级 `>= 2.17.1` |
| Java | `fastjson` | `< 1.2.83` | 多个 AutoType 反序列化 RCE，必须升级 `>= 1.2.83` 或迁移 `fastjson2` / Jackson |
| Java | `jackson-databind` | `< 2.13.4.2` | 反序列化与嵌套深度 DoS，建议升级 `>= 2.15.x` |
| Java | `snakeyaml` | `< 2.0` | 默认构造器反序列化 RCE（CVE-2022-1471），升级 `>= 2.0` 或强制 `SafeConstructor` |
| Java | `commons-text` | `1.5–1.9` | Text4Shell 字符串插值执行（CVE-2022-42889），必须升级 `>= 1.10.0` |
| Java | `commons-collections` | `<= 3.2.1` | 经典反序列化利用链，升级 `>= 3.2.2` 或迁移 `commons-collections4` |
| Java | `shiro-core` | `< 1.13.0` | 路径解析鉴权绕过，升级 `>= 1.13.0` / 2.x |
| Java | `xstream` | `< 1.4.20` | 反序列化 RCE/DoS，必须升级 `>= 1.4.20` 且设置类型白名单 |
| Java | `spring-webmvc` / `spring-core` | `5.3.0–5.3.17` / `5.2.0–5.2.19` | Spring4Shell（CVE-2022-22965），核对 JDK 9+ 部署环境并升级 |
| Java | `hutool-all` / `hutool-core` | `< 5.8.22` | JSON/XML/Zip 工具历史漏洞，建议升级 `>= 5.8.22` |
| npm | `lodash` | `< 4.17.21` | 原型污染与命令注入，必须升级 `>= 4.17.21` |
| npm | `axios` | `< 1.6.0`（含 `0.x`） | SSRF / CSRF / ReDoS 漏洞，建议升级 `>= 1.6.x` |
| npm | `jsonwebtoken` | `< 9.0.0` | 密钥/算法验证绕过，建议升级 `>= 9.0.0` |
| npm | `qs` | `< 6.10.3` | 原型污染（CVE-2022-24999），必须升级 `>= 6.10.3` |
| npm | `minimist` | `< 1.2.6` | 原型污染，必须升级 `>= 1.2.6` |
| npm | `dompurify` | `< 3.0.6` | mXSS 消毒绕过，建议升级 `>= 3.0.6` |
| npm | `serialize-javascript` | `< 6.0.2` | XSS 注入风险，建议升级 `>= 6.0.2` |
| Dart | `dio` | `< 5.0.0` | 旧主版本已停维且与新版 Dart 3/拦截器行为不兼容，建议升级 `>= 5.x` |
| Dart | `webview_flutter` | `< 4.0.0` | 旧控制器模型缺少平台安全更新，核对 Flutter SDK 兼容范围 |

## 2. 框架与运行时兼容性必查项

| 检查项 | 冲突判定标准 | 报告方式 |
| --- | --- | --- |
| **Vue 2 vs Vue 3 生态错配** | Vue 2 项目引入 `vue-router@4+`、`vuex@4+`、`element-plus`、`@vue/compiler-sfc@3`；或 Vue 3 项目引入 `vue-router@3`、`vuex@3`、`element-ui`、`vue-template-compiler` | `[依赖]` P1 缺陷，给出冲突双方版本与正确主版本 |
| **Spring Boot 3 vs JDK / javax** | 引入 Spring Boot `3.x` 但 `pom.xml`/`build.gradle` 仍声明 Java `< 17`，或新增 `javax.servlet`/`javax.persistence` 依赖与 `jakarta.*` 混用 | `[依赖]` P1 缺陷，指出 JDK/包名不兼容 |
| **Java 依赖传递版本冲突** | 同一模块显式引入同一库的两个不同主版本，或新增依赖要求高于目标 `--release` 的字节码版本 | `[依赖]` P2 缺陷或待确认 |
| **Flutter SDK / 空安全约束** | `pubspec.yaml` 中依赖版本写 `any` 或省略上限；或引入明显早于 Dart 2.12 空安全的旧包版本 | `[依赖]` P2 缺陷或工程质量意见 |
| **重型重复依赖** | 项目已有 `dayjs`/`axios`/`jackson`，又新增功能重叠的 `moment`/`request`/`fastjson` | `[依赖]` 工程质量意见（引用 `conventions.md`） |
