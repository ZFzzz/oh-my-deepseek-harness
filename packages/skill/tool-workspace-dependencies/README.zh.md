---
description: "load_workspace_dependencies 工具：返回 Python、Node.js 与 pnpm payload 的绝对路径；payload 不带 Python 时探测已安装的解释器。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-workspace-dependencies

[English](README.md) | 中文

## 概述

自带脚本运行时的部署（Desktop 的 primary runtime，或容器镜像层）挂载本工具，让 agent 询问工作区 Python、Node.js 与 pnpm 在哪里。工具返回绝对路径与记录的发行版版本，不改 `PATH`，不改包管理器设置，也绝不安装任何东西。payload 或在首次调用时复制到 Harness home 下（Desktop），或原地使用（只读载体）。payload 可以不带 Python——Desktop 各载体即如此——此时工具探测合适的已安装解释器，返回其路径或结构化的 `needs-install` 安装引导。

## 目录

- [使用本包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

与工具注册表一起挂载，给出 payload 目录。配置校验在激活前要求非空 `source` 并拒绝空 `root` 或 `systemPython`；所有配置路径都必须为绝对路径。内置 Office skills（`@deepseek-ai/dsh-skill-office`）按名字引用本工具取默认解释器。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-tool-workspace-dependencies'
  config:
    source: /path/to/primary-runtime
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `source` | 必填 | 含 `runtime.json` 与 `dependencies/` 的 payload 绝对目录。 |
| `root` | 未设置 | Harness home 下的绝对安装目录。设置时首次调用把 payload 复制过去，`runtime.json` 不变则复用；未设置时校验后原地使用，不复制。 |
| `systemPython` | 未设置 | 已安装 Python 解释器的绝对路径，payload 不带 Python 时最先尝试；payload 自带解释器时忽略。 |

### payload 布局

`runtime.json` 记录 `desktopVersion`、`platform`（`win32`、`darwin` 或 `linux`）、`arch`、可选的 `payloadDigest`、可选的顶层 `python`、`node`、`pnpm` 版本，以及 `pythonPackages` 分发包版本表，payload 不带 Python 时为空表。声明 pnpm 时必须同时声明 Node.js；不带 `python` 的清单必须缺省该表或留空。numpy、pandas 等 Python 库只出现在 `pythonPackages` 中。条目位于 `dependencies/`：`python/bin/python3`（Windows 为 `python/python.exe`）及其下的 `site-packages`；声明了才有的 `node/bin/node`、`node/node_modules` 与 `pnpm/bin/pnpm.mjs`。平台或架构与当前进程不符的清单被拒绝。

在 macOS 和 Linux 上，构建器将 `python` 和 `python3` 保留为指向同目录版本化解释器（例如 `python3.12`）的相对链接。安装时保留这两个别名，其他链接展开为实际文件。别名校验要求目标名称与同目录解释器文件名完全一致，且目标为普通文件；Python wheel 等无法保留链接的载体使用普通命令文件，同样受支持。Windows 保留普通的 `python.exe` 文件。

打包的 `sdk` profile 默认使用随包 Python 和 Office skills；`DSH_PRIMARY_RUNTIME` 覆盖资源位置，空值表示禁用。没有载体默认路径的源码启动仍需显式启用。独立选择 skills 的方式见[运行时配置](../../../python/sdk-runtime/README.zh.md)。缺少 skill 资源会产生启动警告；无效或不完整的外部运行时 payload 在首次工具调用时失败。profile 配置变更需要重启 SDK 进程。

### 构建载体 payload

在已安装依赖的仓库 checkout 中运行 `CI=true pnpm run prepare:primary-runtime --target linux-x64 --output /tmp/dsh-office`，会生成 `primary-runtime/` 和 `office-skills/`。[共享下载锁](../../../scripts/primary-runtime/lock.json)还覆盖 `linux-arm64`、`mac-arm64`、`mac-x64` 和 `win-x64`。`--python-only` 省略 Node.js 和 pnpm；`--skip-python` 为自行解析已安装解释器的载体省略 Python 及其库，与 `--python-only` 互斥。Desktop 对所有 Desktop 目标传入 `--skip-python`；其他载体未传该标志时保留随包 Python。`--cache` 选择经过哈希校验的归档缓存。入口仅对本机目标执行解释器与 Office 读写检查。跨目标构建必须在部署前到目标主机执行这些检查。

容器可将这两个目录复制到不可变镜像层，并将 `DSH_PRIMARY_RUNTIME` 设为 `primary-runtime/` 的绝对路径。SDK 原位查询该 payload。Desktop 使用同一构建器，并保留 Harness-home 安装与签名检查。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节——点击展开</summary>

`readPrimaryRuntime` 与构建冒烟检查共用 `parsePrimaryRuntime`。它校验扁平清单，拒绝归一化后重名的分发包。旧 `components` 元数据在内存中归一化，并保留旧格式的一致性校验；旧分发包版本表缺失时转换为空表。混用顶层与旧组件版本字段会被拒绝。读取不改写元数据，归一化后等价的清单可复用已安装产物。`workspaceDependencyPaths` 推导各平台的条目路径。`installPrimaryRuntime` 复制到暂存目录、要求声明的解释器和脚本为文件、库路径为目录、再换入正式位置，失败时保留旧树；`resolvePrimaryRuntime` 做同样的校验但不复制。工具在插件生命周期内记住首次成功的结果。不带 Python 却声明了分发包的清单会被拒绝。没有随包 Python 时，工具按固定顺序探测已安装解释器——配置的 `systemPython`、`PYTHON` 环境变量、Windows `py -3` 启动器、`PATH`、常见安装目录——并要求 Python 3.12 或 3.13、64 位，且 numpy、pandas、python-docx、python-pptx、openpyxl、Pillow、lxml、XlsxWriter 均可导入。合适的解释器在插件生命周期内复用；不满足要求时每次调用重新探测。

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 清单校验、路径推导、原地与安装两种准备方式、工具注册。 |
| [`src/system-python.ts`](src/system-python.ts) | 已安装解释器候选、能力探测与安装引导。 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Office skills](../skill-office/README.zh.md)——调用本工具取解释器的工作流。
- [工具注册表](../../core/tools/README.zh.md)——注册与 schema。

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

模型看到生成的 [`load_workspace_dependencies` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-workspace-dependencies)。

#### Token 影响

工具可见的每个请求固定一份 schema 开销；描述里列出了随包的 Office 库，模型不必先加载 skill 就能选择解释器。

#### KV 缓存影响

工具定义与可见性不变时前缀稳定。

### 工具结果

#### 模型看到什么

一个 JSON 对象，三种形态之一：随包路径（`python`、`pythonPackages`、来自 `runtime.json` 的 `pythonDistributions`）；已安装解释器，字段相同并另带 `pythonSource: "system"` 与 `pythonVersion`；或 `status: "needs-install"`，给出解释器要求、每个探测候选及其失败原因、下载与配置步骤。`node`、`nodePackages` 与 `pnpm` 在 payload 声明时出现。解析结果不变时重复调用返回同一对象。

#### Token 影响

每次调用几百个字符，以路径为主。

#### KV 缓存影响

作为工具结果追加进轮次历史；不增加提示词分区。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- Linux 目标需要 glibc；尚未锁定 musl payload。
- Windows 上原地使用的 payload 须在载体里已可执行；原地模式不修复权限。
- 托管 Python 下载暂缓：没有合适的已安装解释器时工具返回引导，由用户自行安装 Python 与所需库。
- 探测尊重用户 site-packages 与虚拟环境；不写字节码，不修改任何安装。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

</details>
