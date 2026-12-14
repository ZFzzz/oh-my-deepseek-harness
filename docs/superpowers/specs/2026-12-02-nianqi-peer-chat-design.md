# Nianqi peer chat design

English | [中文](2026-12-02-nianqi-peer-chat-design.zh.md)

Design draft · Desktop · 2026-12-02

The current development slice supports individual files up to 16 MiB, accepted individually by the recipient, with interrupted transfers restarted. Model questions are text-only and require recipient approval for every request. Group chat, model discussion, and external connectors are yet to be delivered. The remaining sections describe design targets.

## 1. Product goals

Users establish private chats or small groups through invitations in Nianqi and exchange text, original images, and files. People can ask models or agents authorized in a conversation questions, or have two or more agents speak in turn on a topic. Nianqi models and external agents share a chat integration interface, and each owner manages their own calls, costs, and credentials.

Desktop delivery targets macOS Apple Silicon, macOS Intel, and Windows x64. Connectivity, person-to-person chat, and file transfer come first, with small groups and external agent integration delivered in stages under the same design. Private-chat drafts remain local when the other party is offline. Groups send to currently reachable members and show delivery outcomes. Relays forward live traffic. Offline message storage, multi-device synchronization, and audio and video are later work.

## 2. Entry points and actions

After installing and enabling Peer Chat, an entry of that name appears in Nianqi's left navigation. The plugin includes complete chat and settings pages and uses the existing desktop window, theme, and notification settings. The layout has contacts and groups on the left, the conversation timeline and composer in the center, and details on the right when opened. Details show members, agent permissions, and file transfers. With no contacts, the main area offers Add contact and Create group.

| Location | Actions |
| --- | --- |
| Peer Chat sidebar | Add contacts, create groups, copy invitation links, search local contacts and groups, and show unread and connection status |
| Chat window | Send typed text, reply with a quote, paste images, drag in files, browse local history, and inspect sending or transfer status |
| Chat settings | Edit contact notes, inspect device fingerprints, manage file reception, select and authorize own models, and unpair |
| Ask model and Assign task in the composer | Use @ to select a model or agent authorized in this conversation and confirm inputs and deliverables before sending. Assign task only shows task capabilities the other party has opened |
| Model discussion in the chat window | Set the topic, select quoted content and reply count, and start after both parties confirm. Show the current speaker, remaining replies, and a stop action |
| Peer Chat → Agents | Select configured Nianqi models, add external connectors, test connectivity, and manage question and task permissions per conversation |
| Peer Chat → Connection settings | Inspect local device identity, deployment mode, signaling, and relay configuration. Enterprise deployments show administrator configuration and connection diagnostics |

Person-to-person messages are the default. Model replies appear on the same timeline labeled with the owner's name and model name. An online text message appears locally immediately and is marked delivered when the recipient writes it to local history and acknowledges it. When a conversation is closed, incoming messages update its unread count and follow local notification settings. The composer remains available during model generation and file transfers.

### A complete use case

1. Lin sends Chen an invitation. Chen accepts in Nianqi, they compare the pairing code, and each appears in the other's contacts.
2. Lin pastes an original image and drags in a PDF. Chen previews the image in the conversation and accepts the PDF.
3. Chen quotes the image and chooses Ask Lin's model. Lin approves one call, Nianqi calls Lin's selected vision model, and the answer appears in both chats.
4. Lin starts a two-model discussion, selects a question about the image and the previous reply as context, and sets four model replies. Chen agrees, and the two Nianqi devices call their own models in turn. Both people can keep chatting or stop the discussion.

## 3. Device pairing and connectivity

### Connection options

| Option | Applicability |
| --- | --- |
| Prefer direct WebRTC with automatic fallback to self-hostable TURN (selected) | Balances cross-network success and usability. Signaling and TURN can share a deployment or be configured independently. Both parties need a reachable shared signaling service |
| Direct only | Requires less infrastructure, but success across carriers, enterprise networks, and complex NAT depends on network conditions |
| User-established network | Suitable for early two-device debugging. The product needs less network setup before contacts can communicate |

Each desktop profile generates long-lived device keys and stores the private key in system-protected local key storage. The public-key fingerprint identifies the device. A signed invitation contains a short-lived random identifier, the inviter's public key, and signaling address, and permits one pairing. The recipient returns their public key. Both sides display the same verification code derived from the identities and pairing information, and each confirms before saving the contact. Key changes require pairing again. Unpairing revokes that device's conversation and model permissions.

The signaling service uses WSS for short-lived presence leases and connection-parameter exchange, while STUN helps establish direct connections. Presence is available only to paired devices and devices accepting an invitation. A signed handshake binds each WebRTC DTLS fingerprint to both device identities and the connection generation before opening the chat channel. TURN forwards encrypted data when direct connection fails. Deployment requires no Nianqi account. Signaling and relay services see routing metadata needed for connection, connection times, and traffic size, while chat, attachments, and model replies remain encrypted. The relay has no offline mailbox.

### Presence and failure states

| State | User-visible result |
| --- | --- |
| Connected | Messages and attachments can be sent. The interface shows whether the path is direct or relayed. A brief signaling failure leaves an existing data channel usable |
| Connecting or reconnecting | Input is retained and recovery is attempted automatically. New sends are available after this state ends |
| Peer offline | Signaling is available and the peer's presence lease has expired. Show Peer offline and retain edited content as a local draft |
| Temporarily unable to connect | Signaling is unreachable, or the peer has a lease but neither direct nor relay connectivity is established. Show the reason and retry action |
| Pair again | The peer's device identity changed, pairing was revoked, or verification failed. Existing local history remains viewable |

If the connection drops after sending without an acknowledgment, show Delivery unconfirmed. On reconnection, first check whether the recipient saved the message. The sender manually resends missing messages using their original IDs to avoid duplicates. When minimized to the tray, remain online according to Nianqi background settings. A lease timeout updates presence after exit or sleep.

## 4. Images and files

| Item | First-release rule |
| --- | --- |
| Images | Support paste, drag and file selection. Display locally generated JPEG, PNG, and WebP thumbnails in chat, open originals, and allow saving. Preserve original bytes |
| General files | Show filename, size, and sender. The recipient accepts and saves to a chosen path. Non-image files are downloads |
| Default size | Original images up to 20 MiB, other files up to 100 MiB each, and at most 10 per selection. Both sides negotiate the smaller receive limit |
| Receive settings | Supported images from paired contacts can be accepted automatically by default. General files require manual acceptance. Users can disable image auto-acceptance. Local storage quotas limit previews and downloads |
| Progress and recovery | Support accept, decline, cancel, and progress. Keep locally verified portions after disconnect and resume when both reconnect and the source matches. Clean up expired temporary chunks. The sender must provide a deleted source again |

A transfer sends metadata and then binary chunks. After acceptance, the receiver stores chunks by transfer ID and uses acknowledged offsets and backpressure for flow control. It checks declared size and SHA-256 after assembly and registers the file as openable only on success. Text and control messages such as stopping a discussion use a separate data channel. Bound send buffers and file concurrency so large transfers do not occupy the connection. The receiver assigns the local path, and the remote filename is display text or a save suggestion. Image previews validate format and limit decoded pixels. Recipients explicitly save or open high-risk formats, and archives are ordinary files.

## 5. Asking the other party's model

### Open a model

Select a configured provider and model under Settings → Models and set the name shown to the peer. A contact sees only explicitly opened models and their supported input types. Requests, costs, and usage belong to the model owner's Nianqi installation and model-service account. The owner's installation reads the API key and service address, and uses credentials only to authenticate from the local device to the model service. Opening a model discloses its name and input capabilities.

| Permission | Behavior |
| --- | --- |
| Off | The contact cannot request the model |
| Confirm each time (default when opened) | The owner reviews the request, quoted messages, and attachments and allows or declines that call. Both sides see a timeout |
| Allow in this conversation | The owner enables this for a particular contact. Ordinary questions can start automatically subject to concurrency, input and output usage, and time limits. Model discussions require separate confirmation under section 6 |

### Calls and input scope

The requester selects their own or the peer's model in the composer and confirms the question, quotes, and attachments. Default input consists of the question and manually quoted shared chat content. Upon receiving a request, the model owner's Nianqi checks identity, permission, availability, and local limits, then uses the existing model service for an isolated inference call. Chat shows the author, model name, processing state, and reply visible to both parties. Success, failure, decline, timeout, and stop have distinct states. Defaults are 60 seconds and 2,048 output tokens per request, with one Peer Chat model call per device at a time. Allow in this conversation defaults to 20 automatic ordinary questions per contact per day, adjustable by the owner. Discussion usage follows its separately approved reply count. Excess requests show a reason.

| Input | Handling |
| --- | --- |
| Text | The question and explicitly quoted shared messages are input, with quoted authors shown |
| Images | An explicitly selected image may be included if the owner's device has an integrity-verified copy and the selected model supports vision. Confirmation shows which images go to a local or cloud model |
| Documents | Initially, select downloaded PDF, DOCX, or plain text. Extract bounded text on the requester's device and show the selection and truncation before submission. Users may quote text manually when scanned PDF extraction fails. Other files remain transferable |

File transfer and sending material to a model are separately visible actions. A cloud-model request sends the confirmed selection to its provider. The model treats remote messages and attachments as ordinary input and returns only a visible reply or controlled status. The call loads no local Agent tools, MCP, memory, project files, or existing private sessions. Remote input and model replies cannot change local permissions or initiate calls. Model changes, revoked authorization, or blocked contacts immediately stop admitting invalidated requests and interrupt related running calls. Requests already submitted to a provider may have incurred charges.

### Assign tasks to the other party's agent

Authorized calls work in private and group chats. After selecting the other party's model or agent, a user can ask, summarize, translate, or analyze selected material. An agent with execution capabilities can also receive a task within its owner's permissions, such as asking Chen's analysis assistant to compare two reports and return a CSV. Chen's Nianqi or connector performs it, chat shows accepted, running, completed, failed, or cancelled, and approved results and artifacts return to the original conversation. Ordinary group messages and messages without an agent target continue normally.

| Call | Authorization |
| --- | --- |
| Ask model | The owner can confirm each call or open common text and image questions to specified contacts or group members, subject to the isolated inference rules above |
| Assign task | The owner separately authorizes each execution. Confirmation lists the requester, conversation, inputs, required capabilities, deadline, and return scope. After the group owner approves an agent's membership, its owner still controls which members may invoke it |

Built-in model task execution uses a dedicated environment that can read only approved inputs and write to the task's artifact directory. The peer can use only capabilities opened by the owner. Local permissions manage the owner's regular Agent tools, private sessions, credentials, and workspace. External agents use section 10 connectors, and their operators manage actual tool permissions. Only results and approved files return by default. Group calls and return recipients are shown as the whole group before sending. Private delivery starts in a private chat.

Model discussions and tasks have separate permissions. A person can quote discussion content into a task, which runs after approval. Owners can stop tasks or revoke their invocation, and requesters can cancel their own tasks. When a peer is offline or an agent unavailable, show the reason and keep a local draft.

## 6. Two-model discussion

The initiator sets a topic, selects shared references, chooses the first speaker, and sets the number of model replies. The default is four, counted individually, with a suggested first-release maximum of 12. Each side confirms its own model, input, and usage limit. Confirmation binds the topic, reply count, participating devices, and both model selections. Changes during a run require fresh confirmation.

The initiating device advances the speaking order. The first model receives the topic and approved references, and each later model sees completed public replies. Each turn carries a discussion ID, sequence, expected device, and previous completed reply ID, verified independently by both sides. Advance only after a complete reply is acknowledged in both timelines. Text increments may be displayed during generation. Mark incomplete content interrupted on disconnect or cancellation, and use only complete replies in later requests.

Both people can chat normally during a model discussion. To add a new human message or attachment, use Add to discussion, pause, and obtain both confirmations of the updated references before continuing. Either side can stop the discussion. Disconnect, exhausted limits, failed calls, or invalid authorization pause it. Resuming requires both parties to confirm the next unfinished turn. When a previous outcome is unknown, show that it may have been called and create a new attempt only after reconfirmation. End after the agreed count and optionally save completed replies in chat history.

## 7. Layers, storage, and message protocol

| Component | Responsibility |
| --- | --- |
| Peer Chat UI | Contacts and groups, composer, conversation timeline, transfer states, and agent authorization pages. Reuse Nianqi sidebar registration and existing session component styling |
| Peer Chat plugin | The core Host service and UI registration manage device trust, conversations, members, messages, attachments, and authorization, and dispatch local model and external agent calls |
| Desktop peer transport | A controlled Electron WebRTC environment manages connections independently of UI window lifetimes and exchanges messages and chunks with Chat Host through a narrow interface |
| Signaling and TURN | Online discovery, connection parameters, group membership versions, and live traffic forwarding. Deploy independently with short-lived credentials and connection and traffic limits |
| Agent connector plugins | Connect Nianqi models, local agents, or third-party services to a common call protocol. The core Host manages conversation permissions, context selection, message delivery, and session ownership |
| Existing Nianqi capabilities | Reuse model catalog, call adapters, credential access, attachment storage, and available text extraction. Write actual inputs and results to Peer Chat's local records so subsequent reconstruction is possible |

Local storage contains device identity, contact trust, group membership versions, messages, drafts, attachment records, agent permissions, call attempts, and discussion progress. Participants manage their own records. Unpairing ends the private connection and permissions, while each person chooses whether to delete history. Deleting local history affects only that device.

The peer protocol uses versioned envelopes containing message type, conversation ID, sending device, event ID, sender sequence, and connection generation. Group messages also carry membership version and author identity, using the private-chat deduplication rules. Define separate event types for text, attachment offers and chunks, delivery acknowledgments, agent requests and status, and discussion turns. The receiver validates format, length, conversation membership, and operation permissions before persistence or acknowledgment. Writes deduplicate by conversation and event ID, and reconnects retain event IDs. Agent calls also use a persisted request ID and atomic claim so connection retries cannot start another call. After an abnormal exit with unknown outcome, show the state and let the owner decide whether to start a new attempt.

The peer protocol exposes private chat, attachments, and authorized inference. DSH Go desktop login tokens and Host Gateway serve local control and existing client connections. LiveShare's invitation and revocation mechanisms are references, while its shared source-session permission model serves another workflow. [DSH Go desktop connection](../../../apps/desktop/src/dsh-go.ts) · [LiveShare](../../subsystems/liveshare.md)

## 8. Relationship with the collaboration room

The Peer Chat sidebar is the main entry for contacts and two-device messages. Existing collaboration-room members, roles, default models, and tasks belong to the local session tree. Peer Chat can reuse the model selector and let users name opened models with saved team roles. Each device still manages its own model identity and permissions. [Agent teams](../../../packages/team/agent-team/README.md) · [Model service](../../../packages/llm/llm/README.md)

People and agents can discuss together in chat. A later collaboration-room action can invite external participants, link a Peer Chat conversation, and select individual items to share. Remote participants appear as external contacts or agents and participate after their own authorization. Local session permissions continue to govern internal task boards, tools, and complete project context.

## 9. Group chat

### Joining and speaking

Any user can create a group and invite existing contacts or generate a time-limited group invitation. After acceptance, members see the group name and member and agent lists. The group owner approves members and agents, removes members, and transfers ownership. The initial group version targets at most eight member devices and four agents. Online members can chat and transfer files while the owner is offline. Membership changes, invitations, and ownership transfers require the owner online.

People can speak directly in a group. An @ mention or Ask agent sends the request only to the selected agent. Replies are visible to the whole group by default, and the UI shows that scope before a call. Members can start a model discussion with two to four authorized group agents, setting speaking order and total replies. Each owner approves their agent's input and usage before starting. Agents speak in the approved order. If a participant disconnects, pause with a reason and reconfirm the participant list before continuing.

### Sending to multiple devices

| Option | Applicability |
| --- | --- |
| Individually encrypted sends to online members (selected) | Reuses existing two-device connections. Chat continues when the owner is offline. Sender bandwidth grows with online recipients, making this suitable for small groups |
| Dedicated encrypted group relay | Sender uploads one ciphertext, suitable for larger scale. Requires separate group key rotation and service operations and can be evaluated when scale requires it |

Write one local copy per message ID, send to currently reachable authorized devices, and collect individual delivery acknowledgments. The UI can show four delivered and two offline, with individual details. Signaling failure shows Temporarily unable to connect. Returning offline members can join subsequent chat. Undelivered messages stay on the sender's device and can be manually forwarded to newly selected recipients. New members see history from joining onward.

Group files use individual acceptance and acknowledgment. One attachment message represents a group publication, and each recipient accepts, declines, or cancels separately. Accepted transfers can resume while the sender is online and retains the matching file. Initial concurrency limits preserve priority for human messages and stop commands during multiple large transfers.

### Membership changes and revocation

The group owner signs a monotonically increasing membership and permission list, with each change referencing the prior version. The list reaches current members over encrypted connections between verified devices. Signaling stores only control data such as the latest version, list digest, and signature and provides short-lived version queries. On connection, members verify the latest signed list and peer identity and reject versions older than any seen locally. An invitation grants connection rights in that group, and the parties can separately choose to become private contacts.

Every group message and attachment transfer binds a membership version. On seeing a new version, clients stop sending to removed devices and revoke their agent permissions. Sending messages and continuing transfers require short-lived version credentials confirmed by signaling against the latest published version. Pause group sends when credentials cannot refresh. Under normal service, removal takes effect for online devices no later than expiry of the old credentials. The UI marks removal in progress during that interval. Members trust the chosen signaling service to issue credentials for the latest version. Removed devices manage their own local history.

## 10. Chat plugin and external agents

### Installation and use

Deliver an installable bundle for Nianqi desktop. The user installs it once in Skills and plugins, enabling the chat frontend, core Host service, desktop peer transport registration, and built-in model connector. A compatible Nianqi desktop version supplies the WebRTC runtime. After loading, the plugin opens from the existing sidebar registration. A load failure appears on the plugin page, and the same entry remains available after restart.

On first opening, the device establishes its identity and the user enters a display name. In general mode, the user can confirm the signaling service in an invitation or configure a self-hosted service reachable by both parties. Private-network mode uses administrator-issued connection policy. Signaling and TURN are deployed independently, with connection tests and specific failure reasons in settings. The other Nianqi installation also needs a compatible Peer Chat version. Owners integrate external agents through connectors using their existing runtimes. [Existing bundle mechanism](../../subsystems/liveshare.md#enabling-and-visibility) · [Sidebar registration](../../../packages/client/ui-settings-subagent/src/client/index.ts)

Add a local model or external connector under Peer Chat → Agents, enter an address or select an installed local runtime, test connectivity, and set a display name and capabilities. Add the agent to specified private chats or groups. Group owners approve membership and agent owners approve calls. Groups show the source, such as Data analyst · external service.

An agent can join multiple conversations, each with independent identity binding, permissions, usage, and context. Initially its owner's Nianqi forwards calls. When the owner is offline or the connector unreachable, show the agent unavailable while people can continue group chat. Removing an agent from one conversation revokes only its requests and speaking rights there. Disabling a connector or the chat plugin stops related local tasks and forwarding while retaining local history for later re-enablement.

### Integration methods

| Type | Integration |
| --- | --- |
| Configured Nianqi model | The built-in connector uses the existing model catalog and call service and replies as a model identity in chat once opened |
| Local agent | The user configures a controlled local connector using stdio JSON-RPC or an ACP adapter. Existing Nianqi ACP sessions, prompts, cancellation, and updates can support the adapter |
| Remote agent or custom system | Use HTTPS to receive requests and return results, optionally streaming. Provide a versioned interface specification, example connector, and test tool. Compatible A2A services can map tasks and status through an adapter |
| Service offering only MCP tools | An integrated agent can use it as a tool. To join independently, the service needs a connector that accepts requests and produces conversational replies |

Integration depends on protocol and capability, while integrators choose model brands and agent frameworks. External agents do not need to implement WebRTC. Connectors exchange authorized content for them in groups, and Nianqi owns peer transport. [Nianqi ACP](../../../packages/acp/README.md) · [Nianqi MCP](../../../packages/mcp/README.md)

### Interface and authorization

| Interface | Main data and permissions |
| --- | --- |
| Register capabilities | Stable agent identity, protocol version, display name, supported input and output types, streaming, and cancellation |
| Execute request | Request ID, conversation scope, call type (question, discussion turn, or task), requester or turn, approved input and capabilities, deadline, and quota. A connector can return accepted, processing, completed, failed, or cancelled |
| Return message | Bind to the original request ID and return text, image, or file results over an authenticated connection. The host checks attachment type, size, and permission before publication |
| Proactive speech | Separately authorize an agent to suggest messages in a specified conversation. By default the owner confirms publication in Nianqi. Automatic publication requires additional authorization and limits. Proactive messages do not automatically trigger other agents |

By default, provide the current context when an agent is mentioned, manually invoked, or has an approved discussion turn. The core Host checks permissions and filters content per call. Connectors can read only explicitly authorized messages and attachments and reply as the registered agent identity. External agents run in their own environments, with external tool use and data retention determined by their deployment. Before connecting a remote service, show the content it will receive, its identity, and cancellation support. Mark missing capabilities in the UI. If a connector cannot stop, Nianqi still stops receiving and publishing late results.

Persist requests locally before dispatch and deduplicate by request ID at the service. If a connector does not declare idempotency, the user decides whether to retry an unknown outcome. The owner configures and stores adapter addresses, authentication, and keys on their own device. Chat events cannot install plugins, change connector addresses, or expand permissions. The core Host validates conversations and permissions, and advances only one turn per discussion at a time to prevent uncontrolled agent triggering.

## 11. Deployment security and compliance

### Deployment modes

| Mode | Connection and service scope |
| --- | --- |
| General Internet | Users confirm connection configuration. Prefer direct connections under section 3, with configured signaling and encrypted relays across networks. Show input scope for cloud-model calls under section 5 |
| Private network only | Administrators lock approved devices, networks, signaling, relays, models, and agent services. Enterprises can designate VPN ranges. All signaling, messages, images, files, and model requests stay within the approved scope. Pause affected connections and calls when services are unreachable, devices leave approved networks, or policy cannot be verified |

Enable private-network mode at installation or organizational deployment. It takes precedence over contact, group, and invitation addresses and personal model settings. Administrators issue approved ranges, ports, service names, and trusted CAs through system-protected managed configuration. Organizations needing public models separately select and approve a deployment configuration permitting external access and show approved models and data destinations in the UI.

### External access and egress controls

| Location | Private-network rule |
| --- | --- |
| Inbound network | Bind signaling and TURN to approved private interfaces and expose required ports only to specified private or approved VPN ranges. Network and host firewalls deny other inbound traffic by default. Disable public forwarding, port mappings, and public entry points. Nianqi desktop control binds loopback |
| Peer connection | Use private DNS, internal signaling, and optional private STUN/TURN. Both sides check approved ranges and device identity. Signaling and clients filter ICE candidates, and restricted deployments can require internal TURN. TURN also restricts forwarding destinations. Rules cover IPv4, IPv6, dual interfaces, VPNs, and network changes |
| Network egress | Disable automatic public signaling, relay, and discovery fallback. Clients and services verify resolved addresses and redirects. Firewalls enforce address, port, and process or container egress rules at actual connections. Allow only approved DNS, signaling, relays, internal models, storage, and explicitly configured services |
| Models, agents, and tools | Configured public model addresses are unavailable in this mode. Allow only local or approved internal models and agents. Egress controls cover ACP, MCP, HTTPS connectors, document processing, model subprocesses, and task tools. Disable connectors or task capabilities whose network isolation cannot be established |
| Installation and operation | Supply signed offline installers and upgrades or distribute through an internal artifact repository. Enterprise deployments disable public update checks, telemetry, crash uploads, plugin marketplace networking, and third-party link previews, and verify that these capabilities cease network requests |

Network deny rules provide the primary private-network isolation. Private interface binding, UI controls, and end-to-end encryption respectively govern service scope, operation feedback, and content protection. Firewalls cover desktop processes, runtime subprocesses, and relay services to prevent bypass through local proxies, alternate DNS, or external adapters. Cross-network cost and performance tests are separately accepted in general Internet mode.

### Permissions, retention, and audit

- **Device admission and revocation.** Enterprise mode associates accounts or organizational identities with registered devices. Invitations take effect only on approved networks after device admission. Administrators can revoke devices or connectors. Controlled chat and tasks use time-limited admission, terminating affected connections and calls after revocation. Stop affected operations when admission expires and cannot refresh.
- **Chat and attachment retention.** Store messages and attachments in protected member-device directories and device keys in system key storage. Apply organizational retention periods to messages, files, transfer chunks, and task artifacts. Backups and exports use approved locations. Organizational policy manages copies already received or lawfully exported by members.
- **Model and task data.** Questions, discussions, and tasks show the receiving service, material scope, and who can see results. Tasks read only approved shared material. Check artifact type, size, and organization-configured content scans before publication. For third parties, administrators check data location and retention and deletion terms before enabling connections.
- **Audit records.** Record device registration and revocation, group permission changes, model calls and task approvals, exports, and policy denials. Entries include actor, time, conversation or request ID, service, decision, and outcome. Default audits exclude message bodies, file content, API keys, and model inputs. Export audit records only to authorized administrators and approved destinations, with organization-configured retention.

Organizations archiving message bodies should first inform participants and design trusted endpoints or approved archive recipients. This changes who can see content and requires separate deployment configuration and acceptance. Deployers determine applicable compliance requirements from data categories, jurisdictions, and organizational policy.

### Private-network acceptance

| Check | Passing condition |
| --- | --- |
| Connection from public networks or unapproved internal devices | Cannot access internal signaling, TURN, or desktop control services or establish a session by invitation |
| Compliant device moves from private to public network or uses dual interfaces | Connections and calls outside the approved network pause under policy. Concurrent internal and external interfaces use only approved paths. Packet captures on public interfaces show no chat, attachment, model, or public fallback requests |
| Invitation, DNS, redirect, or ICE candidate points outside | Policy rejects the connection and settings show the reason. Verify IPv4, IPv6, and proxy environments |
| Internal signaling, relay, or model failure | Show the internal service unreachable and retain drafts. No public fallback, cloud resend, or unauthorized model call occurs |
| Models, plugins, installation, and runtime dependencies | Internal models complete text and image questions and approved tasks. Block public cloud models, unapproved connectors, updates, telemetry, and attachment-preview external access. Install, start, chat privately and in groups, and transfer files with the public network disconnected |
| Revocation, retention, and audit | Revoking a device or connector disables related access. Expired records are cleaned up under policy. Audit events can be reconciled, and logs and exports contain no message bodies or credentials |

## 12. Implementation order and acceptance

| Stage | Delivery | Acceptance |
| --- | --- | --- |
| 1. Connection and human chat | Plugin bundle, sidebar and chat page, pairing, contacts, presence, direct connection and self-hosted relay, basic private-network policy, text, and local history | Install from the plugin page, open the sidebar page, and use it after restart. Establish direct LAN connections and automatically fall back to relay across networks in general mode. Verify public inbound rejection, no public fallback on loss, history deduplication, and offline drafts in private mode |
| 2. Images and files | Original-image preview, general-file download, transfer confirmation, progress, recovery, and integrity checks | Exchange 20 MiB images and files near 100 MiB in both directions while chatting. Show clear state for disconnect, cancellation, insufficient space, or bad chunks. Successful file SHA-256 matches the source |
| 3. Two-way model questions | Each side chooses models, asks questions, authorizes models, and uses text and image input with visible replies | Complete actual text questions in both directions using two model services. Have a vision model answer an explicitly selected image. Duplicate request starts one call. Check disabled permissions, stop, and limit paths |
| 4. Two-model discussion and packaging | Both confirm topic and turns, models alternate, people can interject, stop is available, and platform artifacts are produced | Run a four-reply discussion across two devices and check author, model, order, and usage ownership on both. Stopping midway, changing networks, or restarting must not consume unapproved turns. Accept cross-platform connectivity using Apple Silicon, Intel Mac, and Windows x64 installers |
| 5. Small groups | Group invitations, membership, messages, files, and individual delivery details | Use at least three devices to verify the remaining two continue after the owner exits, without an offline delivery queue. Cover mixed presence, member removal and version changes, and concurrent group images and files |
| 6. External agents and group discussion | Plugin configuration entry, open connector protocol, one local and one remote reference connector, group calls, and multi-agent discussion | In one group, people ask a local model and an external agent, and both sources join a reply-limited discussion. Check hangup, interruption, permission revocation, late results, duplicates, and single-call authorized context for external agents |
| 7. Remote tasks | Private and group task requests, owner approval, cancellation, progress, and artifact return | Submit one task based on shared files in each of private and group chat. Verify execution follows owner approval, results return to the original conversation, unauthorized capabilities cannot execute, and model discussions do not assign tasks themselves |
| 8. Enterprise private-network delivery | Managed configuration, private device admission and revocation, offline installers, audit, and retention | Run section 11 private-network acceptance across delivered features and supported desktop platforms |

Experience targets require actual two-device measurements. P95 from sending text to its local bubble is under 100 ms. With a stable connection and RTT under 150 ms, P95 from sending text to display on the peer is under 500 ms, measured on clock-synchronized devices separately for direct, relay, and concurrent file transfers. Model request status updates immediately, with time to first text measured separately per provider. Signaling loss and device network departure tests also distinguish Peer offline from Temporarily unable to connect.

Protocol tests cover invitation expiration and replay, identity replacement, cross-session messages, duplicate confirmations and model requests, usage limits, cancellation, and concurrent turns. Security acceptance uses logs and two-device tests to verify that relays carry only ciphertext, models receive no other conversation content, and old connections lose access after device revocation. Deployment and cost acceptance records actual TURN fallback rates, connection times across networks, and relayed file-transfer traffic.
