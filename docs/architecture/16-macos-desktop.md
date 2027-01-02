# minibot for Mac 实现方案

2026-12-27 · macOS 单团队客户端 · [源码](../../apps/desktop/src/main.ts) · [安装、构建与签名](../deploy.md#macos-团队客户端)

**客户端连接已有团队，成员可按需把本机接为设备。** 假设团队已经部署 Server 和工作环境，成员已有账号。首屏直接输入团队地址，之后默认回到原团队。原先的双模式方案保留在文末，是否做个人空间以后再定。

## 最短使用路径

1. 打开 minibot，输入团队的 HTTPS 根地址，例如 `https://bot.example.com`。首屏不显示模式选择、机器列表或模型配置。
2. 点「连接」，用现有 `GET /api/health` 检查服务是否响应。成功后加载该站首页。检查失败时保留输入，提供「重试」和「修改地址」。证书异常不放行。
3. 由团队的 [Web 登录页](../../apps/web/src/pages/auth/gate.tsx) 处理账号和密码。登录后，已有的 Bot、对话、群聊、例行任务、模型设置和审批原样可用。
4. 再次打开时访问已保存的站点，Web 用 `/api/session` 恢复会话。会话过期只需重新登录。断网不清除站点和登录态。
5. 「退出登录」沿用网页操作，保留团队地址。应用菜单提供「更换团队」，确认后关闭旧视图，清除原站点在应用中的 Cookie、缓存和网页存储，回到地址输入页。只记一个团队。
6. 需要本机操作时，在应用菜单选择「设备 → 接入这台 Mac…」。指定专用目录和操作范围后单独配对。默认仅自己可以发起请求。选择允许团队请求时，客户端仅在首次配对成功后更新第一版设备策略。冲突或回执丢失时提示成员到团队窗口核对。重连沿用服务端最新的共享设置。详见[多设备任务](18-distributed-devices.md)。

## 实现边界

```text
Mac 上的 minibot.app
  地址输入页 → 团队 Server 托管的 Web
                   │ 同源 HTTPS /api 和 WSS /ws
             团队 Server → 团队工作环境中的 Pi 和工具
  本地设备页 → 设备进程 ── WSS /ws/device ──┘
```

- **桌面端**位于 [apps/desktop](../../apps/desktop)，用 Electron 管理连接窗口和团队窗口。`pnpm dev:desktop` 开发，`pnpm build:desktop` 独立构建 Mac 安装包。安装包包含本地连接页、设备管理和设备进程。团队站点提供业务网页，Server、数据库和工作环境独立部署。
- **会话**交给 [Electron 持久分区](https://www.electronjs.org/docs/latest/api/session)，应用配置只记规范化的团队地址和分区标识。换团队时分配全新分区。桌面端不保存密码，不复制浏览器 Cookie。现有 [API 请求](../../apps/web/src/lib/api.ts) 和 [WebSocket](../../apps/web/src/lib/live/live.ts) 都能跟随当前站点。
- **权限**遵循 [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security)。地址输入页只允许提交站点。团队网页不注入 preload，关闭 Node 集成，开启上下文隔离和沙箱。仅允许已确认的站点在窗口内导航，限制重定向、弹窗和外部协议。用户可手动上传附件和下载交付物，无需给 Bot 开放本机目录。
- **Bot 推理**留在工作环境。已配对的 Mac 在本机执行获准的单步操作。退出应用或 Mac 合盖后，只要团队主机和工作环境在线，不依赖此 Mac 的任务继续。模型继续由团队 Server 和 Pi 管理，同一 Bot 沿用原有模型设置。

## 交付标准

在一台没有安装开发工具的 Mac 上，安装应用后能登录已有团队、收发流式消息、上传附件、下载文件。重开能恢复会话，断网可以重试，换团队看不到旧团队数据。完全退出后没有 minibot 后台服务。

[设备管理](../../apps/desktop/src/device-manager.ts)在配对后管理独立的[设备进程](../../apps/desktop/src/device-worker.ts)。应用菜单和菜单栏提供状态和暂停入口。完全退出、退出账号或无法确认原身份时停止设备进程。切换团队时先停用并发起解绑，离线时保留待撤销记录。应用只连接一个团队。

## 代码与运行时

- [本地连接页](../../apps/desktop/src/welcome.ts) 使用临时分区和自定义协议，与[设备管理页](../../apps/desktop/src/device-window.ts)分别验证顶层文档和调用来源。[预加载脚本](../../apps/desktop/src/preload.ts)只向对应的本地页面提供所需接口。
- [地址与服务检查](../../apps/desktop/src/team.ts) 不使用已登录的浏览器分区，8 秒超时。主页加载另限 20 秒，成功后才写入 [站点配置](../../apps/desktop/src/profile.ts)。用户取消或加载失败时，保留已有登录状态。
- [团队窗口](../../apps/desktop/src/site.ts) 使用独立持久化分区，窗口标题保留站点域名。站内预览复用会话，站外 HTTPS 链接经确认后在默认浏览器打开。换团队先关闭旧窗口，再清除分区和配置。
- [打包脚本](../../apps/desktop/package-mac.ts) 指定本机架构、应用标志和签名方式。安装包启用 [Electron 的 Cookie 加密和 ASAR 校验](https://www.electronjs.org/docs/latest/tutorial/fuses)。仅当维护者显式配置了签名和公证时才会提交 Apple。

---

<details>
<summary>早期双模式方案与交互原型（存档，不属于当前首版）</summary>

[双模式交互原型](16-macos-desktop.html) · [工作环境与设备授权](../workspace-devices/README.md)

下文保留原方案，供未来评估本机独立运行和个人设备接入。文中的首版范围、工程顺序和验收条件仅针对当时的双模式设想。

**一个 Mac 应用，两个入口，一套 Bot 界面。** 个人用户安装后就能在本机建空间，团队成员只需登录自己的 Server。两种方式首版同时提供。用现有 Web 管理 Bot、消息、模型和审批，桌面端管理窗口、空间、后台进程和本机授权。

本文替代 [12](12-desktop-and-agents.md) 和 [13](13-desktop-refactor.md) 中关于 macOS 首版范围的建议。沿用已落地的 Server、Workspace Runner 和 Device Runner。保留现有工作环境分配、Pi 和模型转发。不要求接入 Claude Code、Codex 客户端，不做跨空间同步、跨机器搬迁或引擎切换。

## 1. 用户打开应用后能做什么

|  | 在这台 Mac 上使用 | 连接团队 |
| --- | --- | --- |
| 首次操作 | 自动建个人空间和本机身份，选择模型，和第一个 Bot 对话 | 输入团队 HTTPS 根地址，在原站登录，直接打开已有 Bot |
| 谁运行 Bot | 应用内的 Server 和 Workspace Runner | 团队已有的 Server 和工作环境 |
| 数据归属 | 本机保存数据库、附件、记忆和工作区 | 团队保存业务数据。Mac 仅保留本空间的登录、网页数据和用户下载的内容 |
| 访问 Mac 上的文件 | 工作环境自带专用工作区。访问另一个目录需单独授权 | 登录不会授予本机访问权。可选接入一个专用目录 |
| 退出应用 | 本机任务和定时调度停止 | 团队主机在线即可继续运行，依赖这台 Mac 的步骤除外 |

**本机使用不要求安装 Node、PostgreSQL、命令行工具或注册团队账号。** 推理取决于选中的模型。选择云端模型时请求会离开 Mac，本机模式不承诺断网推理。首版不随安装包分发模型权重。

### 第一屏和主窗口

- 首屏只问「在哪里使用 minibot？」。两个入口都直接可见。首次打开不启动数据库、不扫描目录、不申请通知或磁盘权限。
- 本机路径依次显示「准备个人空间」「连接工作环境」「选择模型」。沿用 Web 的提供方登录和默认模型设置，允许稍后设置并浏览历史。无模型时在输入区给出「接入模型」，不提交注定失败的任务。
- 团队路径先展示地址和校验结果，再加载该站的登录页。站点尚未初始化时提示联系部署者。登录后不强制进入配对教程，不把 Mac 登记成团队工作环境。
- 窗口左上方的可信区域始终显示当前空间、团队域名或「这台 Mac」，以及「本机访问」状态。空间菜单支持切换、添加团队、管理访问、退出团队账号。业务区沿用 Web 侧栏和对话页。
- 一个 macOS 用户默认一个个人空间，可添加多个团队。再次打开恢复上次空间。已启用的个人空间默认随应用启动，确保用户上次停在团队时本机例行任务也有调度。可在设置关闭，届时明确提示「打开个人空间后才会运行」。
- 切换空间只切换视图。个人 Bot 和团队同名 Bot 分别保存历史。切换前保留当前页面和草稿，切换后不能把旧页面的附件、剪贴板内容或设备授权自动带过去。

### 同一个 Bot 怎么换模型

沿用 [Bot 设置](../../apps/server/src/features/bots/bots.service.ts) 和 [任务派发](../../apps/server/src/features/chats/dispatch.service.ts)。由所在空间的 Server 维护提供方、凭证和可选模型。工作环境中的 [Pi](../../apps/runner/src/jobs/pi.ts) 用任务令牌请求该 Server 的 `/llm`。桌面主进程不维护模型列表，也不读取用户机器上的第三方客户端凭证。

例如，先用模型 A 汇总表格，任务结束后在同一 Bot 的设置中改为模型 B，再要求它检查结果。保留 Bot、对话、记忆和工作区。已开始的任务使用原选择。共享 Bot 的设置变更会影响其他成员和后续例行任务，保存前提示影响范围。目标模型变化后遵守服务端已有的设备撤权规则，不能沿用旧审批。首版不新增逐条消息覆盖模型的协议。

## 2. 一个应用如何托管两种空间

采用 **Electron + 现有 React Web**。首版选择 Electron，主要为了在同一个签名应用内使用现有 Node 运行时接口、按空间分隔网页会话，并复用 Server 托管的 Web。代价是安装包和每个常驻视图的内存开销。先做真正的 Mac 安装包来衡量这两项。

```text
minibot.app
  Electron 主进程
    ├─ 本地界面     首屏、空间菜单、目录选择、确认、错误恢复
    ├─ 业务视图     当前 Server 提供的 Web，使用同源 /api 和 /ws
    ├─ 个人空间     按需启动
    │   ├─ Server                 PGlite、附件、账号、模型、调度
    │   └─ Workspace Runner       /ws/runner、Pi、Bot 工作区
    └─ 本机访问     用户启用时启动
        └─ Device Runner          /ws/device、指定目录、授权动作

团队空间
  业务视图 ─── HTTPS / WSS ─── 团队 Server ─── 团队的 Workspace Runner
  Device Runner ── 可选 ──────┘
```

三条连接已有独立的[握手与鉴权](../../apps/server/src/core/ws/sockets.ts)。设备不接收完整任务。任何 Server、Runner 都不能直接调用桌面窗口的原生接口。

### 窗口与会话

1. 用一个 [BaseWindow](https://www.electronjs.org/docs/latest/api/base-window) 容纳两个 `WebContentsView`。可信视图从打包的 `minibot-app://shell/` 加载，只承载首屏、顶部栏及本机确认。其下的业务视图加载该空间的根地址。确认时主进程隐藏业务视图，防止网页覆盖确认界面。切回时重新布局。
2. 本地壳与业务页面使用不同的 [Electron Session](https://www.electronjs.org/docs/latest/api/session)。每个空间固定一个随机 `spaceId` 和 `persist:space-<id>` 分区。同一站点的不同账号使用不同空间。第一次登录后绑定成员 ID，不能用显示名识别账号。改站点必须新建空间。
3. 保留当前业务视图。切走时可暂存最近使用的视图，另一个有未保存草稿时先确认。回收前只记录本站相对路由，销毁时显式调用 `webContents.close()`。关闭窗口可隐藏视图，移除空间须清除对应分区的 Cookie、存储、缓存、通知和下载记录，不删除用户另存的文件。
4. [网页 API](../../apps/web/src/lib/api.ts) 和[实时连接](../../apps/web/src/lib/live/live.ts) 继续使用当前站点。桌面端不代理聊天请求。团队网页跟随团队 Server 版本，个人网页随安装包构建。

### 谁可以调用 Mac

所有渲染进程开启 `sandbox` 和 `contextIsolation`，关闭 `nodeIntegration`。**两个空间的业务页面都没有 preload**。只有本地壳能通过 `contextBridge` 调用固定方法。按 [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security) 限制协议资源、CSP、导航、新窗口、权限请求和 IPC 来源。拒绝子框架及来自非本地壳的 IPC。

| 本地壳调用，均为拟新增 | 主进程做什么 |
| --- | --- |
| `spaces.openLocal()`、`spaces.addTeam(origin)`、`spaces.select(id)` | 创建或查找已保存的配置，视图只能使用校验后的地址 |
| `access.pickDirectory(spaceId)` | 打开系统选择器，保存真实路径，返回一次性选择标识和展示路径 |
| `access.prepare(spaceId, selectionId, capabilities)` | 预检目录、核对登录成员、申请配对，返回确认编号及摘要 |
| `access.confirm(id)`、`access.cancel(id)` | 消费一次性确认，过期、切换空间、变更身份或策略后拒绝 |
| `access.pause(spaceId)`、`access.resume(spaceId)`、`access.revoke(spaceId)` | 分别停止、重新核验再连接、撤销设备 |
| `runtime.status()`、`runtime.retry(spaceId)` | 展示各进程状态及可恢复的错误。重试只针对选定空间 |

主进程按发送视图、顶层 frame、精确来源和当前空间检查权限，用 zod 校验参数和子进程消息。界面只拿展示信息和短期标识。禁止透传 `ipcRenderer`、任意路径读写、任意 URL 请求、启动命令或导出 Cookie。外部链接经确认送到系统浏览器，只放行允许的协议，提供方 OAuth 使用现有网页登录流程。下载由用户指定保存位置，不自动执行。

## 3. 个人空间怎样启动

### 进程所有权

应用先调用 [`app.requestSingleInstanceLock()`](https://www.electronjs.org/docs/latest/api/app)。再次启动聚焦原窗口。应用就绪后主进程用 [`utilityProcess.fork`](https://www.electronjs.org/docs/latest/api/utility-process) 启动固定的三个入口，分别运行 Server、工作环境、设备。每个入口只导入自己需要的包。用私有消息通道传启动信息，每次启动分配新的 `generation`，丢弃上一次启动迟到的事件。

现有 [Server 入口](../../apps/server/src/main.ts) 读环境变量、监听、派生主机 Runner 并处理退出。将公共生命周期从 CLI 中提取。命令行版本继续由 Server 入口管理主机 Runner，桌面版统一由 Electron 主进程管理，避免重复派生和通过 `process.execPath` 再次启动应用。

| 拟新增的包导出 | 启动返回的句柄 | 负责的资源 |
| --- | --- | --- |
| `@minibot/server/runtime` 的 `startServer(options)` | `origin`、`activate()`、`drain()`、`close()` | HTTP、WS、数据库、调度、清理定时器、MCP、模型凭证刷新 |
| `@minibot/runner/workspace` 的 `startWorkspace(options)` | `ready`、`stop()`、`closed` | 机器身份、Pi、任务恢复、连接和子进程 |
| `@minibot/runner/device` 的 `startDevice(options)` | `ready`、`stop()`、`revoke()`、`closed` | 单个站点的设备身份、策略、收据和连接 |

这些句柄只在子进程内使用。主进程收到 `listening`、`ready`、`failed`、`stopped` 等消息。`close/stop` 幂等，启动中取消也释放已取得的资源。CLI 负责解析参数、终端交互、信号和退出码。把 [连接层](../../apps/runner/src/connection/connection.ts) 中的退出和重连改为可取消的生命周期，由调用入口决定是否退出。

### 从点击到可以发消息

1. 主进程取得个人空间配置，Server 进程取得数据目录的独占锁，检查剩余空间、版本和升级备份。打开本地库、迁移、加载设置和模型，保留 `Database.close`。异常退出留下锁时先核实原进程已结束，不能双写。
2. 使用 Node HTTP Server 在 `127.0.0.1` 独占监听。首次端口给 `0`，直接读取已监听 socket 的实际端口，原子保存。后续优先复用。监听初期只回复未就绪，禁止升级 WS。拿到真实 `origin` 后传给 [`assemble`](../../apps/server/src/app.ts) 的 `serverUrl` 和 `fallbackUrl`，再安装正式处理器。不要先找空端口再释放重绑。
3. 个人配置只允许本机访问。拒绝不符的 Host、浏览器 Origin、代理转发头及跨站写请求。`/ws` 验证精确网页来源和会话。两个 Runner 走已有无浏览器 Origin 的握手和独立身份。关闭公开注册、密码登录、邀请、额外工作环境登记、外部分享和公网 webhook 等入口，在服务端禁用，网页同步隐藏。
4. 用个人库内的 `localOwnerId` 标识本机用户。首次通过内部服务复用[首个账号的事务锁与建号逻辑](../../apps/server/src/features/account/account.service.ts)，在同一事务写入成员和归属记录。沿用成员表时由 Server 生成内部邮箱和随机不可交互口令。重开只查原成员。已有数据却缺少归属记录时进入恢复界面。调用现有 `account.openSession`，只通过私有通道交给主进程写入本机分区的 HttpOnly 会话 Cookie，页面照常访问 `/api/session`。不把令牌放进启动 URL 或日志。
5. 完成设备、运行记录和文档恢复。Server 通过私有通道报告监听地址，并交付本次启动的主机登记密钥。主进程启动 [Workspace Runner](../../apps/runner/src/workspace-main.ts)，只传允许的环境变量，首次用主机密钥登记，以后复用 `machine.json`。待 Server 确认主机在线，调用已有 [`hostBot.ensure()`](../../apps/server/src/features/bots/host-bot.service.ts)，开启定时调度、连接和清理。恢复期不派发新任务。
6. 展示同源 Web。个人模式跳过创建账号，直接复用[设置模型的步骤](../../apps/web/src/pages/auth/setup.tsx)。建议沿用已有首个 Bot「团队助手」，在个人模式创建时命名为「我的助手」，不要按显示名查找或重复创建。工作环境若启动失败，仍可查看历史和修改设置，暂停派发并显示修复入口。

**端口与身份分开管理。** 当前[任务恢复目录](../../apps/runner/src/jobs/recovery.ts) 由 URL 和机器 ID 计算，[设备身份](../../apps/runner/src/device/main.ts) 也校验完整 origin。桌面本机的恢复目录改用 `spaceId + instanceId + machineId`，前两项随个人库持久化，团队与 CLI 继续按原站点隔离。若已保存的端口被占，停止打开本机视图，提供「重试」或「改用新端口」。后者需确认，停旧进程，换端口并重建本机会话，告知旧站点的网页草稿可能无法带过来。旧设备保持暂停，在个人库撤销旧绑定后再配对，绝不篡改 `identity.origin`。本机视图只信本次子进程报告的地址，监控子进程退出，立即阻断旧地址请求、停止关联 Runner 并清除失效会话。

## 4. 连接团队和本机授权

### 登录即可聊天

只接受规范化的 HTTPS 站点根地址，拒绝账号、路径、查询和片段。验证系统证书，禁止降级、跨站重定向和远程网页访问本机服务。`GET /api/health` 仅判断服务是否响应，`GET /api/session` 判断登录状态。身份和会话以用户选定的 Server 为准。首次连接显示完整域名，团队名称只能作辅助信息。

团队模式不要求安装新版桌面专用后端。配对接口缺失、返回站点与当前地址不符、设备握手返回 `upgrade` 时只禁用本机访问，给出升级或修正 `MINIBOT_URL` 的提示。协议值引用 `@minibot/protocol` 的 `PROTOCOL_VERSION`，不在桌面端再写一个常量。

### 不打开终端的一次配对

**授权接入设备、允许某项操作、同意把结果交给某个 Bot 是不同的决定。** 两种空间复用同一条流程。首版建议每个空间绑定一个目录，一台 Mac 同时只向一个空间开放设备。切换到其他空间前提示并暂停旧连接，切回后需手动恢复。工作环境本身不受影响。

1. 用户在可信菜单点击「允许 Bot 使用本机目录」。提示只接入自己信任的 Server。可新建专用目录，例如 `~/minibot-sales`，或选择已有目录。首版默认所有能力关闭，建议用户先勾「读取文件」。不请求完全磁盘访问权限。
2. Device Runner 调用 [`devicePaths`、`checkDeviceStatePath`、`createDevicePolicy`](../../apps/runner/src/device/policy.ts)，复核真实路径、所有者、ACL、目录身份、支持的动作和系统执行器。预检失败时解释原因并允许重选。确认前提示 Server 会收到设备名称、根目录绝对路径和能力清单。
3. 用户选择「继续配对」后，主进程通过该分区的 [`session.fetch`](https://www.electronjs.org/docs/latest/api/session) 带现有会话调用 `GET /api/session` 和 [`POST /api/devices/pair`](../../apps/server/src/features/devices/devices.routes.ts)。验证成员、响应字段、过期时间和 `serverUrl === space.origin`。五分钟一次性码只经私有通道交给指定 Device Runner，禁止复制到剪贴板、命令行、渲染层或日志。
4. Runner 连接 `/ws/device`，发起已有握手。收到 `device.owner` 后，主进程核对成员 ID，并在本机窗口显示站点、所有者姓名与 ID、目录和能力。明确说明文件可能进入指定 Bot 工作区、发送给模型，回复和交付对团队可见。用户确认后再次校验会话、配置版本和选择标识。取消、超时或身份变化就断开，等待新的配对。收到 `device.welcome` 并安全写入身份后才显示「已连接」。
5. 之后的请求继续走现有 [Web 审批](../../apps/web/src/views/devices/index.tsx) 和 Server 的预检、审批、执行、收据流程。网页可收紧范围。扩大能力或换目录必须回到 Mac 重新选择、确认并更新策略。一次性授权和持续授权沿用现有服务端规则。对结果未知的写操作只提示用户核查，不自动重发。

| 用户动作 | 立即生效的行为 | 后续处理 |
| --- | --- | --- |
| 暂停本机访问 | 停止接收操作并断开设备连接 | 保留绑定，恢复时复核站点、成员和目录身份 |
| 团队退出登录、成员变化 | 停止设备和待确认流程，失效旧视图 | 监听会话 Cookie 变化，定期及重连前复核 `/api/session`。无法确认身份时保持暂停 |
| 解除配对 | 本地先禁止执行并写撤销标记 | 通过原站点撤销，收到确认后才显示「已解除」。离线显示「已停用，待服务器确认」 |
| 从 Mac 移除团队 | 停设备，发起撤销，清除本地网页数据 | 未确认的撤销保留最少必要记录，支持重试。团队数据保留 |

使用[已有能力](../deploy.md#48-设备配对和撤销)的上限。读取单个普通文件、新建、替换、删除、磁盘容量和少量固定命令分开授权。比如 `read` 不包含修改，也不允许遍历整台电脑。普通附件可直接在聊天里上传一次，不必开启设备。

## 5. 数据目录、升级与恢复

下列目录为建议值。用 `app.getPath("userData")` 和系统用户目录拼接。空间 ID 与设备槽位 ID 由本地生成，禁止使用远端传入的名称拼路径。

```text
~/Library/Application Support/minibot/
  spaces.json                    空间 ID、类型、固定地址、最近空间、启动偏好
  spaces/<spaceId>/              仅个人空间拥有以下业务目录
    db/                          PGlite 数据和实例标识
    host/pi/                     模型配置与凭证
    host/files/                  附件、交付文件
    workspace/machine.json       主机工作环境身份
    workspace/bots/              各 Bot 的工作区、会话和本机文件
    workspace/job-recovery/      中断任务的恢复记录
    backups/                     升级前的完整快照，单独限权
  Partitions/                    由 Electron 管理，各空间分别持久化

~/.minibot-desktop-devices/<slotId>/
  设备身份、撤销标记、操作收据

~/minibot-sales/                 用户明确选定的专用操作目录示例
```

**设备身份要单独放。** 现有 [`protectedPaths()`](../../apps/runner/src/device/policy.ts) 会拒绝身份目录或操作目录与整个 `~/Library` 重叠。保留这个限制，将设备状态放在独立的隐藏目录。桌面还应将所有设备槽位的共同父目录、CLI 的 `~/.minibot-device` 加进操作根目录的禁选范围，防止把 A 的身份目录授权给 B。此检查只针对用户选择的操作根目录，不能让自己的槽位也无法启动。

Server 和工作环境分别把 `MINIBOT_HOME` 设为 `host/` 和 `workspace/`。设备只指定自己的 `MINIBOT_DEVICE_HOME`。必须在导入读取路径的模块前设置好进程环境。复用[主机变量白名单](../../apps/server/src/features/machines/host-runner.ts)，清除代理注入、调试参数、第三方 Pi 目录和外部密钥。桌面不复用 CLI 的 `~/.minibot`。目录权限 `0700`，身份与凭证文件 `0600`，拒绝不可信的路径替换。不同目录仍由同一 macOS 账号持有，不能把分目录描述成系统级用户隔离。

`spaces.json` 不保存密码、Cookie 或模型密钥。新增的桌面长期秘密用 [`safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage) 保护，钥匙串不可用时请求重新解锁。现有 Pi 的 `auth.json` 和 Runner 身份文件继续由原模块管理，仍需限制文件和备份权限。诊断包默认只含版本、匿名空间标识、进程状态、事件时间和错误码。

### 个人数据库

首选 [PGlite Node 文件系统](https://pglite.dev/docs/filesystems) 和 [Drizzle PGlite 驱动](https://orm.drizzle.team/docs/connect-pglite)。只有个人 Server 打开库。团队和 CLI 继续用 PostgreSQL。PGlite 工厂从桌面专用入口注入，避免 CLI 静态引用 WASM。两种驱动使用同一份 schema 和迁移。

- [现有数据库类型](../../apps/server/src/core/db/client.ts) 绑定了 postgres.js。提取两个驱动都能满足的查询、事务与关库接口，单独适配原生结果行、时间、约束错误和 `bytea`。例如[未读查询](../../apps/server/src/features/chats/reads.repository.ts) 需要统一行数组，文件头要保持 Buffer 的编码行为。
- 按 PGlite 的[单连接限制](https://pglite.dev/docs/multi-tab-worker)设计。事务内只用 `tx`，不等待模型响应、上传、审批或外部网络。数据库繁忙时先保证对话和任务状态落盘。
- [旧实验](12-desktop-and-agents.md#6-已核对的范围)仅覆盖到 `0014`。现有工作树还有之后的迁移。立项先在打包环境确认发布时的全部迁移、并发派发、二进制往返、异常退出和恢复。若无法保证正确性或响应时间，保留同一工厂接口，改用随包签名的私有 PostgreSQL，仍由应用管理。首版只发布一种本机驱动。

### 升级失败怎么办

升级前关闭写入、停止 Runner、刷盘并关闭库。按同一时间点备份数据库、`host`、`workspace`、实例 ID 及版本清单，排除备份目录本身。保留原目录直到迁移和重开成功。跨数据库主版本优先做逻辑导出并在新目录恢复。失败时显示可恢复版本，拒绝旧程序直接打开新格式。预留「仅连接团队」入口。

还原本机数据不还原浏览器登录、设备私钥、有效审批或待执行命令。恢复后清理原登录会话，失效历史设备绑定、持续授权及未决操作，再请求用户重新配对。不能把旧库的授权状态覆盖到正在使用的 Mac。用户彻底删除个人空间需单独确认，默认只提供停止和备份。

## 6. Mac 关窗、合盖与退出

| 事件 | 应用行为 | 用户看到什么 |
| --- | --- | --- |
| 红色关窗按钮、⌘W | 隐藏窗口，保留已开启的后台服务。点击 Dock 或菜单栏恢复 | 首次提示「minibot 仍在菜单栏运行」，列出还在工作的空间和已开放的目录 |
| ⌘Q、菜单栏退出 | 有本机运行任务或设备操作时提供「继续运行」「停止并退出」 | 列出受影响的本机任务，团队主机上的独立任务继续 |
| 锁屏、休眠 | 停止新设备操作，挂起授权确认。休眠时不承诺调度，不主动阻止系统睡眠 | 锁屏期间不展示文件路径、命令或消息正文 |
| 解锁、唤醒 | [`powerMonitor`](https://www.electronjs.org/docs/latest/api/power-monitor) 触发网络、会话、目录身份和运行状态复核。未确认的设备保持暂停 | 展示断开和错过的任务，允许查看记录或手动重试 |
| 团队断网 | Web 按现有策略重连，设备不能确认身份时暂停。个人服务不受影响 | 标明哪个团队离线，不把同一消息转发给个人 Bot |
| 工作环境异常退出 | 暂停新任务，有限次数退避重启。身份、协议错误或退出码 78 停止重试 | 历史仍可看，可打开诊断或恢复原目录 |
| Server 异常退出 | 先断开关联设备和工作环境。确认旧进程退出并释放库锁后再恢复 | 原任务按服务端恢复结果展示。团队窗口仍可用 |

**安全退出顺序**为停止新派发和调度 → 停设备并取消未决操作 → 等工作环境结束或按用户选择停止任务 → 保存回执和待写记忆 → 关连接、WS、HTTP、定时器并等待模型凭证写完 → 关库并释放锁 → 退出。子进程失去父进程时也应停止接单并收尾。强制结束后下次按现有恢复逻辑核对中断记录。不能保证任务自动续跑或补发，尤其不能重复执行文件修改和外部调用。

**菜单栏**保留「打开 minibot」「切换空间」「暂停本机访问」「本机服务状态」「退出」。首版后台范围止于应用进程，登录项默认关闭，不安装独立系统服务。系统通知沿用[现有 Web 通知](../../apps/web/src/lib/notify/use-notifications.ts)，用户开启后只允许指定分区和来源发出。仅承诺保留视图的通知，点击时校验原空间与成员。Mac 的连接故障由主进程提示，避免同一条消息重复提醒。

## 7. 代码落点与发布顺序

下列目录和接口为实施建议，当前仓库尚未新增桌面应用。

```text
apps/desktop/
  src/main/          单实例、应用菜单、窗口、导航和权限策略
  src/shell/         可信首屏、空间栏、配对确认和恢复页
  src/preload/       只暴露第 2 节的方法
  src/spaces/        注册表、分区、成员校验和空间切换
  src/runtime/       子进程管理、就绪状态、退出和升级备份
  src/device/        目录选择、设备槽位、配对与撤销
  src/workers/       server、workspace、device 三个固定入口
  src/contracts/     主进程、可信壳与子进程之间的 zod schema
  forge.config.ts    macOS 打包、签名、公证与 DMG
```

| 现有模块 | 最小改动 |
| --- | --- |
| [Server 入口](../../apps/server/src/main.ts)、[业务装配](../../apps/server/src/app.ts) | 抽出无命令行副作用的生命周期，注入不同数据库工厂和个人空间策略。保留现有 CLI 部署流程 |
| [账号](../../apps/server/src/features/account/account.service.ts)、[数据库](../../apps/server/src/core/db/client.ts) | 增加本机实例与所有者的持久绑定、个人会话初始化、PGlite 适配和迁移恢复。只有 Server 连接数据库 |
| [工作环境入口](../../apps/runner/src/workspace-main.ts)、[设备入口](../../apps/runner/src/device/main.ts) | 拆出可启动和停止的函数，配对输入与确认改为回调。CLI 继续使用 stdin 和原命令 |
| [Web 登录分流](../../apps/web/src/pages/auth/gate.tsx)、[设备页](../../apps/web/src/views/devices/index.tsx) | 个人模式跳过注册，复用模型设置，隐藏无效入口。团队已有网页可以原样运行 |
| [协议](../../packages/protocol/src/api/devices.ts) | 原有设备和任务消息照用。新增的 Web 字段只表达个人部署模式和可用功能，缺省按团队处理。桌面内部 IPC 不加入网络协议 |
| [CLI 构建](../../apps/cli/tsdown.config.ts) | 复用 Web、迁移、内置技能和 Pi 依赖清单。桌面独立出包，保持 npm CLI 不依赖 Electron |

新增 workspace 包带 `version`。跨包通过包名的 `exports` 引用，Server 与 Runner 仍只用协议通信。实际落代码时同步 [PRD 6.1](../prd/v1-prd.md)、安装说明、依赖打包清单和迁移，不提前把设计写成已支持的命令。

### 安装包

- 首版按 **macOS 直接下载的 DMG** 设计。先用 Apple Silicon 打通完整路径。Intel Mac 使用同一工程独立构建和验收。最低系统版本以所选 Electron 和实际文件执行器共同满足的范围为准，不能从可启动窗口推断工具可用。
- 构建 Web 后分别构建桌面入口及三个 worker。用 `process.resourcesPath` 定位随包的只读资源，保证 Web、迁移 SQL、PGlite 的 WASM 和数据文件、Pi 运行依赖及内置技能均可访问。需要真实路径的文件放在 ASAR 外，所有可写内容进入用户目录。锁定 Electron 版本并核对其内置 Node 与项目和 Pi 的兼容性。
- 使用 [Electron Forge 签名流程](https://www.electronjs.org/docs/latest/tutorial/code-signing)，为应用和内嵌可执行文件配置 Developer ID 签名及 Hardened Runtime，按 [Apple 公证流程](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) 对分发物公证并附加票据。首版支持用户下载新版、退出并替换应用，保留数据目录。自动更新和 Mac App Store 分发另行规划。
- macOS 实际可用能力以进程自检为准。[工作区命令](../../apps/runner/src/tools/bash.ts)直接执行，[Office](../../apps/runner/src/runtime/isolation.ts) 依赖 `sandbox-exec` 和 Perl，[设备](../../apps/runner/src/device/process.ts) 依赖系统 Ruby、Fiddle，命令还需要 Seatbelt。网页沙箱与工具进程隔离各自验证。系统权限被拒或隔离不可用时关闭对应能力，保留可用功能。

### 开发顺序与验收标准

| 顺序 | 交付 | 通过条件 |
| --- | --- | --- |
| 0 · 风险验证 | 最小签名包内启动一个 Server 和一个工作环境 | 干净 Mac 不装开发工具，能读写和重开个人库、加载 Pi，并核实实际可用的隔离能力。数据库方案在这一步定案 |
| 1 · 团队入口 | 主窗口、受信界面、分区和团队登录 | 只连团队时本机没有数据库或 Runner。两个团队来回切换无串号，恶意页面不能调本机接口 |
| 2 · 本机入口 | 生命周期、个人身份、首个 Bot、模型设置和升级恢复 | 无终端完成首聊。重启保留历史、工作区和身份。同一 Bot 换模型后可继续。端口冲突、迁移失败可恢复 |
| 3 · 本机访问 | 两种空间共用的可选设备配对 | 取消无权限，批准后只能在所选范围操作。换账号、撤权、断网、根目录被替换时都停止旧授权 |
| 4 · Mac 发布 | 菜单栏、通知、睡眠与退出、签名 DMG | 关窗任务继续，完全退出无残留服务，合盖后团队独立任务照常。强制退出不会自动重放副作用。覆盖升级和还原各走一遍 |

以上五步是原有双模式方案的验收设想。

</details>
