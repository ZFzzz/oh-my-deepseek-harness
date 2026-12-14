# 从任意 Agent 调用桌宠

桌宠使用普通 HTTP JSON 接口，不绑定模型、SDK 或 Agent 框架。单宠动作、双宠剧情、移动、气泡和工作状态均可由外部软件调用。宠物自身的待机、玩耍和已安装的随机双宠剧情不需要连接 Agent 或配置模型密钥；对话、自动生成碎碎念和可选语音服务另需各自配置。

## 连接当前实例

接口前缀为 `/dsh-pet-7340`，其中 `7340` 是路径标识，不是监听端口。

在念启插件模式中，将当前 Host 地址或会话注入的 `DSH_WEB_URL` 加上这个前缀。例如 `PET_API="${DSH_WEB_URL%/}/dsh-pet-7340"`。外部终端使用启动日志中的实际 Host 地址，去掉网页登录 URL 的查询参数。插件路由沿用 Host 的访问策略，没有单独的宠物令牌。

独立桌宠启动后，将实际端口和本次令牌写入 `$DSH_HOME/dsh-pet/standalone-runtime.json`。未设置 `DSH_HOME` 时，从源码启动默认使用 `~/.dsh/dsh-pet/standalone-runtime.json`，macOS 独立安装版使用 `~/Library/Application Support/NousQuest Pets/runtime/dsh-pet/standalone-runtime.json`。客户端无参发现会检查这两个位置；两者同时存在时须传入 `runtime_file` 或设置 `DSH_HOME` 指定实例。写请求使用 `X-DSH-Pet-Token` 请求头，不能用 `Authorization: Bearer` 代替；每次重启后重新读取运行文件。不要打印或分享其中的令牌。

附带的 [Python 客户端](pet_client.py) 只使用标准库，可以放进任意 Agent 的工具代码中：

```python
from pet_client import PetClient

# 独立模式：自动读取端口和令牌，也可传入实际运行文件路径。
pet = PetClient.from_standalone()

# 插件模式：使用当次运行的完整接口地址。
# pet = PetClient("http://127.0.0.1:<实际端口>/dsh-pet-7340")

catalog = pet.actions()
print(catalog)  # 动作清单不包含模型密钥、人设提示词或连接令牌。
```

这段代码连接已经启动的宠物，不负责启动另一套 Agent 或模型服务。未连接 Agent 时保持宠物正常运行即可。

## 查询与播放全部动作

`GET /actions` 返回全部当前实例；`GET /actions?pet=<实例ID>` 只返回指定实例。每只宠物包含 `id`、`name`、`assetRoot`、`display`、`animations` 及双宠剧情的安装情况。`animations` 来自实际配置，涵盖待机、转向、拖拽、点击、移动、分类、事件、玩法和睡眠素材；新增或导入动作后再次查询即可，无需修改 Agent 代码。

调用时使用 `id`，不要把素材目录的 `assetRoot` 当成实例 ID。`display` 表示配置的显示位置，不能据此判断渲染窗口仍在线。清单中的单宠名字表示已配置，媒体能否实际解码以播放回执为准。

```python
catalog = pet.actions()
def select_role(role):
    matches = [item for item in catalog["pets"]
               if item["assetRoot"] == role or item["assetRoot"].startswith(role + "-")]
    if len(matches) != 1:
        raise ValueError(f"请从动作清单手动选择唯一的 {role} 实例：{[p['id'] for p in matches]}")
    return matches[0]

lulu = select_role("lulu")
lumei = select_role("lumei")
name = lulu["animations"][0]  # 实际接入时按任务选择清单里的名字。
accepted = pet.play(lulu["id"], name, surface="desktop")
receipt = pet.call("GET", "/playback/" + accepted["playbackId"],
                   wait="ended,failed,cancelled", timeout=10000)
print(receipt["status"], receipt["matched"])
```

`POST /anim?pet=<id>&surface=desktop` 的正文为 `{"name":"动作名"}`，不加 `.webm` 后缀；也可传 `{"url":"https://你的服务/动作.webm"}` 播放自备素材，`name` 与 `url` 二选一。可选 `facing` 为 `left` 或 `right`，省略则保持朝向。HTTP 不下载代理外部素材，资源必须满足渲染端的访问和跨域要求。

单宠 `surface` 必填，取 `web`、`desktop`、`both` 或 `any`，用于检查宠物配置是否在请求端显示；单宠指令仍由所有已挂载的显示端消费。需要精确控制一端时，应将实例只配置到该端。`any` 允许隐藏实例接受指令，但不保证有画面。

返回 `playbackId` 只表示受理。渲染端首帧呈现后报告 `playing`，结束为 `ended`，被抢占为 `cancelled`，加载或解码失败为 `failed`。没有渲染端消费时可能停在 `accepted`；查询超时会返回 `matched:false`，不能当作播放成功。点播睡眠素材只播一次，不改变睡眠状态；完整入睡和唤醒分别调用 `/sleep` 与 `/wake`。

## 双宠剧情

双宠使用同目录的 `pair-scenes.json` 和实际透明视频；仅有设计分镜图时不能播放。`/actions` 区分缺失清单、无效清单、缺少视频和可用剧情。安装的普通剧情可以随机播放或通过接口点播；`work-together` 跟随真实工作任务，不接受普通剧情点播。

```python
accepted = pet.pair(lulu["id"], lumei["id"], "chase", surface="desktop")
receipt = pet.call("GET", "/pair-scene", playbackId=accepted["playbackId"])
# 只取消这次调用，避免终止后来启动的剧情。
pet.call("DELETE", "/pair-scene", pet=lulu["id"], surface="desktop",
         playbackId=accepted["playbackId"])
```

`POST /pair-scene?pet=<Lulu实例ID>&surface=desktop` 的正文是 `{"partnerId":"Lumei实例ID","sceneId":"已安装剧情ID"}`。双宠 `surface` 只接受 `web` 或 `desktop`，同一命令仅在指定端播放。两只宠物必须存在并显示在该端，实时状态也必须允许协作。忙碌、睡眠、拖拽或其他优先交互会拒绝或中断剧情；调用方查询本次回执区分 `accepted`、`playing`、`rejected`、`cancelled`、`failed` 和 `ended`。

## 气泡、工作和移动

下面接口使用同一个前缀和认证。正文和查询均为 JSON/URL 编码，业务失败仍可能返回 HTTP 200；调用者检查 `ok:false` 和 `reason`。Python 客户端会将 HTTP 错误和业务失败都转换为 `PetAPIError`，不自动重试写操作。传输中断时先查询当前状态，避免重复触发动作。

| 操作 | 方法与路径 | 正文或说明 |
| --- | --- | --- |
| 说给定内容 | `POST /broadcast?pet=<id>&surface=desktop` | `{"text":"我在整理文件","anim":false,"duration":4000}`；不请求模型 |
| 清理普通气泡 | `POST /bubble/clear?pet=<id>&surface=desktop` | 清理该实例当前普通气泡 |
| 移动 | `POST /position?pet=<id>&surface=desktop` | `{"x":0.7,"y":0.6,"mode":"line","duration":2000}`；中心坐标归一化到 0..1 |
| 抛掷 | `POST /throw?pet=<id>&surface=desktop` | `{"angle":45,"power":0.4}`；使用现有物理规则 |
| 入睡 / 唤醒 | `POST /sleep?pet=<id>` / `POST /wake?pet=<id>` | 完整睡眠状态；占用期间拒绝入睡 |
| 工作任务 | `POST /work-status` | `{"state":"working","task":"整理项目文件"}`；全局外部槽 |
| 清理工作任务 | `DELETE /work-status` | 204；调用方完成后负责清理 |
| 查询状态 | `GET /state` | 快照及 counter；可带成对的 `since` 与 `timeout` 长轮询 |
| 取得 / 续期占用 | `POST /lock?pet=<id>&surface=desktop` | `{"ttl":15000}`；续期正文增加取得的 `lockId` |
| 释放占用 | `POST /lock/release?pet=<id>` | `{"lockId":"取得的ID"}`；清理放在 finally |

工作档位为 `thinking`、`working`、`result`、`waiting`、`success`、`error`，任务最多 40 个 Unicode 码点。开启宠物的工作状态联动后，状态选择该宠物配置的对应动画并显示任务气泡。多个外部 Agent 共用一个工作槽，应由上层协调写入和清理；念启自己的活动会话仍分别管理状态。

两只角色和 `work-together` 媒体可用时，带任务文字的非终态工作状态启动双宠工作画面，任务变化更新气泡；完成、清理状态、睡眠或高优先级交互会结束画面。用户中断后，双宠工作画面暂停至本轮工作状态结束；任务文字更新不会重新启动画面。双宠不可用时，单宠按各自的工作状态配置响应。

```python
try:
    pet.work("working", "整理项目文件")
    # 调用你自己的 Agent 或执行函数；这里不要求特定框架。
finally:
    pet.clear_work()
```

需要排演一串单宠动作时，先取得有限时长的占用锁，随后在动作、气泡和移动请求的查询参数中附带 `lock`（值为取得的 `lockId`），并在 `finally` 释放；时长较长时由调用方续期。占用限制其他来源干扰，不能代替播放完成回执。无外部占用时，用户交互与工作状态仍可按原有优先级打断动作。
