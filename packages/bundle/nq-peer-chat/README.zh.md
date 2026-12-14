---
description: "念起的可选互联聊天插件，支持附件与自建信令服务。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-peer-chat

[English](README.md) | 中文

## 概述

互联聊天提供侧栏页面，用于配对设备、互发文字和附件，以及在对方批准后向对方的模型提问。WebRTC 在已配对设备间传输聊天内容。独立信令服务负责交换连接参数。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在「技能与插件」启用「互联聊天」。插件管理提示重启时，重启后从侧栏打开页面。双方填写各自显示名及同一信令地址。分享邀请，通过另一种沟通方式核对配对码后，在各自设备确认。对方断开连接时，未发出的文字保留为本机草稿。

选择最大 16 MiB 的文件或图片。对方确认后开始传输，完成后校验 SHA-256。受支持的图片可直接预览。向对方的模型提问时，先发送文本问题。对方查看问题、选择模型并批准或拒绝。批准后，问题交给所选模型服务，回复共享到聊天页面。

在独立 dsh 档案部署信令监听器。档案须能解析本组合包。将以下条目加进档案 patch。示例使用回环地址上的 HTTP WebSocket 供两个本机测试客户端连接。

```yaml
- insert:
    - name: '@deepseek-ai/dsh-nq-peer-chat/signal'
      config:
        port: 8783
        allowedOrigins: ['dsh-app://app', 'http://localhost:3000']
```

连接地址是 `ws://127.0.0.1:8783/peer-chat`。供其他设备访问时，将 `host` 设置为具体接口地址，并通过 `certFile` 和 `keyFile` 指定 PEM 证书和私钥。两台客户端填写对应的 `wss:` 地址。`allowedOrigins` 只列出客户端准确的来源地址。

<a id="understand-the-implementation"></a>
## 理解实现

在聊天插件条目配置 `managed: true`、`signalingUrl` 和 `iceServers`，将客户端锁定到管理员选择的 WSS 地址和需要认证的 TURN 服务。ICE 条目包含 `urls`、`username` 和 `credential`。该模式的 WebRTC 仅走中继。使用管理员控制的档案，通过主机与网络防火墙执行相同的目标与网卡规则。

信令服务通过 `allowedNetworks` 放行指定 IPv4 或 IPv6 CIDR，通过 `allowedPeerIds` 放行获准的设备指纹。设备指纹显示在连接设置里。信令监听器检查实际连接的来源地址。主机和网络防火墙、TURN 与 DNS 也需执行同等限制，并约束所有参与进程的网络出口。

设备密钥、文字记录和接收的附件保存在客户端来源的 IndexedDB 中。私钥在 Web Crypto 中不可导出。双方核对配对码并各自确认后可发消息。接收端成功写入后才确认送达。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

信令服务可见连接元数据，未提供离线信箱。附件中断后需要重新发起传输。模型问答卡片保留在当前客户端会话中。受管理部署须实现模型服务仅走内网的约束后再开放问答。群聊、模型互聊和外部智能体连接器仍在规划中。

<a id="dev-note"></a>
### 开发备注

界面和信令服务随同一个包交付。独立信令档案只加载 `/signal` 入口。
