# 桌面端和多引擎要拆哪些代码

2026-12-27 · 工程设计草案 · [拆分图](13-desktop-refactor.html) · [产品行为和技术选型](12-desktop-and-agents.md) · [现有代码约定](../architecture.md)

**首版只增加一个应用 `apps/desktop`。** 保留 server、runner、web、cli 四个应用的职责。两个需求可以分开开发。桌面端决定「打开哪个空间，谁启动后台进程」，执行层决定「这个 Bot 这一次用哪个账号、哪个引擎做事」。两者只在同一套 Web 和任务协议上汇合。

一个简单的验收方法是关掉桌面端，在浏览器里打开团队，依然可以给同一个 Bot 换引擎。反过来，只接现有 Pi，也能完整验证桌面端的本机启动、团队登录和退出。

首版把选择规则留在 server，把引擎适配器留在 runner。它们各自只有一个执行位置，暂时没有必要新增共享的业务包或独立的模型网关。将来出现第二个需要直接嵌入引擎的宿主时，再评估把无状态接口和适配器抽成包。

## 1. 先划清运行边界

```text
入口                  页面与业务                     工作环境
桌面主进程
  ├─ 本机分区 ─┐
  │            └─ 本机 Web ─ /api、/ws ─ 本机 server ─ /ws/runner ─ 本机工作环境 runner
  │                                       └─ PGlite、文件             └─ Pi / Codex / Claude Code
  └─ 团队分区 ─┐
浏览器 ────────┴─ 团队 Web ─ /api、/ws ─ 团队 server ─ /ws/runner ─ 团队工作环境 runner
                                          └─ PostgreSQL、文件         └─ Pi / Codex / Claude Code
```

- 桌面主进程只管窗口、空间分区、进程、系统凭证和通知。只打开团队时不启动本机 server 和 runner。切换空间只切换页面，不迁移 Bot，也不自动登记设备。
- Web 沿用各自 server 托管的页面。桌面窗口和浏览器共用 HTTP、Cookie、WebSocket。业务调用不再包一层 Electron IPC。远端网页没有本机文件、命令和凭证接口。
- 只有 server 连库。server 与 runner 仍各自依赖 `@minibot/protocol`，彼此没有源码引用。工作环境 runner 负责完整任务。[设备 runner](../../apps/runner/src/main.ts) 继续只收授权的单步操作。
- Pi 通过所属 server 的 `/api/stream` 使用厂商、自建网关或本机推理接口。Codex、Claude Code 由工作环境 runner 启动，分别管理原生会话。新增一个兼容 API 的模型只需配置提供方。新增一种能自行规划、调用工具的 Agent 才需要新适配器。

## 2. 桌面端从进程入口拆，保留 `assemble`

| 今天的代码 | 建议拆出 | 保留的职责 |
| --- | --- | --- |
| [server/main.ts](../../apps/server/src/main.ts) 顶层读环境、连库、恢复、监听、拉起 runner、退出 | `server/src/runtime.ts` 提供 `startServer(options)`，返回实际 `origin`、`drain()` 和幂等的 `close()`。Hono 监听和静态资源放 `core/http/listener.ts` | CLI 入口解析环境、打印原有提示、处理信号和主机 runner 重启。可复用模块不调用 `process.exit` |
| [server/app.ts](../../apps/server/src/app.ts) 的 `assemble(config)` | 在现有装配处注入数据库、执行服务与访问策略 | 继续只建对象和路由。测试沿用同一装配，不启动后台任务或端口 |
| [core/db/client.ts](../../apps/server/src/core/db/client.ts) 绑定 postgres.js | `core/db/` 分为共用查询与事务类型、PostgreSQL 工厂、桌面专用 PGlite 工厂 | 共用表、迁移和 repository。原生 SQL 取行、`bytea` 和错误码的差异放驱动层。先跑[双驱动验收](12-desktop-and-agents.md#本机数据库怎么选) |
| [runner/workspace-main.ts](../../apps/runner/src/workspace-main.ts) 同时解析参数、加载 Pi、建连接 | `runner/src/workspace-runtime.ts` 提供 `startWorkspace(options)` 和停止句柄 | 原入口保留安装服务、`pi` 子命令和参数。`device/main.ts` 不加载引擎 |
| [CLI 发布入口](../../apps/cli/src/cli.ts) 和 [tsdown 构建](../../apps/cli/tsdown.config.ts) | `apps/desktop` 单独构建主进程、可信的空间管理页、server 和 runner 两个后台入口 | 保留 npm CLI 和现有 runner 构建。通过包的子路径导出可复用入口，桌面专用构建引入 Electron、PGlite 和 WASM |

```text
apps/desktop/src/
  main.ts                    单实例、窗口、退出
  spaces.ts                  空间 ID、站点、账号与独立浏览器分区
  local.ts                   独占锁、子进程、就绪通知与故障清理
  workers/server.ts          通过 @minibot/server 的桌面入口启动服务
  workers/workspace.ts       通过 @minibot/runner 的工作环境入口连接
```

**每个进程只由一个地方管理。** CLI 模式保留现在由 server 入口启动主机 runner 的行为。桌面模式由主进程管理两个后台进程。`startServer` 自身不派生 runner，避免重复启动或使用 Electron 的 `process.execPath` 递归打开窗口。

本机启动时先锁定空间，给 server、runner 分配独立数据目录，在加载模块前设置各自的 `MINIBOT_HOME`。server 通过内部流程初始化所有者，只监听 `127.0.0.1:0`。监听成功后用实际端口生成地址、链接和 runner 连接参数。当前 `fallbackUrl` 在监听前生成，需延迟取值。就绪通知通过私有通道返回，网页会话和 runner 凭证分开发放。工作环境上线后沿用现有的主机 Bot 初始化。

退出时先停新任务和定时调度，已有任务完成或确认取消后再停 runner。保留连接直到终态和待写数据处理完毕。最后关闭 WebSocket、HTTP、MCP、设备服务、凭证刷新和数据库，释放空间锁。收集 [mountSockets](../../apps/server/src/core/ws/sockets.ts) 和 [startSweeping](../../apps/server/src/features/files/files.service.ts) 已有的清理句柄。启动只成功了一半也按已取得的资源逆序清理。

**动态端口只用于连接。** [恢复目录](../../apps/runner/src/jobs/recovery.ts) 目前按 server URL 和机器 ID 定位。桌面本机应使用持久的空间 ID、服务实例 ID 与机器 ID，重开换端口仍能找到同一份记录。团队保持原站点隔离，绝不能对任意地址去掉端口。找到日志之后仍需 server 确认任务归属和状态。

## 3. server 把「决定用谁」从聊天里拿出来

今天 [普通派发](../../apps/server/src/features/chats/dispatch.service.ts) 和 [委派](../../apps/server/src/features/chats/delegation.service.ts) 各找一次模型，[Bot 设置](../../apps/server/src/features/bots/bots.service.ts) 和 [空间设置](../../apps/server/src/features/settings/settings.service.ts) 又分别校验。建议新增 `apps/server/src/features/execution/`，由 `app.ts` 创建一次，给各功能传实际需要的函数。

| 模块 | 对外动作 | 负责的决定 |
| --- | --- | --- |
| `catalog.service.ts` | `listOptions(context)` | 合并 server 的 Pi 目录和目标工作环境上报的 Agent，按成员、来源和策略过滤。机器重连时整份替换目录，断线时撤销在线能力 |
| `selection.service.ts` | `validateDefault(scope, selection)`、`resolveForRun(context)` | 共享默认值能否使用这个实例。本次按显式选择 → Bot 默认 → 空间默认解析，对已选但不可用的实例返回原因。实际发任务时重新核对在线状态、身份版本和能力 |
| `bindings.service.ts` | `reserve(tx, …)`、`confirm(tx, …)` | 判断能否续接，分配绑定代次，记录已确认的上下文进度。所有读写经本功能的 repository |
| `execution.routes.ts`、`execution.presenter.ts` | 查询可选项和不可用原因 | 对网页只返回允许查看的标识、名称、能力和位置。凭证、可执行路径和原生会话 ID 留在执行端 |

`core/llm` 继续管理 Pi 提供方、认证和流式转发。`core/hub` 处理在线连接、分发、事件和任务令牌。二者不引用 `features/`。目录通过现有的上线、离线回调和后续能力变更消息刷新。服务之间通过 `app.ts` 注入，跨功能写入传入同一个 `tx`。

### 一条消息到达后，顺序要改

1. `chats` 识别发起人、目标 Bot、聊天和逻辑会话。复用 [requireReadyWorkspace](../../apps/server/src/features/bots/workspace.service.ts)，先确认 Bot 获准的工作环境。
2. **先区分插话与新任务。** 现有 `dispatchNow` 先存成员消息，`wakeBot` 再尝试 `hub.steer`。在 `messages.store` 之前给单 Bot 对话增加预检，核对在途任务、发起人、目标和插话能力。显式切换与在途任务冲突时，保留草稿和附件，提示等待或停止。普通插话沿用该任务快照和已有的混合来源处理。派发时再次核对，严禁将切换请求作为旧任务的插话。
3. 新任务统一调用 `resolveForRun`。群聊按各 Bot 独立解析，委派按接收方 Bot 解析，例行任务和 webhook 检查无人值守权限。重试保留现有 `runId` 与副作用核对规则，明确选择后重新鉴权。团队个人实例仅限本人明确选择。
4. 复用现有派发队列和事务。冻结选择与授权版本，校验预期的上一代绑定，**同一事务写绑定、run 和回复关系**。重试沿用原回复，创建新的 run。首次接入只新增必要的事务操作，模型请求、进程启动、外部审批都放事务外。提交后再发布消息、调用 `hub.startJob`。派发失败要收尾并作废未确认的绑定。
5. runner 在启动前再核对本机实例和权限版本。确认接收后才推进绑定的上下文进度。保留 [流式落库](../../apps/server/src/features/chats/streaming.service.ts) 和 [结束处理](../../apps/server/src/features/chats/finish.service.ts)。实际模型、用量与结果追加记录，缺失时显示未知。

成员消息已落库后才发现实例掉线或授权过期时，沿用「消息已发送，Bot 未执行」的返回方式。将失败原因关联到原消息，避免 Web 以为没发送成功而重发。原生 Agent 探测放在现有的全局 `exclusive` 队列之外。目录预先上报，派发阶段只读快照并做快速复核。

### 哪些数据要持久化

| 归属 | 建议字段或记录 | 约束 |
| --- | --- | --- |
| server 的实例登记 | `instanceId`、引擎、归属、工作环境、账号与端点版本 | 持久保存实例身份和授权范围。在线状态和动态能力随连接失效，不能信任客户端传入的引擎、机器或路径 |
| 空间 / Bot | `defaultSelection` / `selection`，内容为 `instanceId, modelId, effort?` | Bot 留空表示继承。本次选择只进发送请求和 run。旧 `provider/model` 只按第一个斜杠拆，映射到默认 Pi 实例 |
| [runs](../../apps/server/src/core/db/schema/chats.ts) | 保留 `sessionId、workspaceId、machineId、origin、modelRef`，补 `bindingId` 和执行快照 | 快照记录实例、版本、请求模型、能力和授权依据。旧记录缺的字段保持未知。`modelRef` 仅作兼容展示 |
| server 的会话绑定 | `botId + sessionId + generation` 唯一，对应 `bindingId`、执行位置、实例与权限范围、已确认进度 | 仅当前有效的一代可续接。逻辑会话 ID 保留，原生会话可替换。一次性任务仍使用独立逻辑会话 |
| runner 的本地状态 | `bindingId → 原生会话引用`，`jobId → 事件发件箱和引擎检查点` | 会话续接、进程崩溃恢复、消息补发分开处理。原生会话只在对应工作环境和授权范围内有效 |

涉及两处容易漏掉的权限检查。

- [设备授权](../../apps/server/src/features/devices/access.service.ts) 当前既读 [run 的模型名](../../apps/server/src/features/devices/operations.repository.ts)，也用 Bot 和空间默认值推导持续授权的接收方。把两处对齐到同一组接收方字段，包含工作环境、实例、账号版本、端点版本和模型。保留原来的设备、发起人、动作、路径与有效期限制。临时切换不能继承另一个接收方的持续授权。无法可靠映射的旧授权要求重新确认。更新默认值、退出提供方、换账号或策略收紧都要使相关授权失效。
- [hub.authorize](../../apps/server/src/core/hub/hub.ts) 只向 Pi 任务签发匹配实例与模型的转发权限。其他 Agent 可以使用获准的 minibot 工具，不能借任务令牌调用 `/api/stream`。Pi 上游的会话标识也随 `bindingId` 隔离，避免切回时混用上一代。

## 4. runner 把「怎样执行」从任务状态里拿出来

现有 [runJob](../../apps/runner/src/jobs/jobs.ts) 先 `openSession(botId, sessionId)`，再 `startAgent`。要把引擎选择提前到打开任何原生会话之前。

```text
workspace-runtime.ts          创建引擎注册表、连接、恢复目录，向 server 报告能力
  jobs/jobs.ts                接单、准备记忆和通用输入、路由、事件、终态
  jobs/job-state.ts           排队插话、取消、seq、发件箱、ack
  jobs/engine.ts              统一接口，能力探测、启动、插话、停止、完成、恢复判定
    jobs/pi.ts                现有 Pi SDK、会话文件、技能扩展、压缩、检查点
    jobs/codex.ts             原生线程、事件和审批映射
    jobs/claude-code.ts       原生会话、事件和审批映射
    jobs/agent-process.ts     受控启动、终止、目录和环境白名单
  features/features.ts       沿用工具登记、参数校验、文件与 server 调用
```

- 将 [AgentRun](../../apps/runner/src/jobs/pi.ts) 和通用技能调用类型移到 `jobs/engine.ts`，让 [job-state.ts](../../apps/runner/src/jobs/job-state.ts) 脱离 Pi 类型。公共层保留 `steer / abort / done` 和事件发件箱。适配器确认终态后才能释放会话。引擎不支持的能力明确标记，并在接单前检查。
- 把 [Pi 会话文件](../../apps/runner/src/jobs/sessions.ts) 的打开动作放回 Pi 适配器。工作环境装配时把已初始化的引擎交给 `createJobs`。Pi SDK 仍只允许在原有的两处导入。对 `node:child_process` 仅给受控启动文件增加精确的 lint 例外。
- [附件](../../apps/runner/src/features/attachments.ts)、[MCP](../../apps/runner/src/features/mcp.ts) 和插话图片改读本次核准的能力，去掉对 `job.model.input` 的直接依赖。能力取引擎、模型、工作环境与策略的交集。Pi 特有的扩展和技能不能默认出现在其他引擎里。
- Agent 经任务专用 MCP 桥使用已许可的 minibot 工具，复用 [runner 工具](../../apps/runner/src/features/features.ts) 和 [server 工具](../../apps/server/src/tools.ts)。原生审批只答复对应请求，不在 server 重做一次操作。无法约束的原生工具、插件或命令禁用，不允许借设备通道执行整项任务。

**同一对话连续切换的例子**

表中 C1 表示对话，S1 表示这段逻辑会话。普通私聊现在默认用对话 ID 作为逻辑会话 ID。引入绑定不要求重写这两个值。

| 任务 | 对话 / 逻辑会话 | 绑定 | 下一轮需要看到什么 |
| --- | --- | --- | --- |
| R1 默认 Pi 列出异常 | C1 / S1 | B1 | 清单与文件版本 |
| R2 仅本次 Codex 修脚本 | C1 / S1 | B2 | 从 B1 交接公开清单、必要约束和授权文件。记下脚本改动 |
| R3 恢复默认 Pi 写报告 | C1 / S1 | B3 | 新开 Pi 会话，读到 R2 的变更和最新文件版本。不能直接续 B1 |
| R4 继续追问 | C1 / S1 | B3 | 确认引擎、账号、权限、工作环境及原生状态仍匹配，只补差量 |

[history.service.ts](../../apps/server/src/features/chats/history.service.ts) 现在按逻辑会话和机器找上次回复。改成按当前绑定判断哪些消息已读，新绑定只带经允许的公开上下文、成果引用和未完成动作。保留群聊迟到回复与重试更新逻辑，对同一条回复的不同 run 分开记录。不得重放工具调用、私有审批或旧账号的原生记录。

[恢复日志](../../apps/runner/src/jobs/recovery.ts) 增加版本、绑定 ID、实例与账号版本。旧版日志只按原 Pi 归属核验。断线可补发未确认事件，runner 重启后要先等 server 认领任务。**server 重启时保留 [runs.recover](../../apps/server/src/features/chats/runs.service.ts) 对中断任务的处理**。无法证明原生动作是否完成时要求核对，不自动再运行一次。

## 5. 协议和 Web 只表达选择与结果

| 位置 | 改动 |
| --- | --- |
| `packages/protocol/src/common/execution.ts` | 定义共享的引擎标识、实例引用、`Selection` 和能力 schema。用 zod 推导类型，禁止 SDK 对象越过协议 |
| `api/` 下的 bots、settings、[messages](../../packages/protocol/src/api/messages.ts)、devices | `GET /api/bots/:id/execution-options` 返回当前成员可选项。发送、重试接受一次性 `selection`，更新 Bot 或空间才写默认值。设备确认使用 server 生成的实际接收方。首次配置若尚无 Bot，另提供按当前成员与默认工作环境过滤的选项 |
| [runner/handshake.ts](../../packages/protocol/src/runner/handshake.ts)、[runner/job.ts](../../packages/protocol/src/runner/job.ts)、[runner/events.ts](../../packages/protocol/src/runner/events.ts) | 上报实例与能力。`Job` 保留公共字段，`execution` 按 `engine` 区分，只有 Pi 分支含 `JobModel`。原生分支只带获准实例与模型、账号版本、能力、绑定和必要输入。补充接收确认、审批、实际用量与终态 |
| [Web 首次设置](../../apps/web/src/pages/auth/setup.tsx)、[会话页](../../apps/web/src/pages/use-conversation.ts)、[授权表单](../../apps/web/src/views/devices/grant-form.tsx) | `lib/` 管查询与失效，`pages/` 绑定数据，`views/` 展示。首次设置允许仅有 Agent。会话页区分本次、默认和运行中实际使用的实例。授权表单使用 server 提供的接收方，移除自行拼接模型名的逻辑 |

### 发送重试时怎样避免用错引擎

[草稿](../../apps/web/src/lib/chats/draft.ts) 现在会在发送结果不明时复用 `clientMessageId`。[existingMessage](../../apps/server/src/features/chats/dispatch.service.ts) 按对话、文字、引用与附件核对重复提交。两端都要把显式选择纳入核对。server 在保存成员消息时一并存入仅供核对的请求信息，避免向群聊暴露个人账号。

- 同一请求、同一选择重发时直接返回原消息，即使默认值已变也不再派发。省略选择本身就是一种请求，不在查重时重新解析默认值。
- 同一请求 ID 改成其他选择时返回冲突。原请求结果不明时先查原消息，用户明确另发才分配新 ID。
- 实例允许在原 ID 下更换账号时，选项带 server 签发的版本标识，发送时一起比对。版本不符要求重新选择。也可以为不同账号始终分配新实例 ID。

### 迁移顺序

1. **先保持线上的 Pi 协议。** 在 server 内引入 `resolveForRun`，在 runner 内引入 `Engine`。Pi 适配器把现有 `job.model / thinking` 转成内部参数，现有 v4 握手与数据表不变。
2. **再加兼容读和持久化。** 新列允许空，按原有 Pi 配置建立稳定实例映射。读取优先用新字段，仅在未迁移时读旧字段。显式清除默认值要同时处理旧值，防止恢复已删除的选择。新字段写入前确认所有写入端都能识别新语义。无法安全映射的记录要求重新选择。用 Drizzle 生成迁移，同时跑两个驱动。
3. **成对升级 server 与工作环境 runner。** 当前 [握手](../../apps/server/src/core/hub/hub.ts) 严格比较 `PROTOCOL_VERSION`，默认选择一次协调升级，先排空在途任务。升级后版本不匹配就明确拒绝并提示升级。若需跨版本滚动发布，需另做双版本解析、降级与兼容测试。旧版只能承接能无损表达的 Pi 任务。
4. **最后开放切换入口。** 新网页先确认服务端能力。旧网页提交只能表达 Pi 的修改时，禁止覆盖已有原生实例配置。退出账号、工作环境重连和权限变更时，刷新选项。若发送时选择已失效，返回冲突并保留草稿。

## 6. 开发可以分两条线，发布一起验收

| 阶段 | 桌面启动 | 任务执行 | 可以合入的信号 |
| --- | --- | --- | --- |
| 先拆现有行为 | 提取 `startServer`、`startWorkspace`，继续从 CLI 启动 | 统一选择入口、抽 `Engine`，先只注册 Pi | CLI 启停无遗留进程。旧 Bot、群聊、委派、重试、例行任务、停止与恢复测试通过。协议和库表不变 |
| 验证新边界 | 本机数据库和两个进程，团队窗口独立登录 | 测试引擎模拟切换，补实例、绑定、接收方和协议 | 换端口重开找到原空间与日志。团队窗口不启动本地服务。测试引擎不打开 Pi 会话、不能调用 Pi 转发 |
| 接入真实引擎 | 复用现有 Web，接首次设置、选择器、授权和安装包资源 | 先 Codex 后 Claude Code，复用同一组引擎契约测试 | 两种空间各跑 Pi → Codex → Pi、Pi → Claude Code → Pi、Codex → Claude Code。仅配 Agent 也能完成首次使用 |
| 发布前 | 备份、恢复、退出、休眠、旧版本升级 | 停止中切换、换账号、审批过期、断线补发、原生进程崩溃 | 同名模型换账号不会复用设备授权。写入已发生但回执丢失时不重复执行。两边的历史、账号、文件互相隔离 |

**第一项可以独立合入的改动是统一 server 的模型选择。** 在 `features/execution/selection.service.ts` 写只支持 Pi 的解析函数，给 [runs.service.ts](../../apps/server/src/features/chats/runs.service.ts) 注入它，让 [dispatch](../../apps/server/src/features/chats/dispatch.service.ts) 和 [delegation](../../apps/server/src/features/chats/delegation.service.ts) 共用。

第一版只接收本次覆盖值、Bot 模型和空间默认模型，返回可用的 `JobModel` 及选择来源，或「未配置 / 模型不存在 / 凭证不可用」的具体原因。提示回复、重试冲突和委派失败继续由调用方处理。用[聊天](../../apps/server/src/features/chats/chat.e2e.test.ts)和[委派](../../apps/server/src/features/chats/delegation.test.ts)回归，加测「Bot 未设置时继承」「指定模型失效时不回退」「委派使用接收方默认」。这一步不依赖 Electron、原生 Agent 或付费模型请求。
