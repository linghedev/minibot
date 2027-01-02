# minibot 运行架构

简体中文 · [English](runtime.en.md) · [返回首页](../../README.md) · [架构目录](README.md)

[系统总览](#系统总览) · [群聊与模型](#群聊与模型) · [设备授权](#设备授权) · [数据与恢复](#数据与恢复)

GitHub 可以直接显示下列四张图。克隆仓库后，用浏览器打开 [runtime.html](runtime.html) 可离线切换视图和语言。移动这个文件时，请一起保留同级的 `runtime/` 目录。

## 系统总览

![浏览器、macOS 客户端和消息渠道连接团队 Server。Server 访问数据库、模型和 MCP，分别连接工作环境与个人设备。](runtime/overview.svg)

**Bot 在工作环境里运行。** 成员在网页发起任务后可以合上自己的电脑。只有用到那台电脑的文件或应用时，才需要它保持在线。如果用作工作环境的正是这台电脑，合盖休眠也会影响任务。

| 位置 | 职责 | 代码入口 |
|---|---|---|
| 网页和 macOS 客户端 | 展示同一站点的对话、文档和审批。通过 `/api/*` 提交请求，从 `/ws` 收到更新 | [Web](../../apps/web/src)、[桌面端](../../apps/desktop/src/main.ts) |
| 团队 Server | 登录、派单、定时、通道绑定、授权和模型转发。运行期间只有 Server 直接访问 PostgreSQL | [进程启动](../../apps/server/src/main.ts)、[服务装配](../../apps/server/src/app.ts)、[消息网关](../../apps/server/src/features/im) |
| 工作环境 Runner | 运行 Pi Durable，管理会话、工作文件和工具。Server 默认拉起一个主机 Runner，部署者还可以登记其他工作环境 | [工作环境](../../apps/runner/src/workspace-main.ts)、[工具注册](../../apps/runner/src/features/features.ts) |
| 设备 Runner | 使用独立身份配对，只接收获准步骤所需的参数。文件、命令和应用访问还要通过设备侧检查 | [设备入口](../../apps/runner/src/device/main.ts)、[设备策略](../../apps/runner/src/device/policy.ts) |

两种 Runner 都主动连接 Server。`/ws/runner` 承载任务、进度和工具调用，`/ws/device` 承载设备操作和回执。两者使用[同一协议版本](../../packages/protocol/src/runner/handshake.ts)，各自鉴权。升级时请使用同一构建的 Server 和 Runner。

## 群聊与模型

![一条点名两个 Bot 的群聊消息经过派发、任务令牌校验、上游模型调用和工具循环，结果实时回到原对话。](runtime/chat.svg)

以「@调研 整理反馈，@评审 找出缺少依据的结论」为例。两个 Bot 都在群里，且各自的工作环境在线时，它们可以并行处理。

1. [派发服务](../../apps/server/src/features/chats/dispatch.service.ts)核对参与者，先保存和广播消息。明确点名优先，其次是被引用的 Bot。只点人、引用人或失效的目标都不会转交给负责人。其他消息按设置由固定负责人接手、在群里保留，或由[接话选择](../../apps/server/src/features/chats/group-selection.ts)从可用的 Bot 中选零到两位。需要模型判断时使用独立短请求，按群排队，结果返回后复查名单。
2. Server 为新任务保存任务记录和回复位置，再发给对应工作环境。任务带上团队与 Bot 记忆、技能清单、附件和可用工具。同一 Bot 在同一会话忙碌时，补充消息可以加入原任务。
3. [Pi Durable](../../apps/runner/src/jobs/pi.ts)运行推理和工具循环。Runner 用任务令牌请求 `POST /api/stream`，[Server](../../apps/server/src/core/llm/llm.ts)用自己的凭证访问模型。工作区工具在 Runner 执行，MCP 调用、例行任务和共享文档交给 [Server 工具](../../apps/server/src/tools.ts)。
4. [Runner Hub](../../apps/server/src/core/hub/hub.ts)按序号去重并组装回复。网页显示每个 Bot 的进度。群里接手工作的 Bot 能用 [`delegate_task`](../../apps/server/src/features/chats/delegation.service.ts)等待同事提交结果，也能用 [`message_bot`](../../apps/server/src/features/chats/handoffs.service.ts)公开请同事稍后答复，按需回来汇总一次。协作任务使用独立会话，不能继续转派。详见[群聊设计](20-group-chat.md)。

**主动提醒。** [业务资料](../../apps/server/src/features/sources/sources.service.ts)提供读取和条件判断。[例行任务](../../apps/server/src/features/routines/occurrences.service.ts)在同一个事务里记录命中并更新基准，没变化时不启动模型。[简报](../../apps/server/src/features/briefing/briefing.service.ts)回到各业务的原始记录，网页还会显示 [Bot 用量提醒](../../apps/server/src/features/usage/usage.service.ts)。

**外部聊天渠道有单独的收发规则。** 微信、飞书、Telegram 等渠道的消息会标注来源。外部私聊进入 Bot 对话后对团队可见，向外投递时另行核对目标。例行任务 Webhook 使用 `/hook/:token`，聊天平台回调使用 `/im-hook/…`。详见[消息网关](15-im-gateway.md)。

**读取网页时要区分访问来源。** 启用[网页搜索与获取](../deploy.md#27-网页搜索与获取)后，Server 调用所选提供方。选择直接获取时，工作环境访问目标网址，能访问的内网站点取决于这台主机的网络。搜索词、网址和正文可能由不同服务处理。

## 设备授权

用户可以通过 Mac 客户端或命令行配对，在「设备」页管理共享范围和可请求的操作。Bot 在工作环境中运行，按需向设备发起请求，设备只执行获准的一步。浏览器的站点登录保留在本机，每次发送摘录前都要确认。[多设备任务与授权范围](18-distributed-devices.md)

![读取一个指定文件时，Server 校验请求，设备预检，所有者核对后批准。文件经短时中转进入 Bot 工作区。](runtime/device.svg)

例如，Bot 要读取成员 Mac 上的 `orders.xlsx`。把设备设为共享只允许其他成员提出请求。设备所有者可以核对 Bot、目标路径、操作和数据去向，再决定是否批准。已有匹配的限定读取授权时可跳过这次人工确认。例行任务的手动、定时和 Webhook 触发分别授权。

设备执行前复核本地策略和目标。[文件中转](../../apps/server/src/features/devices/transfer.service.ts)使用一次性上传凭证，工作环境凭任务令牌领取副本。导入后，内容可能进入模型请求和团队可见的回复。只有主动交付的文件才进入资料库。

操作 Mac 应用需要额外的本机确认。批准的窗口截图可能发送给当前模型。操作结果未知时先核对设备记录，不能靠重复执行来判断第一次是否成功。参见[审批与回执](../../apps/server/src/features/devices/operations.service.ts)、[可选能力](17-runner-capabilities.md)和[设备配对](../deploy.md#48-设备配对和撤销)。

## 数据与恢复

![Server 保存团队数据，工作环境保存工作区和任务检查点，设备保管自己的身份与回执。Runner 异常退出和 Server 重启采用不同的恢复策略。](runtime/recovery.svg)

- **模型请求临时失败**时，Pi Durable 对符合条件的错误最多重试 3 次。这个次数只针对模型请求。
- **工作环境异常退出**后，同一 Runner 带原凭证和[本地恢复记录](../../apps/runner/src/jobs/recovery.ts)重连。Server 仍保留原任务并同意续接时，才会从检查点继续并补发未确认事件。正常停止 Runner 或重启 Server 都不会自动补跑旧任务。
- **切换工作环境**前，Server 会检查目标在线状态。工作文件、会话和压缩摘要留在原环境。Bot 记忆主本保存在 Server。[迟到的记忆](../../apps/server/src/features/machines/machines.repository.ts)必须匹配派发时的环境和版本。即使从 A 换到 B 再换回 A，旧任务也不能覆盖新记忆。

备份时同时保存 PostgreSQL、Server 和每个工作环境的数据目录。设备所有者单独保管设备身份和本地文件。恢复副本前读[升级与备份](../deploy.md#8-升级备份卸载)。开发入口见[代码结构与依赖方向](../architecture.md)。
