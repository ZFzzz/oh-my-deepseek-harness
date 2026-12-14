---
description: "NQ 图绳浏览器页面：带内置截图与框选裁剪的图片剪贴板，自动复制到系统剪贴板，支持拖出与多选删除，经 nqPicRope Remote 读写。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-pic-rope

[English](README.md) | 中文

## 概述

图绳页面就是一块按最新时间排序的图片剪贴板。内置截图工具抓取一帧屏幕后打开全屏框选层，保存所选区域，并尽力把裁剪后的 PNG 写入系统剪贴板，同时显示本地化 toast。粘贴的文件与导入的图片进入同一画廊；卡片可打开大图预览、复制、拖入聊天输入框或其他应用，也可单张或带计数确认地批量删除。全部持久字节都在宿主插件中；只有当前 Peer 可读 `nqPicRope/list` 时，页面与侧栏入口才挂载。概念来自 [PicRope](https://github.com/Renly1994/PicRope)（MIT）；未复制任何上游代码。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

`nq-web` 组合在 `nq-pic-rope` 旁挂载本插件；侧栏随后显示图绳入口（order 17）。

- **顶部操作** — 截图、导入、清空。截图优先使用 `globalThis.dshDesktop.screenshot` 桌面桥；不存在时回退到 `getDisplayMedia` 加一帧视频。导入接受 `image/*`，实际只保存 PNG、JPEG、WebP、GIF。清空需要带数量的确认。
- **框选层** — 覆盖整个视口的暗色层显示截取画面。拖动矩形可看到像素尺寸，按 Enter 或点击确认按钮完成，按 Esc 取消。单击不会产生选区，因此不会保存空图。裁剪后以 `capture` 来源保存，尽力把 PNG 复制到系统剪贴板，并显示“已复制并放入图绳”的 toast。
- **画廊** — 最新在前。每张卡片显示尺寸与本地化相对时间（悬停可看精确本地时间），点击打开大图预览，另有复制、删除按钮与批量选择框；批量删除带数量确认。拖动卡片使用 `DraggableImage` 与 `ctx.fileDrag.actions`，聊天输入框经共享 file-drag token 路径接受拖放，其他应用收到原文件。
- **粘贴与拖放** — 页面激活时粘贴的图片文件以 `paste` 来源保存；拖入文件与导入选择器使用 `import` 来源。
- **桌面快捷键请求** — 若存在 `globalThis.dshDesktop.screenshot.onRequest`，宿主推送的快捷键/托盘请求会让页面开始截图并打开同一个框选层。

-----

<a id="understand-the-implementation"></a>
## 实现说明

浏览器入口先经 `ctx.remote.$mount` 挂载生成的 `nqPicRope` Remote 贡献，再在 `ctx.remoteAccess.whenAccess('nqPicRope/list', …)` 内同时注册 `main` 面板 `pic-rope` 与其 `sidebar.panellist` 入口，因此只有当前 Peer 可读部署的图绳时页面才出现；卸载时先撤页面再撤 Remote。node 半侧惰性。所需服务：`slots`、`locale`、`remote`、`remoteAccess`、`fileDrag`。

全部 Remote 流量经 `createPicRopeSource`；组件绝不直接调用 Remote，图片字节按 id 缓存直到连接重置或退订。目录刷新会清理条目已消失的选择与大图预览。每次调用都指向 `nqPicRope` 命名空间并返回类型化结果；拒绝携带代码而不是抛出字符串。

| 方法 | 用途 |
| --- | --- |
| `list` | 全部图片的元数据，最新在前，绝不携带图片字节 |
| `addImage` | 暂存一张 base64 图片及其来源与可选尺寸 |
| `image` | 读取单张图片的 base64 字节与 MIME |
| `drop` | 删除单张图片；wire 名避开网关的 `remove` |
| `batch` | 一次删除多个 id；未知与重复 id 会被跳过 |
| `clear` | 删除全部保留图片 |

`capture.ts` 持有屏幕采集与 `cropFrame`：后者通过离屏 canvas 绘制夹取后的选区并返回 PNG 帧。wire 类型来自宿主包生成的 `./remote` 贡献。页面引入 `@deepseek-ai/dsh-client-ui-file-drag` 提供共享拖出动作；两者都是本包的 workspace devDependencies。全部文案位于八语言的类型化 `pic.rope` 词典（`zh` 为键集事实源，`en` 全译，其余语言以完整键集镜像英文）；`locale/*.json` 携带元数据。样式使用 CSS Modules 且仅用 `--dsw-*` 语义 token。

<a id="model-experience"></a>
## 模型体验

无，因为页面只采集、暂存与预览字节，不注册任何模型可见 surface；dsh-nq-pic-rope 持有存储，聊天输入框提交才持有模型可见的附件。

#### KV Cache 影响

页面不增加任何请求内容；图片只有经用户拖入聊天输入框才到达模型，而该贡献由附件管线持有。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 带标注的截图编辑器、开机启动与系统截图文件夹监视是桌面应用能力，浏览器无法提供。桌面端提供全局截图快捷键与系统区域选择；页面收到桌面桥的快捷键/托盘请求后自行开始截图。
- 截屏依赖 `getDisplayMedia` 支持与用户授权；剪贴板写图依赖安全上下文与 `ClipboardItem` 支持。复制失败时图片仍已保存，并显示本地化提示。
- 导入不发送标签，宿主 `maxLabelChars` 上限永远不会拒绝导入；导出文件名回退为 `screenshot-<id8>.<ext>`。

<a id="dev-note"></a>
### 开发备注

`tests/pic-rope-source.client.spec.ts` 覆盖 source 层（读取、拒绝、缓存、单飞删除、批量删除、清空、重置失效）。`tests/browser-plugin.client.spec.ts` 在真实 cordis Context 上以 stub Remote/access/file-drag 面挂载插件。`tests/pic-rope-page.client.spec.tsx` 在 jsdom 中驱动画廊、导入/粘贴来源、裁剪确认/取消、自动复制、批量删除、清空与桌面桥。`tests/image-codec.client.spec.ts` 覆盖 base64、命名、PNG 转换、剪贴板载荷、`cropFrame` 与采集收尾。
