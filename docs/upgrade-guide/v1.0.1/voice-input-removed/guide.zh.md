---
kind: upgrade-guide
description: 桌面与 Web 安装包不再随附语音输入 Bundle 及 sherpa-onnx 原生运行时。
---

# 语音输入移除

[English](guide.md) | 中文

## 变更

`nq-web` 组合包此前插入四个语音条目（`speech-to-text`、`speech-to-text-sensevoice`、`api-speech-to-text`、`ui-voice-input`），`@deepseek-ai/dsh` 元包依赖 `voice-input-bundle`。下一版本移除这四个条目及该 Bundle 依赖，并把 `voice-input-bundle` 从可选 Bundle 列表移入退役列表，boot 会自动从既有 profile 中剔除它。Web 与桌面界面 Send 旁的麦克风按钮随之消失。由于不再有其他依赖，`sherpa-onnx-node` 及其平台原生运行时（Windows 约 22 MB，macOS 相应减少）离开全部三个桌面目标的随包运行时。源码包保留在仓库中供自定义 profile 使用。可选 `liveshare` Bundle 保留其 `api-speech-to-text` 依赖，但在随包安装中失去本地转写提供者。缓存在 `~/.dsh/speech-to-text/sensevoice` 的模型文件原样保留在磁盘上。

## 迁移

1. 从 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 及任何 `--patch` overlay 中删除以行 id `speech-to-text`、`speech-to-text-sensevoice`、`api-speech-to-text` 或 `ui-voice-input` 为目标的覆盖；组合流程会对行已不存在的覆盖发出警告。
2. 用每个受影响的 profile 启动一次 `dsh` 或桌面应用，让 boot 退役残留的 `voice-input-bundle` 条目。确认麦克风按钮消失，且启动日志没有提及四个语音条目的 patch 警告。
3. 如计划从自定义 profile 重新挂载该 Bundle，请保留缓存的模型目录；用户数据中没有其他内容被移除。
