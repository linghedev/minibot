# minibot

minibot 是面向小团队的通用 Bot 平台。团队成员可以直接和 Bot 对话，或在群聊里 @ 多个 Bot 分工完成任务。你可以让它起草文稿、分析表格、整理会议纪要，也可以用技能和连接（MCP）扩展它的能力。

Bot 是团队的成员：每个 Bot 只有一条对话，全团队共用、都看得见，上下文和记忆由它自己管，不用你去重开对话、清上下文、改记忆。它知道什么、会什么（记忆、技能、连接、例行任务）都只在对话里告诉它，由它自己去改；你可以在 Bot 详情和团队设置里随时查看。

安装 Server 和 PostgreSQL，配置模型后就可以和「团队助手」对话。每个 Bot 有自己的工作环境。用到另一台设备的文件或命令时，再接入设备。

已有团队的 Mac 用户可以直接使用 [minibot 桌面客户端](docs/deploy.md#macos-团队客户端)。首次填写管理员提供的 HTTPS 地址，登录后使用团队已有的 Bot 和对话。这台 Mac 无需部署 Server、数据库或 Runner。

> **安装前先确定谁能看到结果。** 所有成员共享对话、文件和 Bot。只把可信的人加入团队。
>
> - 设备默认仅自己可请求。在设备端限定根目录和操作，所有者在网页上核对路径、命令或写入内容，再决定是否授权。允许带回的文件会进入团队工作环境，内容可能交给模型处理。团队成员能看到回复和交付的成果。
> - 工作区文件和命令、设备操作目前需要支持隔离的 macOS 和非 root 账号。环境不支持时保留问答，关闭相应工具。Server、Runner 进程和部署者仍须可信。
> - webhook 链接本身就是凭证。拿到链接的人能触发例行任务。定时、立即触发和 webhook 各自需要设备所有者单独授权，只支持限定的只读操作。任务改版、改绑文档，或跟随团队时区的周期任务改了实际执行时区，都需要重新授权。
> - MCP 凭证和网页提供方的 API 密钥明文保存在数据库。保护数据库、备份、工作日志和 Server 数据目录。Server 提供 HTTP，跨机器使用[反向代理和 HTTPS](docs/deploy.md#6-放到公网反向代理加-https)。

## 用起来是什么样

左侧栏按最近活跃时间列出 Bot 和群聊。每行显示最近一条消息的摘要和时间，蓝点表示未读。可以按名称或消息正文搜索，点击结果跳回原消息。打开对话旁的「…」可以置顶、分组、隐藏或标为未读。这些偏好按账号保存在当前浏览器。点侧栏底部自己的头像或名字打开设置，在「账号与安全」里可以退出登录。

- **Bot 页**打开就是对话。新建只需名称，思考强度默认「高」。点顶栏的 Bot 查看详情、例行任务和资料库。需要更换工作环境时，进入 Bot 的「设置 → 高级设置」，核对受影响的例行任务后再确认。若提示「目标工作环境已离线，请刷新后重新选择」，原工作环境和授权保持不变。原文件和会话日志留在原环境。
- **群聊**可以限定 Bot 成员，设置默认负责人。输入 `@`，用方向键和回车选一个或多个 Bot。点名优先，其次是引用回复的原 Bot，最后才是负责人。负责人可以把子任务分给群内的其他 Bot。
- **设备页**可以配对、暂停和解绑设备，审批具体操作，查看记录和撤销持续授权。把设备设为团队共享，只会让同事能发起请求。只有所有者看得到确认卡上的完整参数。
- **[Minibot Doc](docs/minibot-doc.md)** 让 Bot 共同维护一份在线文档。可以让它汇报研发进度、画架构图，或把经营数据做成能点开明细的利润走势图。你可以在文档里筛选、填表、发起操作和查看回执。
- **资料库**收录团队文档、文件和图片。可以按文件名、说明或 Bot 名称搜索，预览、下载或跳回原消息。删除 Bot 后，交付的文档、文件和原署名仍然保留。你随消息发出的附件只留在对话里。
- **设置 → 模型提供方**可以查看已接入的提供方、接入方式和可用模型。点「添加提供方」，按名称或模型搜索，选中后点「下一步」。接入完成后，在模型旁点「设为默认」即可切换团队默认模型。
- **设置 → 团队**可以查看团队记忆、技能和连接。列表为空时，可以选一个 Bot，让它记住信息、安装技能或添加连接。在资料库里也可以让 Bot 生成第一份报告。例行任务页提供模板。这些操作先填好草稿，等你确认后再发。
- 在同一个标签页里切换 Bot、群聊或其他页面，回来时可以接着写草稿、查看附件和继续阅读。从消息或模板开始新操作时，发送成功或取消都会恢复原草稿。刷新页面或退出登录会清空这些临时状态。
- Bot 的回复会逐步显示。处理过程中可以发消息补充要求，按 Esc 不会中断回复。回复上方的「工作了 33 分 13 秒」显示本次任务的实际用时。时间旁有箭头时，点开可查看每一步的命令、输出和报错。任务失败时，点「查看原因」了解详情。
- 消息旁可以复制、引用回复。点「…」可以让 Bot 继续处理、创建例行任务、保存为技能或重新生成回复。点击引用可以查看原消息。
- 工作环境离线时，当前标签页保留草稿、附件和引用，恢复后手动发送。设备离线只影响对应步骤。遇到「结果未知」，请在设备上核实，避免重复写入或执行命令。
- 输入框可以附上文件（按钮、拖进对话区、粘贴截图），一条消息最多 10 个、单个 20 MB。Bot 交付的文件在回复里显示成一张卡片，文本、Markdown、图片可以直接预览。
- 在「设置」→「通用」里打开浏览器通知后，网页不在前台时，任务结束、有凭证卡片要填会弹一条系统通知（要用 HTTPS 或 localhost 打开网页）。

两个典型用法：

1. 把会议记录发给「团队助手」，告诉它「把会议里的决定和待办分开，列出每项待办的负责人和期限」。需要反复使用这个格式时，可以让它记住。
2. 对负责活动的 Bot 说「给我一个链接，收到报名表单时汇总报名人数」。把它返回的 webhook 链接填到表单系统里，有新报名时 Bot 就会在对话中更新统计。

技能、连接和报告也都是在对话里说：

- **用技能**。在对话开头输入 `/`，按名称或说明搜索，按回车选中，补充要求后再发送。试试「/grill-me 帮我梳理读书会的方案」或「/find-skills 找一条处理 PDF 的技能」。群聊可以先 `@团队助手` 再输入 `/`。
- **安装技能**。先检查 `SKILL.md` 和随附文件。可让 Bot 把工作区内的技能目录打包保存，选择团队共享或仅供当前 Bot 使用。工作区的命令不能联网拉取仓库。
- **添加连接**。让 Bot 连接受信任的 HTTPS MCP 服务。也可以连接内网和本机，`localhost` 指运行 Server 的机器。使用 `${secret:GITHUB_TOKEN}` 这样的占位符，成员在凭证卡片上填写令牌。Server 调用服务时再替换。服务返回的内容可能进入对话。
- **交一份报告**：「把这周的报名数据整理成一份报告给我。」Bot 把报告写成文件，用 `deliver` 交付，回复里只说结论，对话里出现一张可以预览和下载的文件卡片。

## 核心概念

| 概念        | 说明                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 工作环境    | Server 默认给每个 Bot 分配独立持久目录。主机 Runner 随 Server 启动。额外工作环境由部署者登记。                                                                                             |
| 设备        | 由所有者配对的电脑或服务器，只执行一次已获准的操作。设备不接收整段会话，也不负责运行 Bot。                                                                                                 |
| Bot         | 团队共用的助手，名称唯一，可以单独设置职责、模型、思考强度和头像。首次配置后会创建「团队助手」，删除后不再自动创建。                                                                       |
| 对话和群聊  | 每个 Bot 有一条自己的对话。群聊由成员新建，可以通过 @、引用或默认负责人派发。每个 Bot 在不同对话里分别保留上下文。                                                                         |
| 例行任务    | Bot 名下的自动任务：一段指令，加上定时（cron 或一次性的时间）和／或 webhook。**只能由 Bot 在对话里创建和修改**，网页上没有新建表单。每次触发用全新的会话，带上一次的结果。                 |
| 团队记忆    | 存在 server 上的一份 Markdown，所有 Bot 每次干活都会读到。由 Bot 用 `team_memory` 工具维护，可在「设置」→「团队」→「团队记忆」查看。                                                       |
| Bot 记忆    | 每个 Bot 一份，记这个 Bot 自己要长期记住的事。主本存在 server，跟着 Bot 走；干活时写到它所在机器的 `~/.minibot/bots/<botId>/memory.md`，由 Bot 自己改，有变化就报回 server。网页上只能看。 |
| 成果        | Bot 用 `doc` 维护的在线文档，或用 `deliver` 工具交给团队的文件（报告、导出的数据、脚本），存在 server 上，列在团队和对应 Bot 的资料库里。                                                  |
| 附件        | 成员主动发给团队的文件，运行时提供给该 Bot。模型支持图片时，截图还会以图片传给模型。                                                                                                       |
| 技能        | 一个带 `SKILL.md` 的文件夹，格式遵循 Agent Skills 的公开约定。分团队共享的和某个 Bot 自己的。只能由 Bot 在对话里安装和维护，存在 server 上，用到时才取到机器上。                           |
| 连接（MCP） | Bot 能调用的一个远程的外部服务（HTTPS MCP 服务）。分团队共享的和某个 Bot 自己的。只能由 Bot 在对话里添加和维护，由 server 去连、去调用；要的令牌由成员在对话里的凭证卡片上填。             |
| 资料库      | 从侧栏查看全团队的成果，从 Bot 页查看这个 Bot 交付的成果。                                                                                                                                 |

工作环境 Runner 将会话和压缩摘要保存在 `bots/<botId>/sessions/`，工作文件在 `bots/<botId>/workspace/`。请使用独立的非特权系统账号并限制目录访问。能直接登录该账号的人仍能读取它管理的本地数据。

## 快速开始

**本次源码为 0.4.0-rc.2，使用协议 5。** [工作环境与设备验收记录（协议 4）](docs/workspace-devices/verification.md)。升级前先运行[只读清单](docs/workspace-devices/pre-upgrade.sql)，停派、收尾并一起备份 PostgreSQL、Server 和每个 Runner 的完整数据目录。按[升级说明](docs/deploy.md#81-升级)一起更新。旧版 Runner 无法接入。恢复协议 4 或 5 的备份时先在[隔离库中撤销旧授权](docs/deploy.md#82-备份和恢复)。

需要 Node.js 22.19 或更新版本、pnpm 和 PostgreSQL 16 或更新版本。使用这份源码构建，按[部署说明](docs/deploy.md)为新安装准备空库，提前把连接串设为 `DATABASE_URL`。

```sh
pnpm install --frozen-lockfile
pnpm build
node apps/cli/dist/cli.mjs --version
node apps/cli/dist/cli.mjs server
```

以下命令中的 `minibot` 可替换为 `node apps/cli/dist/cli.mjs`。从 [GitHub 发布页](https://github.com/linghedev/minibot/releases) 安装时，核实 Server 与 Runner 标签一致且支持协议 5。安装 systemd 服务时使用专用普通账号。通过受保护的配置导出所需变量，安装提示中的 `sudo --preserve-env` 只传变量名。

看到 `server: http://localhost:3000…` 和 `runner 已连接：主机（…）` 后，用浏览器打开 `http://localhost:3000`：

1. 创建第一个账号（名字、邮箱、至少 8 位的密码）。
2. 搜索并选中一个模型提供方，点「接入」，填 API key 或用账号登录。
3. 选默认模型。完成后进入「团队助手」的对话，试试「帮我拟一份周会议程」。

server 那台机器的环境变量里已经有模型的 key（如 `OPENCODE_API_KEY`、`ANTHROPIC_API_KEY`），或者事先用 `minibot auth login` 存过凭证时，会跳过接入这一步，只选默认模型。

访问个人电脑时，在「设备 → 接入设备」生成一次性配对码。在目标 Mac 上用非 root 账号准备一个自己独占、权限为 `0700` 的目录，再执行页面命令。只在终端提示时输入配对码，核对站点、账号、目录和操作范围。详见[工作环境和设备](docs/deploy.md#4-工作环境和设备)。

需要额外工作环境时，部署者在 Server 和该 Runner 首次登记时配置相同的独立密钥 `MINIBOT_WORKSPACE_KEY`。旧 `MINIBOT_JOIN_KEY` 无法登记工作环境或配对设备。保留 `machine.json` 和其余本地数据，丢失凭证时从备份恢复。

### 按需安装工具

默认安装不下载 Python、浏览器、Office 引擎或桌面控制程序。用运行工作环境的账号，指定相同的 `MINIBOT_HOME`。例如需要编辑 Excel、Word 和 PowerPoint 文件时，先准备带 `venv` 的 Python 3，再执行

```sh
minibot runner components install office --python "$(command -v python3)"
minibot runner components enable office
minibot runner components status
minibot runner components doctor office
```

`status` 只看配置。`doctor office` 在 macOS 的隔离目录中创建并读回三种示例文件。另装并启用 `office-render` 可渲染、转换 PDF 和重算公式，两项都启用时自检会核对重算结果。用普通账号运行，自检通过后重启对应工作环境。主机 Runner 随 Server 重启。

[Browser Use](https://github.com/browser-use/browser-use) 单独安装 `browser`，需要本机 Chromium 和 Python 3.11+。工作环境浏览器默认可访问本机和内网，可设置 `MINIBOT_BROWSER_ORIGINS` 限定可访问的 HTTPS 站点。默认只开放浏览，使用每次任务独立的临时配置。

个人电脑使用可选的 **Minibot Computer Use**，无需另装 DSH 或提供 DeepSeek 密钥。完整功能需要 Apple 芯片和 macOS 14.2 或更新版本。使用带电脑组件的正式发行版时，由设备所有者在这台 Mac 的本机终端逐项执行。

```sh
minibot runner components install computer
minibot runner components enable computer
minibot runner components permissions computer
minibot runner components doctor computer
```

只有 `permissions computer` 会请求系统授权。请只给 Minibot Computer Use 开放辅助功能和屏幕录制。自检通过后，到「设备 → 接入设备 → 操作 Mac 应用」填写 1 到 5 个应用 Bundle ID，再生成配对码。每步都需在网页批准，并在 Mac 弹窗确认。获准的单个窗口截图会交给当前模型，回复和交付成果对团队可见。

本地开发包使用 `minibot runner components install computer --archive "$PWD/minibot-computer-use-darwin-arm64.zip"` 替换第一条命令。CLI 与 ZIP 必须来自同一次构建。源码编译和升级步骤见[电脑操作](docs/deploy.md#电脑操作)。

[安装、停用、移除和外部引擎配置](docs/deploy.md#410-可选组件) · [Runner 能力架构](docs/architecture/17-runner-capabilities.md) · [离线交互图](docs/architecture/17-runner-capabilities.html)

## 接入聊天软件

在 Bot 设置顶部点「接入聊天软件」，搜索平台并按提示授权。连接后在当前窗口或个人设置的「聊天账号」取一次性绑定码，私聊发给 Bot，再发「你好」验证收件。只收通知的平台跳过绑定。私聊内容和群里发给 Bot 的消息会进入团队可见的 Bot 对话。只接入可信的内部群。群聊首次提及后需要在 Bot 设置确认群或话题，再重新提问。

消息网关随 server 发布，16 种接入方式都使用 TypeScript。飞书、钉钉、企业微信智能机器人和微信可以扫码，Lark、Telegram、Slack、Discord、QQ 等按向导填写凭证。LINE、企业微信自建应用、WhatsApp Cloud API、Twilio 短信和 A2A 需要可达的回调地址。Mattermost、Home Assistant、ntfy 和 A2A 使用服务器配置，其中 Home Assistant 和 ntfy 只收通知。详见[部署说明](docs/deploy.md#接入聊天软件)和[交互式架构图](docs/architecture/15-im-gateway.html)。

## 架构

```mermaid
flowchart LR
  browser["浏览器（网页）"] -- "HTTP /api/*、WebSocket /ws" --> server
  mac["macOS 团队客户端"] -- "HTTPS /api/*、WSS /ws" --> server
  subgraph host["server 那台机器"]
    server["server（Node）<br/>接口、网页、例行任务、模型转发"]
    hostRunner["主机 runner<br/>（server 的子进程）"]
    server --- hostRunner
  end
  server --> db[("PostgreSQL 16+")]
  server -- "pi（凭证只在这里）" --> llm["模型接口"]
  server -- "连接（MCP）" --> mcp["外部服务"]
  runnerA["额外工作环境 Runner"] -- "/ws/runner、/api/stream" --> server
  device["设备 Runner"] -- "/ws/device" --> server
  hook["外部系统"] -- "/hook/&lt;随机串&gt;" --> server
```

- **Server** 管理账号、Bot、消息、定时、设备授权和审计。只有它连接数据库。附件和交付文件在 Server 数据目录的 `files/`。
- **工作环境 Runner** 使用 Pi Durable，按任务写入恢复记录。上游模型请求遇到可重试的临时错误时最多自动重试 3 次。设备操作用独立的操作 ID 核对结果，传输重试不会重新执行已完成的操作。
- **设备 Runner** 由 `minibot runner device` 启动。它只接收获准步骤，在本机再次检查策略和实际目标，身份保存在 `~/.minibot-device`。
- **技能和扩展**。在对话开头输入 `/` 选技能。任务仅加载内置和 Server 提供的技能。部署者用 `minibot runner pi` 管理的本机扩展不会自动载入 Bot。
- **联网检索**。在「设置 → 团队 → [网页搜索与获取](docs/deploy.md#27-网页搜索与获取)」中选择或添加提供方。默认用内置 Exa 搜索，由工作环境直接读取网页，支持本机和内网。搜索词和交给第三方读取的网址会发给相应服务，请勿包含凭证。

- **模型转发**：runner 不直接访问模型接口，模型请求经 server 的 `/api/stream` 转发，server 用 [pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) 和存在 server 上的凭证调用上游。所以模型凭证只在 server 上，其他机器不需要能访问模型接口。pi 支持的 provider 都能用。
- **web**（`apps/web`）：React 页面，构建后打进发布包，由 server 托管。
- **desktop**（`apps/desktop`）用 Electron 打开团队 Server 提供的网页。每次更换团队都清除旧站点的登录和缓存，已下载的文件保留。桌面安装包单独构建。
- **发布物**：一个 npm 格式的安装包 `minibot.tgz`（包名 `@linghe28322/minibot`，放在 GitHub 的发布页上；命令 `minibot`，子命令 `server`、`runner`、`auth`），加上各平台的 runner 可执行文件 `minibot-runner`（Bun 编译，机器上不用装 Node）。

需求和设计细节见 [PRD](docs/prd/v1-prd.md)，界面规范见 [DESIGN.md](DESIGN.md)。

## 当前状态

当前源码包含工作环境、设备按次授权和 Pi Durable 任务恢复。恢复依赖同一工作环境的本地记录。已执行的命令、已写入的文件和已交付的数据不能通过撤权回滚。

还没有做到或没有验证的：

- Linux 可运行普通问答等无需本地文件的任务。当前未开放 Linux 的工作区文件、命令和设备执行能力。systemd 安装流程还需要在实际目标机验证。
- **用订阅账号登录模型没有走到底**：只验证到「去浏览器授权」那一步，授权之后拿回令牌、令牌刷新、用它调用模型都没有验证。用 API key 接入是完整验证过的。
- 真实浏览器的系统通知、外部 MCP 服务、第三方账号授权和生产反向代理须按部署环境联调。
- 只在 Node 26 上跑过，没有在 Node 22.19 上实测。

v1 的功能边界（官方 Docker 镜像、角色权限、内置 HTTPS、webhook 签名和限流、多副本等）列在 [PRD 第 5 节](docs/prd/v1-prd.md#5-设计取舍)。

## 开发

开发时在仓库根目录建一个 `.env`（已被 git 忽略），写上 `DATABASE_URL` 和模型的 key（如 `OPENCODE_API_KEY=…`）。

```sh
pnpm install
pnpm dev:server        # server，读根目录的 .env，端口 3000
pnpm dev:web           # Vite，/api 和 /ws 代理到 3000
pnpm dev:desktop       # 在 Mac 上运行单团队客户端，需已有 HTTPS 站点
pnpm build:desktop     # 在 Mac 上生成 apps/desktop/dist/mac/ 下的 .app 和 .dmg
pnpm check             # 格式、lint、knip、类型检查
pnpm test              # node --test，需要数据库的测试会各自建临时库
```

桌面端默认使用本机临时签名，适合在构建用的 Mac 上试用。正式分发需要配置 `MINIBOT_MAC_SIGN_IDENTITY` 和 `MINIBOT_MAC_NOTARY_PROFILE`，详见[桌面安装包的签名和公证](docs/deploy.md#macos-团队客户端)。`pnpm build` 仍只构建原有 CLI 和 Web。

仓库是 pnpm workspace：`apps/cli`（发布的包）、`apps/server`、`apps/runner`、`apps/web`、`apps/desktop`、`packages/protocol`（runner 和 server 之间的消息、网页和 server 之间的接口）、`packages/service`（systemd 服务注册）、`packages/lint-rules`。代码放在哪个目录、分几层、怎么写见 [docs/architecture.md](docs/architecture.md)；命令的完整列表、注释和提交规范见 [AGENTS.md](AGENTS.md)。

只看交互设计稿时，运行 `pnpm --filter @minibot/web build --mode design`。将 [静态设计稿](docs/deploy.md#静态设计稿) 发布到网站根目录即可分享，无需启动 server 或 runner。

## 许可证

[MIT](LICENSE)
