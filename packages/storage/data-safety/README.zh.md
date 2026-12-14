---
description: "主机数据安全能力：面向配置 ~/.dsh 分层备份、确认后恢复、分层清除、隐私模式与凭据存储现状报告的用户和维护者。"
kind: "package-reference"
---

# @deepseek-ai/dsh-data-safety

[English](README.md) | 中文

## 概述

这个包保护 harness 主目录（默认 `~/.dsh`）下的数据。它把选定层打包为带 SHA-256 清单的可校验 `tar.gz`；上传的备份先经检查并持一次性确认令牌才能恢复；会话、记忆、缓存逐层独立确认后清除；隐私开关持久化并以失败即关闭的方式拦截遥测；同时报告当前凭据的存储方式。所有浏览器入口都是 owner-only：`nqDataSafety` Remote 加两条精确 Fetch 路由。本包不贡献提示词、工具或 schema。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用这个包

在 `storageDomain` 之后挂载插件。客户端面板 `@deepseek-ai/dsh-ui-data-safety` 消费该 Remote；headless 部署可直接调用 `ctx.nqDataSafety`。

### 最小配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `home` | `$DSH_HOME` 或 `~/.dsh` | 受保护的 harness 主目录 |
| `defaultOwner` | `local` | 记忆清除所删除的记忆分区 |
| `tokenTtlMs` | `300000` | 单个恢复/清除确认令牌的有效期 |
| `maxUploadBytes` | `268435456` | 接受的最大恢复上传字节数 |

### 备份层

分层与[用户指南](../../../docs/user/guide/nous-quest.zh.md)的备份策略一致：`sessions`（`sessions/`）、`memory`（`storages/nq_memory/`）、`ledger`（`storages/schedule.json`、`storages/cost-meter/`）、`profiles`（`profiles/`）、`skills`（`skills/`、`skill-store/`）。清除层为 `sessions`、`memory`（经由 nq-memory 能力）与 `cache`（仅可再生的 `logs/`）。工作区交付物永远不会被触碰。

### 安全模型

恢复与清除都是两步：`prepareRestore`/`prepareClear` 在守卫通过后签发一次性令牌，`executeRestore`/`executeClear` 必须携带该令牌。存在活跃会话时拒绝恢复；触碰主目录前先校验清单、每个成员路径、大小与 SHA-256；随后把每个受影响的层根移开为 `<根>.pre-restore-<时间戳>-<随机>`，失败时反序回滚已完成的移动。清除成功不可逆，面板必须在确认前警告。备份在存在活跃会话时给出警告，并先尽力 flush 会话。

### API 类型

`ctx.nqDataSafety` 以请求/结果对交互：`backup(BackupRequest)` 返回 `BackupResult`；`stageUpload` 返回 `InspectUploadResult`；`prepareRestore(PrepareRestoreRequest)` 与 `executeRestore(ExecuteRestoreRequest)` 分别返回 `PrepareRestoreResult` 与 `ExecuteRestoreResult`；`prepareClear(PrepareClearRequest)` 与 `executeClear(ExecuteClearRequest)` 分别返回 `PrepareClearResult` 与 `ExecuteClearResult`；`setPrivacy(SetPrivacyRequest)` 返回 `SetPrivacyResult`；`status()` 返回 `DataSafetyStatus` 快照（层大小、隐私状态、凭据报告、暂存计数）。每个结果都是成功与类型化拒绝的可辨识联合，面板无需解析错误字符串即可渲染失败。

<a id="understand-the-implementation"></a>
## 理解实现

归档使用零依赖的 USTAR 读写器，拒绝符号链接、PAX/GNU 扩展、绝对路径与穿越段。清单（`manifest.json`，格式 `nq-data-safety-backup`，版本 1）在上传边界用 zod 校验。暂存目录为 `<home>/data-safety-staging/`；归档 id 仅进程内有效，由 `GET/HEAD /api/data-safety.download?archiveId=…` 提供下载，`POST /api/data-safety.upload` 只暂存并检查一个归档而不应用。隐私开关是唯一持久状态（存储域 `nq_data_safety`）；开启期间 `session-telemetry/record` waterfall 监听器抛错，以失败即关闭的方式恰好拦截该条记录。

<a id="model-experience"></a>
## 模型体验

无。本包不注册工具、提示上下文或 schema；模型无法调用备份、恢复、清除或隐私开关。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 隐私模式只拦截遥测；nq-memory 尚无运行时写入抑制开关，隐私模式开启期间记忆仍会写入（`memoryWriteSuppression: "unsupported"`）。
- 凭据仍是 `<home>/.credentials.yaml` 的明文 YAML（权限 `0600`）；状态报告列出静态加密与系统钥匙串两项缺口，本包不实现加密。
- 清除 `sessions` 要求主机停止或空闲；会话存储报告活跃会话时守卫会拒绝。
- 暂存的归档与上传不会跨重启自动清理；令牌绝不跨重启存活。

<a id="dev-note"></a>
### 开发备注

测试在临时主目录上启动真实的 storage JSON 与 storage-domain，覆盖 tar 往返与拒绝、备份选层、恢复回滚、伪造/过期/复用/错类令牌、活跃会话守卫、分层清除拒绝路径、遥测拦截与 Remote 面。
