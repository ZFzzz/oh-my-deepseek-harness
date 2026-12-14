---
description: "Opt-in peer chat, attachments, and self-hosted signaling for Nous Quest."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-peer-chat

English | [中文](README.zh.md)

## Summary

Peer chat adds a sidebar page for pairing devices, exchanging messages and attachments, and asking the other person’s model a question with their approval. WebRTC carries the conversation between paired devices. A separate service exchanges signaling frames.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable **Peer chat** in **Skills & plugins**. Restart the app if the plugin manager requests it, then open the sidebar page. Enter a display name and the same signaling endpoint on both clients. Share the invitation and verify the pairing code over a separate channel before approving on each device. When a peer disconnects, unsent text stays in the local draft.

Choose a file or image up to 16 MiB. The recipient confirms before transfer, and the client verifies SHA-256 on completion. Supported images preview inline. To ask the other person’s model, send a text question. The recipient reviews it, chooses a model and approves or declines. Approval sends the question to the selected provider and shares the reply in the chat.

Deploy the signaling listener on a separate dsh profile. The profile must resolve this bundle package. Add this row to the profile patch. The example uses HTTP WebSocket on loopback for two local test clients.

```yaml
- insert:
    - name: '@deepseek-ai/dsh-nq-peer-chat/signal'
      config:
        port: 8783
        allowedOrigins: ['dsh-app://app', 'http://localhost:3000']
```

The endpoint is `ws://127.0.0.1:8783/peer-chat`. For other devices, configure a concrete interface address for `host` and PEM certificate and private key paths for `certFile` and `keyFile`. Enter the corresponding `wss:` URL on both clients. Serve only the exact client origins under `allowedOrigins`.

<a id="understand-the-implementation"></a>
## Understand the implementation

Set `managed: true`, `signalingUrl` and `iceServers` on the chat plugin row to lock the client to an administrator selected WSS endpoint and authenticated TURN servers. Each ICE entry has `urls`, `username` and `credential`. The client uses relay-only WebRTC in this mode. Install those settings in an administrator controlled profile and enforce the same destinations and interfaces with host and network firewalls.

Configure signaling source CIDRs via `allowedNetworks` and enrolled device fingerprints via `allowedPeerIds`. Find the fingerprint on each device in connection settings. The listener checks the direct socket source address. Apply the same restrictions to the host and network firewalls, TURN and DNS, and restrict egress for all participating processes.

Device keys, text history and received attachments are stored in the client origin's IndexedDB. The local private key is nonextractable through Web Crypto. Both peers inspect matching pairing codes before authorizing messages. A delivery confirmation follows a successful write on the recipient.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

The signaling service sees connection metadata and has no offline mailbox. An interrupted attachment needs a new transfer. Model request and reply cards are kept for the current client session. Managed deployments keep model questions unavailable pending internal-only provider enforcement. Group chats, model discussions and external agent connectors are planned.

<a id="dev-note"></a>
### Dev Note

The UI and server are packaged together. A standalone signaling installation loads only the `/signal` export.
