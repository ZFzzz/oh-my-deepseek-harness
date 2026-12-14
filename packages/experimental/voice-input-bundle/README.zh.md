---
description: "从插件管理页启用实验性语音输入。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-voice-input-bundle

[English](README.md) | 中文

## 概述

此可选 Bundle 组合语音服务定义、本地 SenseVoice Provider、带认证的 Remote 与浏览器麦克风控件。桌面安装包不再随附此 Bundle；源码保留在仓库中供自定义 profile 使用。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

桌面安装包不再随附此 Bundle 及其原生运行时；[移除指南](../../../docs/upgrade-guide/v1.0.1/voice-input-removed/guide.zh.md)记录了该变更。如需使用，请从源码运行，并在自定义 profile 中挂载本包 `cordis.patch.yml` 的四个语音条目，同时提供 `sherpa-onnx-node` 及对应平台的原生运行时。挂载后，Send 旁的麦克风按钮在首次使用时打开模型准备流程：「下载并准备」获取固定修订版本的模型文件，校验 SHA-256，并缓存到 `~/.dsh/speech-to-text/sensevoice`。点击麦克风录音，再点停止即可插入转写文字。停用这些条目会取消当前任务；缓存资源保留在磁盘上。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>维护者信息 — 点击展开</summary>

静态 `cordis.patch.yml` 添加四个语音条目，选择 `sensevoice-local` 作为默认识别器，并通过 `dshHomePath` 提供 Provider 缓存目录。此 Bundle 已从随包发行中退役；仅自定义 profile 组合其条目。浏览器贡献拥有其生成 Remote 的挂载；稳定 API Remotes 不导入实验性代码。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

[语音输入子系统](../../../docs/subsystems/voice-input.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

无，因为录音与准备不进入模型请求；之后的文字由普通用户提交拥有。

#### KV 缓存影响

没有直接影响；普通提交拥有消息内容。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 此 Bundle 提供一个本地识别器。额外 Provider 使用不同 id 注册到同一服务；云端识别需要显式增加 Provider 与凭据配置。Bundle 不增加模型工具或修改智能体循环。
- 桌面安装包不再包含 `sherpa-onnx-node` 及其平台原生运行时。自定义 profile 挂载此 Bundle 时需自行安装原生运行时；「下载并准备」所下载的模型不受影响。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者信息 — 点击展开</summary>

无。

</details>
