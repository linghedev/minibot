# minibot

minibot 是面向小团队的通用 Bot 平台。团队成员可以直接和 Bot 对话，或在群聊里 @ 多个 Bot 分工完成任务。你可以让它起草文稿、分析表格、整理会议纪要，也可以用技能和连接（MCP）扩展它的能力。

Bot 是团队的成员：每个 Bot 只有一条对话，全团队共用、都看得见，上下文和记忆由它自己管，不用你去重开对话、清上下文、改记忆。它知道什么、会什么（记忆、技能、连接、例行任务）都只在对话里告诉它，由它自己去改；网页上只有一页只读的「看板」，让人随时看得见。

server 和 PostgreSQL 装在一台机器上；装好之后这台机器上就有一个「团队助手」，可以直接对话。其他机器装上 runner 后出现在机器列表里，在上面新建 Bot 就能用。

> **安装之前先读这一段。** minibot v1 没有任何安全隔离，这是有意的取舍：
>
> - Bot 以 runner 所在系统用户的**全部权限**直接在机器上执行命令、改文件，没有审批，没有沙箱，没有容器。用 root 运行 runner，Bot 就有 root 权限。
> - 所有成员权限相同：任何成员都能让任何 Bot 在它的机器上做任何事。
> - webhook 链接本身就是凭证：拿到链接的人或系统都能唤醒对应的 Bot，没有签名校验，也不限流。
> - 主机上的 Bot 和 server 是同一个系统用户，读得到 server 的模型凭证（`<数据目录>/pi/auth.json`）和 server 进程的环境变量。
> - 成员在凭证卡片上填的令牌、密码明文存在数据库的 `connection_secrets` 表里，不加密。
> - server 只提供 HTTP。放到公网上而不加 HTTPS 时，登录密码、加入密钥、模型的 API key 都是明文传输。HTTPS 要用反向代理自己加，见[部署文档](docs/deploy.md#6-放到公网反向代理加-https)。
>
> 适合：几个人的小团队，成员之间完全互信，机器是自己的，出了问题能自己收拾。
> 不适合：需要区分权限、需要审计、机器上有不能让同事碰的东西、成员之间不完全信任、要对外开放给客户使用。

## 用起来是什么样

网页左边是侧栏：上面是全部 Bot（每个标着所在机器、是否在线、是否正在干活，有没看过的新消息时带一个蓝点），下面是群聊，底部是「机器」「看板」「设置」。

- **Bot 页**打开就是对话。新建 Bot 默认使用主机。团队有多台机器时，点顶栏的机器名可以切换。Bot 没有机器或机器离线时，可以在输入框上方直接选择，草稿和附件都会保留。点顶栏的头像或名称，在右侧查看所在机器、职责、记忆、技能和连接。面板里还有「例行任务」「成果」「设置」，可以管理定时任务和 webhook，预览、下载或删除文件，修改 Bot 的名称、职责说明、模型、思考强度和所在的机器。窄屏上收起面板就能继续对话。
- **群聊**里可以 @ 多个 Bot，各自回答，并且能看到彼此的回复。没有 @ 任何 Bot 的消息不会唤醒谁。
- **机器页**列出所有机器、在线状态和最近的任务，在这里给某台机器新建 Bot，也在这里拿到加机器的命令。
- **看板**只能看：「记忆」（团队记忆和每个 Bot 的记忆）、「技能」、「连接」、「成果」。要改就到对话里告诉 Bot。
- 在同一个标签页里切换 Bot、群聊或其他页面，回来时可以接着写草稿、查看附件和继续阅读。刷新页面或退出登录会清空这些临时状态。
- Bot 的回复会逐步显示。处理过程中可以插话，任何成员都可以点「停止」。回复上方的「工作了 33 分 13 秒」显示本次任务的实际用时。时间旁有箭头时，点开可查看每一步的命令、输出和报错。任务失败时，点「查看原因」了解详情。
- 输入框可以附上文件（按钮、拖进对话区、粘贴截图），一条消息最多 10 个、单个 20 MB。Bot 交付的文件在回复里显示成一张卡片，文本、Markdown、图片可以直接预览。
- 在设置页打开浏览器通知后，网页不在前台时，任务结束、有凭证卡片要填会弹一条系统通知（要用 HTTPS 或 localhost 打开网页）。

两个典型用法：

1. 把会议记录发给「团队助手」，告诉它「把会议里的决定和待办分开，列出每项待办的负责人和期限」。需要反复使用这个格式时，可以让它记住。
2. 对负责活动的 Bot 说「给我一个链接，收到报名表单时汇总报名人数」。把它返回的 webhook 链接填到表单系统里，有新报名时 Bot 就会在对话中更新统计。

技能、连接和报告也都是在对话里说：

- **用技能**。在对话开头输入 `/`，按名称或说明搜索，按回车选中，补充要求后再发送。试试「/grill-me 帮我梳理读书会的方案」或「/find-skills 找一条处理 PDF 的技能」。群聊可以先 `@团队助手` 再输入 `/`。
- **装一条技能**：「把 https://github.com/… 这个仓库里的 meeting-notes 装成技能，所有 Bot 都能用。」Bot 用 `git clone` 拉下来，用 `skill` 工具装成团队共享的技能。技能的格式和 Claude、Codex 用的 Agent Skills 相同（一个带 `SKILL.md` 的文件夹）。
- **接一个连接**：「接上我们的 GitHub 的 MCP 服务，帮我整理这个月完成的 issue。」Bot 用 `mcp` 工具加好连接，令牌写成 `${secret:GITHUB_TOKEN}`，回复里出现一张凭证卡片；任何成员在卡片上填好令牌，server 随即连上。令牌直接存到 server，不进对话、模型看不到、也不到任何一台机器上。只能接有 HTTP 地址的 MCP 服务。
- **交一份报告**：「把这周的报名数据整理成一份报告给我。」Bot 把报告写成文件，用 `deliver` 交付，回复里只说结论，对话里出现一张可以预览和下载的文件卡片。

## 核心概念

| 概念        | 说明                                                                                                                                                                                                                                                                                                       |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 机器        | 装了 runner 的一台电脑或服务器，Bot 干活的地方。机器本身不带 Bot，上面可以有多个 Bot，也可以没有。server 那台机器叫「主机」，server 启动时自动在本机拉起它的 runner。                                                                                                                                      |
| Bot         | 团队的成员：名字（全团队唯一）、职责说明、可以单独选的模型和思考强度、现在在哪台机器上干活。可以在对话里换机器，也可以在「设置」里选「先不安排」；换机器、移除机器都不影响它的对话、记忆、例行任务、技能、连接、成果。首次初始化时会自动在主机上建一个叫「团队助手」的 Bot，它是普通 Bot，可以改名、删除。 |
| 对话和群聊  | 每个 Bot 有一条自己的对话；群聊由成员新建，用 @ 指定谁来做。都没有线程，全团队可见。每个 Bot 在每个对话里各有一段连续的上下文，过长时自动压缩。                                                                                                                                                            |
| 例行任务    | Bot 名下的自动任务：一段指令，加上定时（cron 或一次性的时间）和／或 webhook。**只能由 Bot 在对话里创建和修改**，网页上没有新建表单。每次触发用全新的会话，带上一次的结果。                                                                                                                                 |
| 团队记忆    | 存在 server 上的一份 Markdown，所有 Bot 每次干活都会读到。由 Bot 用 `team_memory` 工具维护，网页上只能看（看板的「记忆」）。                                                                                                                                                                               |
| Bot 记忆    | 每个 Bot 一份，记这个 Bot 自己要长期记住的事。主本存在 server，跟着 Bot 走；干活时写到它所在机器的 `~/.minibot/bots/<botId>/memory.md`，由 Bot 自己改，有变化就报回 server。网页上只能看。                                                                                                                 |
| 成果        | Bot 用 `deliver` 工具交给团队的文件（报告、导出的数据、脚本），存在 server 上，列在 Bot 页和看板的「成果」里。                                                                                                                                                                                             |
| 附件        | 成员随消息交给 Bot 的文件，Bot 干活前下载到它所在的机器上；模型支持图片时，截图同时作为图片交给模型。                                                                                                                                                                                                      |
| 技能        | 一个带 `SKILL.md` 的文件夹，格式遵循 Agent Skills 的公开约定。分团队共享的和某个 Bot 自己的。只能由 Bot 在对话里安装和维护，存在 server 上，用到时才取到机器上。                                                                                                                                           |
| 连接（MCP） | Bot 能调用的一个远程的外部服务（MCP 服务，一个 HTTP 地址）。分团队共享的和某个 Bot 自己的。只能由 Bot 在对话里添加和维护，由 server 去连、去调用；要的令牌由成员在对话里的凭证卡片上填。                                                                                                                   |
| 看板        | 一页只读的总览：每个 Bot 在哪、在做什么，团队记忆和各个 Bot 的记忆，技能，连接，成果。                                                                                                                                                                                                                     |

runner 把每个 Bot 的会话和工具记录保存在本机的 `bots/<botId>/sessions/`，用于续接对话和压缩上下文。每次任务只提供当前 Bot 的工作目录和记忆路径。同一系统用户下的文件仍然互相可读。

## 快速开始

**从协议 2 升级时请先备份数据库，再一起升级 server 和所有 runner。** 当前源码使用协议 3，已停用机器台账。旧版台账的保存位置见[升级说明](docs/deploy.md#81-升级)。

server 的安装包和 runner 的可执行文件都在 [GitHub 的发布页](https://github.com/linghedev/minibot/releases)上，server 用 npm 从那里安装。npm 上的 `@linghe28322/minibot` 还停在 0.1.0，0.2 起请用下面这条命令。需要 Node 22.19 或更高版本、一个 PostgreSQL 16 或更高版本的空库。完整步骤（包括怎么装 PostgreSQL、注册成系统服务、加 HTTPS）见[部署文档](docs/deploy.md)。

```sh
curl -fL -o minibot.tgz https://github.com/linghedev/minibot/releases/latest/download/minibot.tgz
npm install -g ./minibot.tgz

DATABASE_URL=postgres://minibot:密码@127.0.0.1:5432/minibot minibot server
```

也可以从源码运行（克隆仓库后 `pnpm install && pnpm build`，把 `minibot` 换成 `node apps/cli/dist/cli.mjs`），见部署文档。

看到 `server: http://localhost:3000…` 和 `runner 已连接：主机（…）` 后，用浏览器打开 `http://localhost:3000`：

1. 创建第一个账号（名字、邮箱、至少 8 位的密码）。
2. 接入一个模型：选一个 provider，填 API key 或者用账号登录。
3. 选默认模型。完成后进入「团队助手」的对话，试试「帮我拟一份周会议程」。

server 那台机器的环境变量里已经有模型的 key（如 `OPENCODE_API_KEY`、`ANTHROPIC_API_KEY`），或者事先用 `minibot auth login` 存过凭证时，会跳过接入这一步，只选默认模型。

加其他机器：在网页的「设置」里查看加入密钥，然后在那台机器上运行 runner，见[部署文档的「加机器」](docs/deploy.md#4-加机器)。加入密钥只在机器第一次加入时用：加入后 server 发给这台机器一份它自己的机器凭证，存在那台机器的 `~/.minibot/machine.json`，以后用它连接，所以更换加入密钥不影响已经加入的机器。在网页上移除的机器要重新加入，先删掉这个文件，见[部署文档的「移除机器和重新加入」](docs/deploy.md#48-移除机器和重新加入)。

## 架构

```mermaid
flowchart LR
  browser["浏览器（网页）"] -- "HTTP /api/*、WebSocket /ws" --> server
  subgraph host["server 那台机器"]
    server["server（Node）<br/>接口、网页、例行任务、模型转发"]
    hostRunner["主机 runner<br/>（server 的子进程）"]
    server --- hostRunner
  end
  server --> db[("PostgreSQL 16+")]
  server -- "pi（凭证只在这里）" --> llm["模型接口"]
  server -- "连接（MCP）" --> mcp["外部服务"]
  runnerA["runner：机器 A"] -- "WebSocket /ws/runner<br/>HTTP /api/stream" --> server
  runnerB["runner：机器 B"] -- "WebSocket /ws/runner<br/>HTTP /api/stream" --> server
  hook["外部系统"] -- "/hook/&lt;随机串&gt;" --> server
```

- **server**（`apps/server`）：账号、机器、Bot、对话、例行任务的 HTTP 接口，托管网页，推给网页的 `/ws`，接受 runner 连接的 `/ws/runner`，定时和 webhook 触发。成果和附件的内容存在它的数据目录 `files/` 下；技能、连接和凭证存在数据库里，连接（MCP 服务）由它去连、去调用。只有它连数据库。
- **runner**（`apps/runner`）：每台机器上一个常驻进程，主动连 server（出站连接，机器不需要公网地址）。收到任务就在本进程里执行，多个任务并发，不排队。工具是 `bash`、`read`、`write`、`edit`，交付文件的 `deliver`，以及请 server 执行的 `routine`、`skill`、`mcp`、`team_memory` 和连接提供的工具。会话、Bot 记忆副本、取用过的技能、下载的附件都存在机器本地的数据目录里。
- **Pi 扩展和技能**。在「机器」里查看在线 runner 的扩展和技能。用运行它的系统用户执行 `minibot runner pi list`、`install <来源>`、`update [来源]` 或 `remove <来源>` 管理 Pi 包。只安装可信来源，变更后重启 runner，详见[管理 Pi 包和技能](docs/deploy.md#49-在机器上管理-pi-包和技能)。
- **联网工具**随 runner 内置。每个任务用独立的 pi `AgentSession` 加载 [pi-web-access](https://github.com/nicobailon/pi-web-access)，可以搜索、抓取网页、读取搜索结果、核查来源。搜索词和网址从 runner 直接发给相应服务，点击回复上方的工作时间可查看调用过程。默认可用免密钥的 Exa MCP，切换服务可在 `<数据目录>/pi/web-search.json` 配置。设置了 `PI_CODING_AGENT_DIR` 时从该目录读取配置，详见[部署说明](docs/deploy.md)。
- **模型转发**：runner 不直接访问模型接口，模型请求经 server 的 `/api/stream` 转发，server 用 [pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) 和存在 server 上的凭证调用上游。所以模型凭证只在 server 上，其他机器不需要能访问模型接口。pi 支持的 provider 都能用。
- **web**（`apps/web`）：React 页面，构建后打进发布包，由 server 托管。
- **发布物**：一个 npm 格式的安装包 `minibot.tgz`（包名 `@linghe28322/minibot`，放在 GitHub 的发布页上；命令 `minibot`，子命令 `server`、`runner`、`auth`），加上各平台的 runner 可执行文件 `minibot-runner`（Bun 编译，机器上不用装 Node）。

需求和设计细节见 [PRD](docs/prd/v1-prd.md)，界面规范见 [DESIGN.md](DESIGN.md)。

## 当前状态

v1 的功能代码已经写完：账号和邀请、修改密码和找回密码（同事生成重置链接，或在 server 上执行 `minibot reset-password`）、移除成员、删除群聊、更换加入密钥、首次访问向导、在网页里接入模型、主机 Bot、机器和 Bot 的管理、Bot 的对话和群聊（流式回复、插话、停止、离线提示）、例行任务（定时、webhook、立即触发）、团队记忆、Bot 记忆的同步、`--install-service`。开发和验证都在 macOS arm64 上，用真实模型（opencode-go 的 `deepseek-v4.1-flash`）走通了对话、群聊和例行任务。

0.2 的功能也已经写完：Bot 可以换机器、可以暂时没有机器，Bot 记忆的主本搬到 server；成果和附件；未读标记和浏览器通知；技能；连接（MCP）和凭证卡片；团队记忆改由 Bot 维护；看板。每条功能都用真实模型经接口走过主要场景，七条功能合在一起也在真实浏览器里用真实模型走了一遍（13 个场景、功能之间的交叉、构建产物），期间修掉 9 个问题。0.2 的数据库和 0.1.0 不兼容，升级要建新库，见[部署文档的「升级」](docs/deploy.md#81-升级)。

还没有做到或没有验证的：

- **Linux 上只有 CI 里的那一段验证**：server 的构建产物启动并建好数据库，x64 的 runner 可执行文件加入 server 并核对版本。没有在 Linux 上执行过任务，arm64 的文件只确认能编译出来；`--install-service`（systemd）读写 `/etc`、调用 `systemctl` 的部分一次都没有真正执行过。
- **用订阅账号登录模型没有走到底**：只验证到「去浏览器授权」那一步，授权之后拿回令牌、令牌刷新、用它调用模型都没有验证。用 API key 接入是完整验证过的。
- 0.2 的几处：浏览器通知只验证到调用参数，没有在真实浏览器里弹出过；技能的删除和改归属、连接的停用启用只有测试；移除机器的那一刻 Bot 正好在那台机器上改了记忆，这次修改会丢；联调时有一次任务已经结束、网页还显示「执行中」约 6 分钟后自己恢复，没能复现。
- 只在 Node 26 上跑过，没有在 Node 22.19 上实测。

v1 明确不做的事（官方 Docker 镜像、审批和沙箱、角色权限、审计、内置 HTTPS、webhook 签名和限流、多副本等）列在 [PRD 第 5 节](docs/prd/v1-prd.md#5-设计取舍)。

## 开发

开发时在仓库根目录建一个 `.env`（已被 git 忽略），写上 `DATABASE_URL` 和模型的 key（如 `OPENCODE_API_KEY=…`）。

```sh
pnpm install
pnpm dev:server        # server，读根目录的 .env，端口 3000
pnpm dev:web           # Vite，/api 和 /ws 代理到 3000
pnpm check             # 格式、lint、knip、类型检查
pnpm test              # node --test，需要数据库的测试会各自建临时库
```

仓库是 pnpm workspace：`apps/cli`（发布的包）、`apps/server`、`apps/runner`、`apps/web`、`packages/protocol`（runner 和 server 之间的消息、网页和 server 之间的接口）、`packages/service`（systemd 服务注册）、`packages/lint-rules`。代码放在哪个目录、分几层、怎么写见 [docs/architecture.md](docs/architecture.md)；命令的完整列表、注释和提交规范见 [AGENTS.md](AGENTS.md)。

## 许可证

[MIT](LICENSE)
