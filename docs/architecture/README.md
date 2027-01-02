# 架构图

**当前运行架构** · [简体中文](runtime.md) · [English](runtime.en.md) · [本地交互版](runtime.html)

**模块关系总图** · [SVG](minibot-architecture.svg) · [PNG](minibot-architecture.png) · 从 Server 派发任务到 Pi Durable 调用工具，查看 Skills、MCP、设备和数据存储之间的关系。

**Server 模块图** · [SVG](server-modules.svg) · 看请求从哪个入口进来，`features/` 里的功能怎样经 `chats` 和 `hub` 下发任务，以及 `core/` 各模块连接哪些外部依赖。写法和分层见[代码结构](../architecture.md#3-server)。

| 想了解什么 | 中文图 | English |
|---|---|---|
| 客户端、Server 和两类 Runner 如何连接 | [系统总览](runtime/overview.svg) | [Overview](runtime/overview.en.svg) |
| 在群里点名两个 Bot 后，谁调用模型 | [群聊与模型](runtime/chat.svg) | [Chat and models](runtime/chat.en.svg) |
| 从个人电脑读取文件时，谁批准、谁拿到副本 | [设备授权](runtime/device.svg) | [Device access](runtime/device.en.svg) |
| 工作文件、记忆和检查点存在哪里 | [数据与恢复](runtime/recovery.svg) | [Data and recovery](runtime/recovery.en.svg) |

GitHub 上可直接查看 SVG。克隆仓库后打开 `runtime.html`，可离线切换四张图和两种语言。

## 模块设计与历史方案

用浏览器直接打开 HTML 即可查看。09 至 17 支持浅色和深色，部分早期图依赖 T3 主题变量。

macOS 当前实现见 [16 的单团队客户端方案](16-macos-desktop.md)。12 和 13 保留早期的多引擎设计，当前沿用团队 Server 和 Pi 管理模型。

| 文件 | 内容 | 状态 |
|---|---|---|
| [20-group-chat.md](20-group-chat.md) | 从群成员、点名、引用和自动接话到 Bot 公开协作与回报。[P0 与后续设计](../prd/next.md) | 当前实现，协议 8 |
| [18-distributed-devices.md](18-distributed-devices.md) | 多个 Bot 按需请求设备操作，桌面端接入本机，Browser Use 在指定电脑执行 | 当前实现，协议 8 |
| [17-runner-capabilities.html](17-runner-capabilities.html) | 切换 Browser Use、Office 和设备端 Computer Use，查看正常执行、缺少组件、权限受限和任务中断时的调用顺序。[实现、授权与恢复规则](17-runner-capabilities.md) | 协议 5 的交互示例 |
| [15-im-gateway.html](15-im-gateway.html) | 模拟跨平台插话、群内话题、重试和例行任务投递，点模块查看职责。详见[接入设计与平台清单](15-im-gateway.md) | 消息网关 |
| [10-skill-arch.html](10-skill-arch.html) | 2026-12-26 的程序架构。展示内置技能、按需参考文件和成员技能的加载方式，可展开查看报名汇总报告的执行流程 | 技能架构 |
| [11-minibot-doc.html](11-minibot-doc.html) | Minibot Doc 独立包的模块边界、任务更新、组件联动和跨应用复用。点击「通过后开放」可模拟 Bot 接收指令并回写进度。实际接口见[架构说明](11-minibot-doc.md)和[独立接入示例](../../packages/doc/README.md) | 交互原型，正式阅读器在 `/design/docs/launch` |
| [12-desktop-and-agents.html](12-desktop-and-agents.html) | 切换本机与团队模式，查看同一个 Bot 在 API 模型、Codex 和 Claude Code 之间交接工作。[实现方案和验证记录](12-desktop-and-agents.md) | 设计草案，交互示例使用模拟数据 |
| [13-desktop-refactor.html](13-desktop-refactor.html) | 对照桌面启动和消息执行两条流程，点选模块查看现状、拆分方式和验收条件。[目录、接口与迁移顺序](13-desktop-refactor.md) | 工程设计草案 |
| [14-bot-host.html](14-bot-host.html) | 模拟合盖、切换主机和数据源，判断日报能否准时更新。[常在线主机、持久工作区和个人设备的职责](14-bot-host.md) | 从零设计的建议，交互示例使用模拟数据 |
| [16-macos-desktop.md](16-macos-desktop.md) | macOS 客户端连接已有团队，按需启用本机设备。[早期双模式原型](16-macos-desktop.html)保留供参考 | 单团队客户端已实现 |
| [09-current-arch.html](09-current-arch.html) | 按 2026-12-23 的代码画：网页、server、runner 和外部服务之间怎么通信，各个包和 server 内部的依赖方向。自带浅色和深色，不依赖 T3 主题变量 | 通信和包依赖 |
| [08-v1-summary.html](08-v1-summary.html) | 一页总览：系统结构、已定的设计、按里程碑拆开的开发 todo、还没定的问题 | 早期方案，仅供参考 |
| [04-v1-mvp-arch.html](04-v1-mvp-arch.html) | v1 最初的方案，每台机器一个 Runner、多个 Bot，Runner 内嵌 Pi，配套 [PRD](../prd/v1-prd.md) | 历史方案，现状见[运行架构](runtime.md) |
| [05-v1-ui.html](05-v1-ui.html) | v1 界面示意（以 Bot 为核心）：Bot 页的对话、例行任务、设置，群聊，机器页 | 早期方案，仅供参考 |
| [06-v1-flows.html](06-v1-flows.html) | v1 流程：一次任务、例行任务的定时触发与 webhook 触发、靠操作日志回滚 | 早期方案，仅供参考 |
| [07-v1-data-deploy.html](07-v1-data-deploy.html) | v1 部署拓扑与数据放在哪（server 的 9 张表、机器本地目录） | 早期方案，仅供参考 |
| [08-v1-design.html](08-v1-design.html) | v1 设计规范的效果图：按 [DESIGN.md](../../DESIGN.md) 的 token 画的 Bot 页、例行任务、群聊、机器页、弹窗和组件，自带浅色和深色，不依赖 T3 主题变量 | 早期方案，仅供参考 |
| [03-team-pi-kernel-arch.html](03-team-pi-kernel-arch.html) | 团队版通用 Bot 平台：角色 Bot、调度器、kernel 子进程 | 历史，与当前方案不一致 |
| [02-team-arch.html](02-team-arch.html) | 团队版：控制面 / 执行节点分离，含审批与沙箱 | 历史 |
| [01-personal-arch.html](01-personal-arch.html) | 个人版 GrokBot：个人云电脑 | 历史 |

## 早期方案的关键决定（04）

- 定位：微小企业的机器运维与巡检。所有成员都被信任，不做安全隔离和权限控制。
- 网络：server 可以在办公室，也可以在云主机上；机器只需要能主动连上 server；模型接口只有 server 需要访问。
- Bot 固定住在某一台机器上，机器只是接入的节点，加入时不带 Bot；Bot 是建在机器上的应用，由成员新建和删除，一台机器可以有多个，也可以没有；没有调度器。
- runner 是每台机器上的一个常驻进程，进程内直接嵌入 pi SDK；任务并发执行，不排队。
- 主机 Bot：server 启动时自动在本机拉起一个 runner，首次安装时在这台机器上建一个普通 Bot（只建一次，可以删除），装好就能对话，不用先加机器。
- 不设计操作护栏：runner 自动把每条命令和文件改动记进每个 Bot 自己的操作日志（`~/.minibot/bots/<bot>/oplog.jsonl`）；不限制访问，其他 Bot 需要时自己去看，出问题由 Bot 读日志回滚。
- 全部只用 Node：一个 npm 包（`minibot server` / `minibot runner`）。官方支持最简单的 npm 安装；用户也可以从源码运行，或自己打包成 Docker 镜像（官方不提供镜像）；数据库只用 PostgreSQL 16+，文档说明如何安装。
- 界面以 Bot 为核心：每个 Bot 有自己的页面（对话、例行任务、设置）；群聊用于多个 Bot 一起干活；机器单独一页。
- 例行任务对齐 GrokBot 的 routine：属于一个 Bot，一段指令加触发方式（定时、webhook），只能由 Bot 用工具创建；触发时就是在对话里发一条消息唤醒它。
- 数据分层：server 存对话、团队记忆、台账副本；机器本地存 pi 会话文件（即完整工作日志）、操作日志和机器台账 `~/.minibot/ledger.md`。
- 模型：配置只在 server，登录和凭证直接用 pi 的那一套，在网页里完成（终端命令 `minibot auth login` 作为备用），pi 支持的 provider 和模型都能用；机器上的模型请求经 server 的 `/llm` 转发（类似 CPA），传的是 pi 自己的统一格式；每个 Bot 可以单独选模型，按 Bot 记用量。DeepSeek 只用于开发调试。
- 待验证（M0）：runner 内嵌 pi 后的任务执行、流式事件、插话、停止、同一线程续接会话、同一进程并发多个会话。
