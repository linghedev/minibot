# 部署 minibot

简体中文 · [English deployment guide](deploy.en.md) · [团队使用指南](guide.md) · [运行架构](architecture/runtime.md)

本文依次介绍安装、首次配置、登记工作环境、接入设备、服务管理、HTTPS 代理、升级与恢复。

协议版本见[握手定义](../packages/protocol/src/runner/handshake.ts)中的 `PROTOCOL_VERSION`。已有安装先读[升级和备份](#8-升级备份卸载)。从 0.1.0 升级涉及不同的数据结构，务必另存完整备份。

## 先看现状

- **版本要配套。** 用本次源码构建 Server 和 Runner，或使用协议匹配、来自同一标签的发布物。文中的 `node apps/cli/dist/cli.mjs` 在全局安装后可写成 `minibot`。
- **runner 的可执行文件可以下载**：在 [GitHub 的发布页](https://github.com/linghedev/minibot/releases)，Linux x64、Linux arm64、macOS（Apple 芯片）各一个文件（[4.3](#43-方式二可执行文件机器上不用装-node)）。
- **可用平台。** 本次在 Apple 芯片的 macOS 上验证了工作区文件、命令和设备操作。Linux 构建可用于问答等无需本地文件的任务，相关本地工具保持关闭。systemd 服务文件和参数有测试，未实际安装到 Linux 主机。
- **用订阅账号登录模型没有走到底**：只验证到「去浏览器授权」那一步。用 API key 接入是完整验证过的，建议先用 API key。
- **授权范围。** 所有成员都能使用团队 Bot，查看对话和成果。设备所有者单独决定允许哪些操作。请只接纳可信成员，使用非 root 专用账号。部署者、Server 和管理数据的 Runner 进程均须可信。webhook 地址、连接凭证、工作区和备份需要单独保护。

## macOS 团队客户端

团队已经有 HTTPS 站点和成员账号时，Mac 上只需安装客户端。当前安装包要求 macOS 13 或更高版本。仅加入团队无需在本机运行 Server、PostgreSQL 或工作环境 Runner。登录不会自动授权 Bot 访问这台 Mac 的文件或应用。

### 成员安装与使用

1. 从可信的团队维护者获取适配本机芯片的 DMG。双击打开，把 `minibot.app` 拖到「应用程序」，弹出磁盘映像后打开应用。
2. 输入完整的 HTTPS 根地址，例如 `https://bot.example.com`，点「连接」。地址可带端口，不能带账号、路径、查询或片段。请核对窗口标题中的站点，再使用团队网页登录。
3. 再次启动时应用自动连接上次的团队。登录过期后重新登录。应用只保留一个团队。需要更换时，在菜单栏选择「minibot → 更换团队…」。连接失败时也能从连接页更换。确认后会清除旧站点在本机的会话、网页缓存和草稿，保留服务器数据和已另存的文件。
4. 只想退出账号时，使用团队设置中的「账号与安全 → 退出登录」。关闭窗口后可点程序坞图标重开，按 ⌘Q 完全退出。团队主机上独立运行的任务继续执行。

网页仍由团队 Server 提供。附件通过页面上传，交付物通过系统保存面板下载。站外 HTTPS 链接经确认后在默认浏览器打开。要让 Bot 使用这台 Mac，登录后打开应用菜单「设备 → 接入这台 Mac…」，按[设备配对](#48-设备配对和撤销)限定本机访问。

### 维护者从源码打包

使用安装了 Node.js 22.19+、仓库指定版本 pnpm 和 Xcode 命令行工具的 Mac。在仓库根目录运行以下命令。只构建客户端时无需配置 `.env` 或本地数据库。

```sh
pnpm install --frozen-lockfile
pnpm dev:desktop
# 退出开发版后打包
# Apple 芯片 Mac 如需本机验证电脑操作，先运行 pnpm build:computer
pnpm build:desktop
```

首次运行或打包会下载固定版本的 Electron。`apps/desktop/dist/mac/` 包含 `minibot.app` 和 `minibot-<版本>-<架构>.dmg`。架构随运行 Node 的架构确定，Apple 芯片原生构建为 `arm64`。开发版使用独立的 `minibot-dev` 数据目录。

桌面包内置设备进程。开发包可随附同一次 [Computer Use 构建](#电脑操作)生成的本地 ZIP，安装前校验摘要。缺少清单时仍可使用其余能力。分发带电脑操作的签名包前，须准备正式组件清单和发布归档。安装时按清单核对组件签名和 Team ID。开发 ZIP 只供本机使用。

默认以 ad hoc 方式临时签名，构建输出标明「仅本机临时签名」。本机试用可直接打开产物目录里的 `minibot.app`。不要把临时签名包当作已公证的分发版交付。正式分发前在钥匙串配置好开发者证书和 `notarytool` 的凭证配置，再设置以下环境变量。

| 环境变量 | 用途 |
| --- | --- |
| `MINIBOT_MAC_SIGN_IDENTITY` | 完整的 `Developer ID Application` 签名身份名称，含括号内的团队 ID。只设置此项会签名，但不会申请公证 |
| `MINIBOT_MAC_NOTARY_PROFILE` | 钥匙串中的公证配置名称。与签名身份同时设置时，`pnpm build:desktop` 会向 Apple 提交签名 DMG，等待接受并附加公证票据 |

签名和公证流程参照 [Apple 公证说明](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。升级时退出应用，再替换「应用程序」里的旧版本。安装版的团队配置在 `~/Library/Application Support/minibot/team.json`，只保存规范化站点和浏览器分区标识。会话 Cookie 由 Electron 管理。不要复制整个数据目录给其他成员。

### 连接故障

- 「未找到 minibot 服务，请核对团队地址。」确认 `GET /api/health` 在输入的站点上直接返回 HTTP 200 和 JSON `{"ok":true}`，反向代理不能把它重定向至另一个页面。
- 「团队页面未能加载，请检查地址或网络后重试。」健康检查通过后，客户端还需要从同一站点的 `/` 取得网页。检查首页是否返回 404、502 或跳转到了另一个站点。
- 「无法验证团队站点的证书，请核对地址或联系管理员。」请部署者检查证书、主机名和完整的证书链。客户端不跳过证书验证。
- 登录后消息不能实时更新时，确认代理支持同站的 `/ws` 升级。参见 [HTTPS 代理](#6-放到公网反向代理加-https)。断网时保留原地址，恢复后点击「重试」。

## 1. 准备

server 那台机器需要：

- Node.js 22.19 或更高版本。
- PostgreSQL 16 或更高版本，可以和 server 在同一台机器上，也可以在别处。minibot 不提供安装数据库的命令。
- 从源码构建时还需要 git 和 pnpm。
- 能访问模型接口（只有 server 需要；其他机器上的模型请求都经 server 转发）。

其他机器（只跑 runner）需要能主动连上 server 的地址，不需要公网地址，也不需要能访问模型接口。

### 1.1 安装 Node.js 和 pnpm

Ubuntu / Debian（用 NodeSource 的 22.x 源）：

```sh
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git
node -v   # 要求 v22.19.0 或更高
```

macOS（Homebrew）：

```sh
brew install node@22 git
brew link --overwrite node@22
node -v
```

pnpm：仓库的 `package.json` 写的是 `"packageManager": "pnpm@12.23.0"`，用同一个版本最稳妥：

```sh
npm install -g pnpm@12.23.0
pnpm -v
```

### 1.2 安装 PostgreSQL 16+

Ubuntu 24.04 自带的就是 16，Debian 13 自带 17，直接装：

```sh
sudo apt-get install -y postgresql
```

Debian 12、Ubuntu 22.04 自带的版本低于 16，用 PostgreSQL 官方的 apt 源装 16：

```sh
sudo apt-get install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh
sudo apt-get install -y postgresql-16
```

装好后服务已经在运行，监听本机的 5432 端口。确认版本：

```sh
sudo -u postgres psql -c 'select version();'
```

macOS（Homebrew）：

```sh
brew install postgresql@16
brew services start postgresql@16
# 命令行工具不在 PATH 里时：
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"
```

也可以用别的方式获得 PostgreSQL（云数据库、自己跑的 Docker 容器等），只要版本是 16 或更高、server 连得上。

### 1.3 建用户和库

给 minibot 建一个专用的数据库用户和一个空库，库的所有者是这个用户。把 `换成你的密码` 换掉。

Ubuntu / Debian：

```sh
sudo -u postgres psql -c "CREATE USER minibot WITH PASSWORD '换成你的密码';"
sudo -u postgres createdb -O minibot minibot
```

macOS（Homebrew 装的 PostgreSQL 的超级用户就是你当前的系统用户）：

```sh
psql -d postgres -c "CREATE USER minibot WITH PASSWORD '换成你的密码';"
createdb -O minibot minibot
```

表由 server 启动时自动创建（迁移），不用手动建表。库里不要放别的程序的表。

### 1.4 写出 `DATABASE_URL`

```text
postgres://用户:密码@主机:端口/库名
```

例如数据库在同一台机器上：

```text
postgres://minibot:换成你的密码@127.0.0.1:5432/minibot
```

密码里有 `@`、`:`、`/`、`#`、`%` 这类字符时，要按 URL 的规则编码（例如 `@` 写成 `%40`），或者换一个只含字母数字的密码。

### 1.5 数据库没准备好时 server 打印什么

server 启动时先检查数据库：连不上、版本低于 16、迁移失败时打印原因并以状态码 1 退出，然后什么都不做。几种情况的原文（连接地址里的密码会显示成 `***`）：

没有设置 `DATABASE_URL`：

```text
没有设置 DATABASE_URL。
minibot 需要 PostgreSQL 16 或更高版本。装好并建一个空库后，用 DATABASE_URL 告诉 minibot 怎么连：
  DATABASE_URL=postgres://用户:密码@主机:5432/库名 minibot server
```

连不上（数据库没启动，或者主机、端口写错了）：

```text
连不上数据库 postgres://minibot:***@127.0.0.1:5432/minibot：connect ECONNREFUSED 127.0.0.1:5432
这个地址上没有 PostgreSQL 在监听。检查它是否已经启动，DATABASE_URL 里的主机和端口对不对。
（后面接着上面那段「minibot 需要 PostgreSQL 16 …」的说明）
```

库不存在：

```text
连不上数据库 postgres://minibot:***@127.0.0.1:5432/minibot：database "minibot" does not exist
这个库不存在。先建一个空库（createdb 库名），或者把 DATABASE_URL 改成已有的库。
```

用户名或密码不对，或者 `pg_hba.conf` 不允许这个用户从这里连接：

```text
连不上数据库 …：（PostgreSQL 给的原因）
用户名或密码不对，或者 pg_hba.conf 不允许这个用户从这里连接。
```

版本太低：

```text
数据库的版本是 PostgreSQL 15，minibot 需要 16 或更高版本。
请升级 PostgreSQL，或者把 DATABASE_URL 指向一个 16 以上的实例。
```

迁移失败（一般是库里已经有别的程序建的同名表）：

```text
数据库迁移失败：（原因）
这个库里的表可能被别的程序改过。换一个空库，或者按上面的错误修复后重试。
```

## 2. 安装和启动 server

### 2.1 从源码安装

```sh
git clone https://github.com/linghedev/minibot.git
cd minibot
pnpm install
pnpm build
```

`pnpm install` 结尾可能提示 `Packages awaiting approval: tsdown skills`，不影响构建，可以不管。

`pnpm build` 构建网页，再把 server、runner 和依赖打成 `apps/cli/dist/`。之后用 Node 运行它：

```sh
node apps/cli/dist/cli.mjs server
```

本文后面写的 `minibot …`，在这种安装方式下都等于 `node <仓库目录>/apps/cli/dist/cli.mjs …`。仓库目录在 server 运行期间不能删除或移动；注册成系统服务后，服务里记着的也是这个路径。

想要一个真正的 `minibot` 命令，可以把它打成 npm 包装到全局（安装时要从 npm 下载 pi 等依赖，要能访问 npm 仓库）：

```sh
cd apps/cli
pnpm pack
version=$(node -p 'require("./package.json").version')
npm install -g "./linghe28322-minibot-$version.tgz"
minibot --version
minibot runner --version
```

本次源码构建后，两条版本命令应都显示 `0.4.0-rc.2`。若不一致，用 `type -a minibot` 核对当前终端、服务和 Node 版本管理器实际指向的安装路径。替换全局命令不会自动升级正在运行的服务、其他机器或数据库。

npm 可能提示 `protobufjs` 的安装脚本被拦下了，这个脚本只做版本检查，不需要运行。

#### 静态设计稿

只分享界面时，在仓库根目录安装依赖后运行 `pnpm --filter @minibot/web build --mode design`。把 `dist/design/` 中的文件发布到静态站点根目录。构建会清空该输出目录。

首页会进入团队助手，`/design` 是全部页面和组件的入口。静态托管需要把找不到文件的页面地址交给 `index.html`。对话和任务使用示例数据，刷新后还原。演示无需登录，请勿填写真实密码或密钥。

### 2.2 用 npm 安装

若 [GitHub 发布页](https://github.com/linghedev/minibot/releases) 已提供协议匹配的版本，先把对应完整标签设为 `MINIBOT_TAG`，例如 `v` 开头的版本标签。请使用和 Runner 一致的标签。找不到时按上一节直接构建。

```sh
curl -fL -o minibot.tgz "https://github.com/linghedev/minibot/releases/download/${MINIBOT_TAG:?请设置完整版本标签}/minibot.tgz"
npm install -g ./minibot.tgz
```

安装时 npm 还会下载依赖。确认来源和版本后再安装，避免用不同发布渠道的默认版本混装。

装好后命令是 `minibot`：`minibot server`、`minibot runner …`、`minibot auth …`、`minibot reset-password …`。

### 2.3 启动

```sh
DATABASE_URL=postgres://minibot:换成你的密码@127.0.0.1:5432/minibot \
  node apps/cli/dist/cli.mjs server
```

正常启动时打印：

```text
server: http://localhost:3000（设备请在网页的「设备」里配对）
runner 已连接：主机（<机器 id>）
runner: 已连接 http://127.0.0.1:3000
```

Server 启动主机 Runner，共用系统账号和数据目录。主机 Runner 意外退出后约 1 秒重试。退出码 78 表示配置或身份需要核对，处理后再重启 Server。

首次安装时主机还没有登记，会多打印两行。已有主机丢失数据目录时不能靠新身份恢复。

```text
server: http://localhost:3000（设备请在网页的「设备」里配对）
工作环境接入：主机（<机器 id>），是主机
runner 已连接：主机（<机器 id>）
runner: 已确认工作环境，凭证保存在 /home/alice/.minibot/machine.json
runner: 已连接 http://127.0.0.1:3000
```

Server 每次启动生成独立的主机登记密钥，只传给自己启动的子进程。后续连接使用 `machine.json` 的凭证。

Bot 加过连接（MCP）时，启动后 server 还会去连它们，每条打印一行结果，见 [2.6](#26-连接mcp和凭证)。

端口占用时，Server 打印 `端口 … 已经被别的进程占用。结束那个进程，或者用环境变量 PORT 换一个端口。` 并退出。

检查是否正常：

```sh
curl http://localhost:3000/api/health     # {"ok":true}
```

server 默认监听本机的全部网络接口。放在反向代理后面时，设环境变量 `HOST=127.0.0.1` 让它只接受本机的连接（这时别的机器上的 runner 也要经代理的地址连进来）；或者用防火墙挡住这个端口，只让代理访问。

### 2.4 环境变量

server（`minibot server`）读的：

| 变量 | 作用 | 默认值 | 什么时候必须设 |
| --- | --- | --- | --- |
| `DATABASE_URL` | PostgreSQL 的连接地址（[1.4](#14-写出-database_url)） | 无 | 必须设 |
| `PORT` | HTTP 端口，网页、接口、三个 WebSocket 入口、webhook 都在这一个端口上 | `3000` | 3000 被占用时 |
| `HOST` | 监听哪个地址。放在同一台机器的反向代理后面时设成 `127.0.0.1` | 不设，监听全部网络接口 | 一般不设 |
| `MINIBOT_URL` | 公开站点根地址，如 `https://bot.example.com`。网页、配对命令和 webhook 使用同一站点，不能带账号、路径、查询或片段 | 本机可省略 | 远程配对必须配置 HTTPS |
| `MINIBOT_APPS_DOMAIN` | 应用子域后缀，例如 `apps.example.com`。同时配置 HTTPS 主站、通配符域名和证书，见 [6.3](#63-应用托管) | 使用主站提供的应用链接 | 要为每个应用分配子域名时 |
| `MINIBOT_APPS_GATEWAY` | Cloudflare 应用网关的 HTTPS 根地址 | 仅本地可选 | 使用云端运行环境时 |
| `MINIBOT_APPS_TOKEN` | 与网关 `MINIBOT_TOKEN` 相同的随机密钥，至少 32 个字符，只交给 Server | 无 | 必须与网关地址一起设置 |
| `MINIBOT_HOME` | 数据目录：本地应用数据在 `<数据目录>/apps/`，模型凭证在 `<数据目录>/pi/`，主机 runner 的数据也在这里 | `~/.minibot` | 想放在别处时 |
| `MINIBOT_JOIN_KEY` | 兼容旧配置，不授予工作环境或设备权限 | 旧库值 | 无需为新部署设置 |
| `MINIBOT_WORKSPACE_KEY` | 部署者登记额外工作环境的独立随机密钥，不能与团队旧密钥相同。只在 Server 和待登记的 Runner 上配置 | 不开放额外登记 | 新增或首次确认远端工作环境时 |
| 模型的环境变量 | pi 认的 provider 环境变量，例如 `OPENCODE_API_KEY`、`ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`DEEPSEEK_API_KEY`、`OPENROUTER_API_KEY`。设了的 provider 自动算「已接入」 | 不设 | 想用环境变量而不是网页接入模型时（[3.2](#32-接入模型)） |

主机 Runner 只继承运行路径、语言、临时目录和 `MINIBOT_HOME` 等必要变量，以及[可选组件](#410-可选组件)列明的七个配置项。Server 不向它转发数据库地址、模型密钥、部署者密钥或 Node 预加载参数。

runner（`minibot runner` 或 `minibot-runner`）读的：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `MINIBOT_WORKSPACE_KEY` | 与 Server 的登记密钥相同，首次确认成功后可以移除 | 无 |
| `MINIBOT_HOME` | 数据目录 | `~/.minibot` |
| `PI_CODING_AGENT_DIR` | 供管理员的 Pi 包管理命令使用。Bot 任务不加载本机扩展，模型凭证目录不随此设置改变 | `<数据目录>/pi` |
| `MINIBOT_DEVICE_HOME` | 单独一个设备身份的数据目录。不要与工作环境或设备操作根目录重叠 | `~/.minibot-device` |

联网工具读取团队的[网页搜索与获取](#27-网页搜索与获取)设置。旧的 `web-search.json` 和本机安装的扩展不参与任务。

`minibot` 不读启动目录里的 `.env` 文件。`.env` 只在开发时由 `pnpm dev:server` 读取。

### 2.5 什么时候必须设 `MINIBOT_URL`

远程部署时将 `MINIBOT_URL` 设为成员实际使用的 HTTPS 站点根地址，例如 `https://bot.example.com`。代理和浏览器要使用相同域名和端口。Server 核对网页事件连接和设备请求的来源。子路径部署不受支持。

本机测试可省略。浏览器直接访问 `http://127.0.0.1:3000` 时，设备命令使用该回环地址。它只能供同机使用。没有公开地址时，webhook 根据登录请求推断地址，刚启动时默认 `http://localhost:<PORT>`。更换地址后，从例行任务页面重新复制 webhook 给调用方。已配对的身份绑定原站点，请先在原站点解除配对，迁移后重新配对。

### 2.6 连接（MCP）和凭证

连接是 Bot 能调用的 HTTPS MCP 服务，只能由 Bot 在对话里添加和维护。在「设置」→「团队」→「连接」里可以查看所有连接，单个 Bot 的连接也能在它的详情里查看。

- **由 Server 访问。** 支持公网、内网和 Server 本机的地址，域名按 Server 的系统设置解析，允许代理返回 Fake-IP。`localhost` 和 `127.0.0.1` 指运行 Server 的机器。所有地址都要使用 HTTPS，证书须受 Server 信任并与地址匹配。
- **核对访问范围。** 成员可以通过 Bot 调用只有 Server 能访问的 MCP 服务。请为内部服务配置鉴权，按需限制 Server 能访问的地址和端口。
- **值的两种写法。** 请求头的值可以写成 `${secret:NAME}`（成员在对话里的凭证卡片上填，默认的做法）或直接写的值（只用于不敏感的内容）。不能引用 server 的环境变量：连接的地址由 Bot 定，Bot 又可能被网页、文件里的内容诱导，能引用的话一条请求头就能把它们发到任意地址。
- **不跟随重定向。** 服务返回 3xx 时，Server 会将连接标为「出错」，避免把请求头里的凭证发到其他地址。请核对最终地址后再让 Bot 连接。
- **凭证存在数据库里，明文。** 凭证卡片上填的值存在 `connection_secrets` 表里，不加密；不会出现在对话、模型的请求、任何一台机器上，也不会出现在接口、工具结果和日志里。数据库的备份文件和数据库的访问权限都要当成密钥对待：能读这个库的人就读得到全部凭证。连接被删掉时它的凭证一起删。
- **server 的日志。** server 每次去连都打印一行结果（`github` 是连接的名称）：

  ```text
  连接 github 已连上，提供 12 个工具
  连接 github 连不上：<原因>
  连接 github 断开了：<原因>
  ```

  server 启动时去连全部启用的连接。每条连接每 30 秒 `ping` 一次，`ping` 不通、调用时连不上都算断开。断开了和连不上的按 1～60 秒退避自动重连；等待凭证、已停用、服务返回了重定向、鉴权失败（HTTP 401、403），这几种不重试，等填了凭证、改了连接或者让 Bot 重连时再连。原因里出现的凭证会被换成 `***`。

### 2.7 网页搜索与获取

在「设置 → 团队 → 网页搜索与获取」分别选择搜索和获取方式。点「添加提供方」，选择服务类型，填写名称、服务地址和 API 密钥，点「添加到列表」，最后点「保存」。所有 Bot 从下一次调用开始使用新设置。

- **网页搜索**用于搜索和核查来源。「自动选择」使用列表里的第一个提供方，列表为空时用内置 Exa，无需密钥。也可直接指定提供方。服务失败时不会把查询转发给其他提供方。
- **本机直接获取**由 Bot 所在工作环境访问 HTTP 或 HTTPS 网址，支持本机、内网、非标准端口和查询参数。只读取 HTML 或文本，不执行 JavaScript，不带登录状态。响应最大 4 MB，每个网址最多保存 2 万个字符，Bot 可以分段读取。需要页面交互时可启用[浏览器](#410-可选组件)。
- **服务端提供方**由 Server 访问，`localhost` 指 Server 所在机器。DeepSeek、Tavily、Exa 可用于搜索和网页获取。SearXNG 只用于搜索，需要启用 JSON 格式。自建服务填写基础地址，可带路径前缀。内置 Exa 索引只返回匹配网址的缓存正文。
- **数据范围**。搜索词或交给第三方获取的完整网址会发送给对应服务。直接获取的网页内容可能出现在共享工作记录和模型请求中。请为内网服务配置鉴权，避免在网址中包含凭证。服务地址允许使用代理返回的 Fake-IP。HTTPS 仍校验证书。
- **密钥**以明文存放在 PostgreSQL 的 `settings.web_tools` 中，设置接口不返回密钥。编辑时留空可沿用原密钥，改地址须重新填写。使用带密钥的服务时建议选 HTTPS。请保护数据库和备份。

公开工具的工作记录保留工具实际返回的文字，点开步骤可以分段查看。旧版本已截断的记录只能显示当时保存的部分。直接获取限制每个响应 4 MiB，第三方服务限制每个上游响应 2 MiB。搜索结果是摘要，原网站和提供方也可能限制正文范围。

网页和工作环境的公开大结果保存在 Runner，MCP 大结果抹掉凭证后保存在 PostgreSQL。每端按 Bot 和会话分别保留最多 128 条、64 MiB。超过配额先清最早的，7 天后拒绝回读，写入时清理。MCP 每次回读都要有当前连接授权。工作记录和会话日志的保留独立于回读编号，请按团队数据要求保护和备份。

## 3. 首次访问

### 3.1 建第一个账号

用浏览器打开 server 的地址（如 `http://localhost:3000`）。第一次打开时是设置向导，三步：创建账号、接入模型、选默认模型。

- 创建账号：名字、邮箱、密码（至少 8 位）。第一个账号建好时，server 自动在主机上建一个叫「团队助手」的 Bot（主机 runner 还没连上的话，等它连上时建）。
- 其他成员：在「设置」→「成员与邀请」里生成邀请链接发给对方，链接 7 天有效，只能注册一个账号。所有成员权限相同。
- 登录会话 30 天有效，期间用到就续期。

### 3.2 接入模型

模型的凭证只存在 server 上，全团队共用，一个 provider 一份。pi 支持的 provider 都能用。三种方式，效果相同：

**在网页里接入**。首次访问时，在向导的第二步选中提供方，点「接入」。之后可在「设置」→「模型提供方」里点「添加提供方」，按提供方名称或模型名搜索，选中后点「下一步」。根据提供方支持的方式填 API key 或用账号登录（订阅）。

接入后，在提供方详情中可以搜索模型、查看是否支持思考，或点「设为默认」。添加提供方不会自动更换默认模型。「刷新」只重新读取服务器的接入配置和模型目录，不会调用模型。显示「服务器配置」时，需要在服务器上停用。

- API key 存下之前没法验证是否有效，填错了要到 Bot 第一次调用模型时才会报错。
- 账号登录：网页上会给出要打开的授权链接或设备码。浏览器和 server 不在同一台机器上时，授权后跳回的 `localhost` 地址打不开，把浏览器地址栏里的完整地址粘贴回网页即可。这一流程只验证到「去浏览器授权」那一步，见文档开头。
- 一次接入 15 分钟没走完就超时结束；关掉网页也会结束这次接入。

**用终端命令**（作为备用，要在 server 那台机器上、以运行 server 的系统用户执行，`MINIBOT_HOME` 和 server 的一致）：

```sh
minibot auth login opencode-go --api-key   # 提示输入 API key
minibot auth login anthropic               # 用账号登录，按提示在浏览器里授权
minibot auth logout opencode-go            # 删除存下的凭证
minibot auth check --provider opencode-go  # 检查凭证，能用时打印 ready
minibot auth                               # 打印用法和凭证文件的位置
```

`minibot auth login` 需要在交互式终端里运行（不能用管道把 key 喂给它）。provider 的名字写错时会列出全部名字。凭证存在 `<数据目录>/pi/auth.json`，不碰这台机器上 pi 自己的 `~/.pi`。server 正在运行时也可以执行，不用重启 server。

**用环境变量**：在 server 的环境里设 pi 认的变量，例如 `OPENCODE_API_KEY=…`，重启 server。靠环境变量接入的 provider 不能在网页里退出，要从环境里删掉再重启。同一个 provider 既有存下的凭证又有环境变量时，存下的凭证优先。

自定义接口、自建网关、本地模型写在 `<数据目录>/pi/models.json`（格式见 pi 的文档），里面的 provider 同样算已接入。

server 上已经有已接入的 provider 时（环境变量、`minibot auth` 或 `models.json`），向导会跳过接入这一步。

### 3.3 选默认模型，开始对话

向导的最后一步选默认模型（只能选已接入的 provider 的模型），之后进入「团队助手」的对话。可以试试「帮我拟一份周会议程」。之后可以在「设置」→「通用」里切换默认模型。每个 Bot 也可以在它的「设置」标签里单独选一个。

### 3.4 成员、密码和群聊

<details>
<summary>查看群聊派单、模型请求和回复流程</summary>

![群聊消息、模型调用与进度回传](architecture/runtime/chat.svg)

[派单规则与实现](architecture/runtime.md#群聊与模型)

</details>

- **修改密码**：「设置」→「账号与安全」→「修改密码」，填现在的密码和两遍新密码（至少 8 位）。改好之后，你在别的浏览器和电脑上的登录全部失效，当前这个不受影响。
- **忘了密码**：产品不发邮件，有两条路。
  - 请任何一个同事在「设置」→「成员与邀请」里点你那一行的「生成重置链接」，把链接（`<网页地址>/reset/…`）发给你。打开后设新密码就直接登录了。链接 24 小时有效、只能用一次；再生成一条时，之前没用过的作废。重置之后你原来的登录全部失效。
  - 谁都登不上时（只有一个成员，或者大家都忘了），在 server 那台机器上执行 `minibot reset-password <邮箱>`，它打印一条同样的重置链接。它直接连数据库，不需要 server 正在运行，但要和 server 用同样的环境变量：`DATABASE_URL`（必填）、`MINIBOT_URL`（链接里的地址；没设时用 `http://localhost:<PORT>`，并提示你换成浏览器访问 server 用的地址）。邮箱不存在时打印 `没有邮箱是 … 的成员。` 并列出现有成员的邮箱，以非零状态退出。

    ```sh
    DATABASE_URL=postgres://minibot:密码@127.0.0.1:5432/minibot minibot reset-password boss@example.com
    # 装成了系统服务时，环境变量在只有 root 能读的文件里，用 Node 读进来：
    sudo node --env-file=/etc/minibot/minibot-server.env /opt/minibot/apps/cli/dist/cli.mjs reset-password boss@example.com
    ```

- **重置密码后**，原有的设备身份和相关授权失效。重新配对并核对所需授权。用当前密码主动修改自己的密码不受此限制。
- **群成员**可在群聊管理里限定 Bot 和默认负责人。点名优先于引用和负责人。删掉限定群的最后一个 Bot 后，只有明确添加其他 Bot 或选择「允许全部」才会恢复派发。
- **移除成员**：「设置」→「成员与邀请」里别人那一行的「移除」。所有成员都可以移除别人，但不能移除自己（避免把团队锁在外面）。被移除的人账号删除，登录立即失效，开着的网页回到登录页；这个成员生成的、还没用过的邀请链接和重置链接一起作废，在对话里说过的话留着，显示成「已离开的成员」。
- **删除群聊**：点群聊页顶上的群聊名，菜单里「删除这个群聊」。确认弹窗写明会删掉多少条消息、哪些把结果发到这里的例行任务；在里面执行中的任务先停止。所有成员都看不到它了，正开着它的人回到首页。Bot 自己的对话不能删，它跟着 Bot 走，删除 Bot 时一起删。

### 3.5 浏览器通知

每个成员可以在「设置」→「通用」→「通知」里打开「在这个浏览器里接收通知」：网页不在前台时，任务结束、有凭证卡片要填时弹一条系统通知。开关只存在这个浏览器里。

浏览器只允许 HTTPS 或 `localhost` 打开的网页发通知。用 `http://192.168.1.10:3000` 这样的地址打开时，开关是禁用的，下面写着「这个浏览器现在不能发通知。用 HTTPS 打开网页才能接收通知。」要用通知，按 [第 6 节](#6-放到公网反向代理加-https) 加上 HTTPS。浏览器拒绝过授权时，写的是「浏览器拒绝了通知。到浏览器的网站设置里允许这个网址发通知，再回来打开。」

### 接入聊天软件

在 Bot 设置里点「接入聊天软件」。一个 Bot 同时可以接多个平台，同一平台只保留一个活动账号。**这个 Bot 的网页对话对全团队可见，包括从私聊发来的问题和文件。** 只接入可信的内部账号和群。每个账号只交给一个网关接收消息。

- **飞书 / Lark**　国内飞书可扫码建应用。已有自建应用或 Lark 手动填 App ID 和 App Secret。启用机器人，在「事件与回调」中选择长连接，订阅 `im.message.receive_v1` 和 `card.action.trigger`。授予单聊、群内提及、发消息、群信息和消息资源权限，发布应用并核对可用范围。长连接无需公网入口。
- **Telegram**　向 [BotFather](https://t.me/BotFather) 发送 `/newbot` 后在网页填写令牌。已有 Webhook 或其他程序在长轮询时先处理冲突，minibot 不会替你移除已有 Webhook。群里可以向机器人发定向命令或直接回复它。
- **钉钉、企业微信智能机器人、微信**　按提示在网页取二维码，用相应手机应用确认。微信仅支持私聊，如手机要求验证码，在当前弹窗输入。钉钉也可以手填应用凭证并启用 Stream 模式，企业微信智能机器人可手填 Bot ID 和 Secret，选择长连接。企业微信自建应用请在「配置回调」中选「企业微信 · 自建应用」。
- **Slack、Discord、QQ**　Slack 开启 Socket Mode，订阅私聊和需要的频道消息事件，安装应用后提供 `xapp` 和 `xoxb` 令牌。Discord 开启 Message Content Intent 并邀请 Bot 加入服务器。QQ 在开放平台配置消息权限、沙箱成员和机器人凭证。三者均由 server 主动连接。

#### 需要回调地址的平台

保存连接后，复制向导里的 `https://<对外域名>/im-hook/<Bot 编号>/<平台键>`，在平台后台配置并验证。若网页从内网地址打开，先换成可从平台访问的 HTTPS 域名。反向代理须保留路径、查询参数、签名头及原始正文。该入口不使用网页登录，按平台校验签名或令牌。避免在访问日志中记录授权请求的查询参数。

| 接入方式 | 平台键 | 配置和限制 |
| --- | --- | --- |
| 企业微信自建应用 | `wecom_callback` | 使用企业 ID、应用 Agent ID、应用 Secret、Token 和 EncodingAESKey。支持地址校验和加密文本私聊 |
| LINE | `line` | 启用 Messaging API 和 Webhook，提供 Channel Secret 和 Access Token。可收附件，回复使用文本推送 |
| WhatsApp Cloud API | `whatsapp_cloud` | 在 Meta 后台验证 Verify Token，订阅 messages，核对业务号码 ID。仅支持业务号码私聊 |
| Twilio 短信 | `sms` | 将号码的入站消息设置为 POST。表单中的 `PUBLIC_URL` 必须与 Twilio 请求的完整 HTTPS 地址一致，不能带查询参数。按短信供应商的计费规则使用 |
| A2A | `a2a` | 给可信对端分配独立 Bearer 令牌。使用 JSON-RPC 文本请求 `message/send` 或 `SendMessage`，首个请求只发送绑定码。同一对端的同一上下文一次只处理一个请求，重复的任务消息编号或并发请求返回 409。每个请求最多等待答复 10 分钟，反向代理需允许长请求 |

#### 使用服务器配置

Mattermost、Home Assistant、ntfy 和 A2A 的配置只从服务器读取。按向导给出的路径 `${MINIBOT_HOME:-$HOME/.minibot}/im/<Bot 编号>/<平台键>/config.json` 创建文件。使用运行 server 的系统用户，请限制目录和文件的读写权限。网页显示可复制的 JSON 模板。以 Mattermost 为例，平台键是 `mattermost`，将 Bot 加入目标频道后，在网页点连接。

```json
{
  "URL": "https://chat.example.com",
  "TOKEN": "替换为 Bot 的访问令牌"
}
```

Home Assistant 的 `ENTITIES` 用逗号分隔实体编号，ntfy 的 `TOPIC` 应是私有主题。A2A 的 `PEERS` 是对端名称到随机令牌的 JSON 对象，每个令牌独立生成，长度 32 至 512 个可打印 ASCII 字符，不能含空格。其他提供「使用服务器配置」选项的平台也可使用专用文件，不能混合两处凭证。

#### 验证与排查

1. 在接入弹窗或个人设置的「聊天账号」获取十分钟有效的绑定码，仅私聊发给 Bot，再发「你好」。Telegram 绑定按用户编号共享，其他平台按接入分别绑定。回调账号显示已连接只表示入口就绪，需实测收发。ntfy、Home Assistant 只显示通知，不绑定成员，也不会执行指令。
2. 若平台支持群聊，将 Bot 加入内部群并明确点名。首条请求用于发现地址。核对群名与话题，启用后重发。点击网页气泡上方的来源查看实际往来。网页引用不会直接转发，选择「让 Bot 回复原群」并确认才会发送。
3. 无法连接时先检查凭证、机器人权限、事件订阅和网络。回调失败时核对 HTTPS 地址、反向代理和签名配置。服务会重试断线的账号。「送达未知」时先检查原会话，再决定是否补发。更换账号前先在网页断开。
4. 网页提交的凭证和扫码登录状态保存在 PostgreSQL。保护数据库与备份。断开会清除数据库中的平台凭证并停止收发，保留历史记录和服务器上的配置文件。彻底停用时还需在平台撤销授权并清理该账号专用目录。
5. 如使用过早期试验版的外部适配器，请先断开旧连接，再按新向导接入。旧平台的本机授权文件不会自动导入。暂缓接入的平台不再显示在新增列表里，历史消息保留来源名称。

各平台的接入方式和验证范围见[消息网关](architecture/15-im-gateway.md)。

## 4. 工作环境和设备

### 4.1 默认工作环境

Server 自动启动主机 Runner。创建 Bot 时只要名称，无需先接入个人设备。普通问答和例行任务由工作环境 Runner 执行。个人电脑合盖不影响在另一台常开主机上的日报。

文件和命令目前只在通过检查的非 root macOS 进程开放。工作区依赖系统的 `/usr/bin/sandbox-exec` 和 `/usr/bin/perl`，设备文件操作依赖系统 Ruby 和 Fiddle，命令另受 Seatbelt 限制。缺少必要条件时关闭相关能力。Linux 可运行不依赖本地文件或命令的任务。不要为启用工具而提权。

### 4.2 额外工作环境

仅把可信的常开电脑登记为工作环境。它会接收完整任务、相关消息和附件。临时使用个人文件请直接看[设备配对](#48-设备配对和撤销)。

1. 部署者生成独立的高熵随机值，安全保存在 Server 和准备登记的 Runner 的环境变量 `MINIBOT_WORKSPACE_KEY`。不得复用旧团队加入密钥。不要把值写到命令行、聊天或日志里。重启 Server 使配置生效。
2. 在目标机上设置独立的 `MINIBOT_HOME`。确认 `--server` 是正确的 HTTPS 站点根地址，再启动工作环境。如下命令假定密钥已经通过受保护的环境配置注入。

```sh
minibot runner --server https://bot.example.com --name 资料工作环境
```

3. 看到 `runner: 已确认工作环境，凭证保存在 <路径>` 和 `runner: 已连接 https://bot.example.com` 后，退出进程并移除 Runner 的登记密钥，再用同一数据目录启动。无需继续登记时也移除 Server 上的密钥并择机重启。此操作不注销已经登记的工作环境。
4. 在 Bot 的「设置 → 高级设置」选择已登记、在线的环境。确认前核对受影响的例行任务。运行中的 Bot 不允许更换。若提示「目标工作环境已离线，请刷新后重新选择」，这次更换没有生效，原分配和授权仍然有效。工作文件、工作日志、摘要和旧设备授权均不会转移。Server 上的对话、记忆、任务定义和交付历史仍在。

### 4.3 方式二：可执行文件（机器上不用装 Node）

在装有 Bun 的开发机上，可以从与 Server 相同的源码目录构建。也可以使用对应版本的发布物，见本节末尾。

```sh
pnpm build:runner                # 编译全部平台
pnpm build:runner linux-x64      # 只编译一个平台；可选 linux-x64、linux-arm64、darwin-arm64
```

产物在 `apps/runner/dist/minibot-runner-<平台>`，内置 Bun。交叉编译时需要下载目标平台运行时。Linux 要求 glibc，x64 使用 baseline 版本。执行能力的限制见 [4.1](#41-默认工作环境)。

拷到目标机器上运行。首次登记前按 [4.2](#42-额外工作环境) 配置独立数据目录和登记密钥，确认后移除密钥。

```sh
chmod +x minibot-runner-linux-x64
./minibot-runner-linux-x64 --server https://bot.example.com
```

可执行文件和 `minibot runner` 跑的是同一份代码，用法一样，只是没有 `runner` 这个子命令。

发布物可用时，用和 Server 完全相同的 `MINIBOT_TAG`。在目标系统上执行以下命令。

```sh
curl -fL -o minibot-runner "https://github.com/linghedev/minibot/releases/download/${MINIBOT_TAG:?请设置完整版本标签}/minibot-runner-$(uname -s | tr A-Z a-z)-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')"
chmod +x minibot-runner
./minibot-runner --server https://bot.example.com
```

发布页上有三个文件：`minibot-runner-linux-x64`、`minibot-runner-linux-arm64`、`minibot-runner-darwin-arm64`。Linux 的两个需要 glibc（Alpine 这类用 musl 的系统跑不了）。

### 4.4 参数

工作环境用 `minibot runner --help` 查看参数，设备用 `minibot runner device --help`，组件管理用 `minibot runner components --help`。独立可执行文件省略 `runner`。

| 参数 | 用法 |
| --- | --- |
| `--server` | HTTPS 站点根地址，禁止账号、子路径、查询和片段。只在同机测试时用 `http://127.0.0.1:端口` 或 `http://[::1]:端口`。不得关闭证书验证或为明文回环请求启用环境代理 |
| `--name` | 工作环境默认系统主机名。设备默认「个人设备」，共享时建议使用容易识别的名称 |
| `--version` | 工作环境命令打印版本后退出 |
| `--install-service`、`--service-user` | Linux systemd 工作环境安装选项，见[第 5 节](#5-注册成系统服务linux-systemd) |
| `--host` | 仅由 Server 拉起主机 Runner 时内部使用 |
| `--root`、`--allow`、`--computer-app`、`--revoke` | 设备专用，见[4.8](#48-设备配对和撤销) |

旧参数 `--key` 和环境变量 `MINIBOT_JOIN_KEY` 无法授予额外工作环境或设备权限。

### 4.5 数据目录里有什么

runner 的数据目录是 `MINIBOT_HOME`，默认 `~/.minibot`（运行 runner 的那个用户的主目录下）：

| 路径 | 内容 |
| --- | --- |
| `machine.json` | 工作环境的 ID、凭证和站点，权限 `0600`。损坏时先恢复原数据（[4.7](#47-机器凭证machinejson)） |
| `bots/<botId>/memory.md` | Bot 记忆在这台机器上的那份。主本在 server：每次任务开始时由 runner 按 server 下发的写好，Bot 在任务里改它，任务结束时有变化就报回 server |
| `bots/<botId>/.memory-synced.md` | server 上已经有的那一版 Bot 记忆，runner 用它判断 `memory.md` 有没有还没报回 server 的修改。不要手动改 |
| `bots/<botId>/sessions/<会话 id>.jsonl` | 该对话的工作日志和压缩摘要。设备操作的私有参数、原始工具结果不进入共享日志。普通消息和批准带回的内容仍可能含敏感信息 |
| `bots/<botId>/results/<会话 id>/` | 网页和本地公开工具的回读原文，按编号保存，迁移工作环境时一并备份 |
| `bots/<botId>/workspace-resources/` | 该 Bot 获准使用的只读附件和技能资源 |
| `bots/<botId>/workspace/` | 持久工作目录，交付后的文件仍在本地。设备读取的副本位于 `device/<操作 id>/<文件名>` |
| `components/` | 工作环境的托管组件、安装记录和启用标记。按[组件管理说明](#410-可选组件)重装，Python 环境不能直接换位置使用 |
| `builtin-skills/<名称>/` | runner 启动时写入的内置技能，重启时覆盖 |
| `pi/` | 默认的 Pi 目录，见 [4.9](#49-在机器上管理-pi-包和技能)。设置了 `PI_CODING_AGENT_DIR` 时 runner 用指定的目录 |
| `job-recovery/` | 按环境和任务分开的本地恢复记录。Pi Durable 的主记录和附属文件用原任务令牌派生的密钥加密。待确认事件、普通消息和记忆另行保存，整个目录仍须保护 |

server 的数据目录（同样是 `MINIBOT_HOME`，默认 `~/.minibot`）里另有 `pi/`：`auth.json`（存下的模型凭证）、`models.json`（自定义模型，可选）、`models-store.json`；以及 `files/`：成果和附件的内容（`files/<id 的前两个字符>/<id>`，文件名只存在数据库里）。`files/` 不设总量上限，网页「设置」→「团队配置」里显示它一共占了多大；删除 Bot 或对话后，团队仍能在资料库里预览和下载已交付的成果，这些文件继续占用磁盘。单独删除成果时，server 同时删除对应文件。没有被成果或消息引用的文件由 server 每小时清一次，附件上传满 24 小时才会被清理。主机 runner 和 server 用同一个数据目录，所以上表的内容也在这里。

`files/` 存放成员上传和 Bot 交付的内容，建议设为 `0700`，保留足够磁盘空间。即使 Shell 无法访问这些目录，能登录运行账号的人仍可能直接读取。

同一台机器上跑多个 runner（包括在 server 那台机器上再跑一个）时，每个要用不同的 `MINIBOT_HOME`。共用一个数据目录的两个 runner 是同一个机器 id：后连上的把先连着的顶掉，被顶掉的打印 `runner: server 拒绝连接：同一台机器有了新的连接` 后以 78 退出。

### 4.6 runner 的退出码

| 退出码 | 情况 |
| --- | --- |
| `0` | 收到 `SIGINT`、`SIGTERM`：先停掉执行中的任务（这些任务标成失败，原因「runner 被结束，任务中断」），再退出 |
| `78` | 协议、工作环境登记、凭证或绑定站点需要人工恢复，不自动重试。见[排查问题](#9-排查问题) |
| `1` | 参数不对（如没有 `--server`）、`--install-service` 失败 |

### 4.7 机器凭证（`machine.json`）

Server 只保存机器凭证的摘要。工作环境重启时读取本地文件，远端凭证绑定原站点，主机使用独立身份。原 ID 和原数据是恢复旧工作环境的依据。损坏、目录丢失或提示站点不匹配时先停进程，核对账号、`MINIBOT_HOME`、Server 和备份。不要删除凭证碰碰运气，也不要把一个目录同时交给两个 Runner。凭证泄漏时先隔离该主机和服务入口，核对任务与数据，再由部署者处理身份。

### 4.8 设备配对和撤销

<details>
<summary>查看读取指定文件时的审批和传输流程</summary>

![一次文件读取经过预检、所有者批准、设备执行和临时中转](architecture/runtime/device.svg)

[设备授权与数据去向](architecture/runtime.md#设备授权)

</details>

一台 Server 可以通过主机工作环境运行多个 Bot。每台成员电脑各自配对，主动向 Server 建立连接，无需开放入站端口。远端先配置 `MINIBOT_URL` 和 HTTPS。当前设备操作需要支持隔离的 macOS 和非 root 账号。以下两种接入方式选一种即可。

#### 用 Mac 客户端接入

1. 登录团队，打开应用菜单「设备 → 接入这台 Mac…」。选择已有的专用目录或点「新建专用目录」，给设备取一个容易辨认的名字。
2. 勾选本机允许的操作。需要 Browser Use、Office 或 Computer Use 时，在下方「可选组件」安装并启用对应组件。电脑操作还需填应用 Bundle ID 并点「系统授权」。浏览器需填允许的公网 HTTPS 站点。「谁可以发起请求」默认选「仅自己」。选择「允许团队成员发起请求」后，同事仍需你的授权，浏览器和电脑操作仍仅限本人。确认团队、账号、目录、操作和共享范围后点「核对并配对」，客户端自动交换一次性码。
3. 在「我的设备」核对状态。以后用「设备 → 管理这台 Mac…」登录网站、清除登录、暂停或解除配对。关闭窗口后，应用仍运行时可以继续接收请求。完全退出或退出账号会停止本机访问。切换团队会发起解除配对。离线解除时先在本机停用，待服务器确认后再清理记录。

桌面端将设备身份按配对分开保存在 `~/.minibot-desktop-devices/`，组件在 `~/.minibot-desktop-components/`，与命令行分开管理。重新启用组件后，还要在网页的设备管理中勾选相应操作。请勿把这些目录放在开放范围内。

#### 用网页和命令行接入

1. 用所有者账号打开侧栏「设备 → 接入设备」。默认选中读取文件和检查磁盘。按需选择其他操作，安装对应组件，填写允许的网站或应用，生成五分钟有效的一次性配对码。不要把配对码发到团队对话。
2. 在目标 Mac 上以普通账号创建专用目录，不能复用家目录、程序、凭证或工作环境目录。只放允许 Bot 请求的资料。使用真实绝对路径，避免软链接、硬链接和共享写权限。

```sh
mkdir -m 700 "$HOME/minibot-sales"
minibot runner device --server https://bot.example.com \
  --root "$HOME/minibot-sales" --allow read,disk --name 销售资料
```

3. 在提示时粘贴配对码。核对 Server 地址、所有者姓名与 ID、根目录和允许能力，无误再输入 `yes`。同一设备重启使用相同的账号、根目录、站点和 `MINIBOT_DEVICE_HOME`。不要让其他进程共用这份设备身份。
4. 在「设备 → 管理」查看或收紧操作范围。设备默认仅自己可以请求。允许团队请求后，同事仍需所有者的授权。网页不能打开本机未声明的能力。修改本地能力时停止原进程，用新参数重新启动，再检查网页的启用范围。

#### 指定本次任务可以使用的设备

发送消息前点输入框旁的「使用设备」。默认「自动选择」允许 Bot 按现有权限查找设备。「仅工作环境」禁止请求个人设备。也可以勾选最多 8 台电脑，分别指定本次可请求的操作。例如在办公 Mac 选 Git，在仓库 Mac 选 Office。选择不会跳过审批，插话不能改派，重试仍需重新核对原来的范围。设备掉线或拒绝后不会自动改用其他电脑。

外部群消息不能发起设备操作。设备读取的文件副本保存在 Bot 工作区的 `device/` 目录。Bot 可以用 `read` 读取获准的副本，工作环境的 `bash` 无权访问该目录。

| 本机能力 | 允许的操作 |
| --- | --- |
| `read` | 读取一个普通文件，最大 4 MiB。授权后内容进入指定 Bot 工作区，可能送入所列模型，回复和交付对团队可见 |
| `disk` | 返回设备根目录所在卷的总容量和可用容量 |
| `create`、`update`、`delete` | 分别授权新建、替换和删除单个文件。写入为完整文本，最多 65,536 个 UTF-16 码元，禁止递归删除 |
| `command` | 单次核对目录和参数。仅支持 `df -h .`、`uname -m`、`uname -s`、`date -u`、`sw_vers -productVersion`、`true` 及对应的固定系统路径 |
| `git` | 查看指定仓库的状态、最近 20 条提交或最多 100 个本地分支。需要 Xcode 或命令行工具提供的 Git。禁止写入和网络访问 |
| `office` | 读取一个不超过 4 MiB 的文档。最多提取 DOCX 前 20 段、XLSX 首表 A1:H20 或 PPTX 前 20 页的文字。在设备上启用 `office`，编辑或渲染请使用工作环境 |
| `browser` | 本人从 Bot 直接对话读取一个获准网站的页面，在设备上检查摘录后再发送，见下文 |
| `computer` | 仅允许本人从 Bot 直接对话请求操作已列出的应用窗口。需要已启用的 `computer` 组件和每一步确认，命令行接入还须本机交互终端，见[电脑操作](#电脑操作) |

省略 `--allow` 时不开放任何操作。每次请求要核对实际文件、内容或命令和结果去向。五分钟未决定自动失效。批准后执行有独立时限。文件只在 Server 内存短时中转，取走或过期即清除。已进入工作区、模型和团队对话的资料不随撤权消失。

「添加授权」最长 30 天。可给成员开放指定 Bot、接收对话、工作环境和模型的文件读取。范围包括所选目录的所有子目录，填 `.` 表示整个设备根目录。本人还可以为单个网站添加绑定 Bot、直接对话、工作环境和模型的授权。策略变化、成员移除、更换接收环境或模型、解绑后原许可失效。写入、删除、命令、Git、Office 和电脑操作始终逐次确认。

#### 使用设备上的浏览器

设备浏览器使用本站点的独立登录，不读取日常浏览器配置。需要 Python 3.11 或更新版本和 Chrome 或 Chromium，macOS 设备模式拒绝使用 Edge。桌面端在「应用程序」中查找 Chrome 或 Chromium。登录前先配对，在「管理这台 Mac…」选网站，点「网站登录」。完成登录并关闭专用窗口，确认后才保存，取消会保留原登录。

命令行接入时，在本机交互终端运行下面的命令。把路径和站点换成本机实际值。`--browser-site` 可重复指定 1 至 16 个不同的公网 HTTPS 站点，只填协议、主机和端口。

```sh
export MINIBOT_BROWSER_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
minibot runner components install browser --python "$(command -v python3)"
minibot runner components enable browser
minibot runner device --server https://bot.example.com --root "$HOME/minibot-sales" \
  --allow read,disk,browser --browser-site https://orders.example.com --name 销售资料
```

配对后先停掉原设备进程。登录时按下方命令打开专用窗口，完成后关窗，在终端输入 `yes` 保存。以后要清除登录，把 `--browser-login` 换为 `--browser-clear`。操作后用原接入命令重连，重新核对授权。

```sh
minibot runner device --server https://bot.example.com --root "$HOME/minibot-sales" \
  --browser-site https://orders.example.com --browser-login https://orders.example.com
```

读取只允许同源 GET 和 HEAD，禁用页面脚本，不支持跨站单点登录、提交和文件传输。依赖脚本渲染的页面可能读不到内容。即使有持续授权，每次发送前仍要在本机核对实际地址、摘录和接收方，桌面端点确认，命令行输入本次显示的六位确认码。拒绝发送无法撤销网站已经收到的访问。清除或替换登录会使旧授权失效。

#### 例行任务与撤销

例行任务只可读固定文件或检查磁盘。核对任务指令、维护文档、接收对话和触发方式。定时、手动和 webhook 分别授权。手动触发可由任意团队成员发起，webhook 可由链接持有人触发。改动任务、切换启停状态、改绑维护文档后，需要重新授权。修改团队默认时区会使跟随它的周期任务换版，已指定时区的任务不受影响。

暂停时停止设备进程，或在设备页关闭相应操作。要解绑，在设备页解除配对，或先停止原设备进程，在相同账号和数据目录下执行下方命令。未收到 Server 的解除确认前仍要核对设备页。请保留操作回执，结果未知时先检查目标文件，不要直接再发。

```sh
minibot runner device --server https://bot.example.com --root "$HOME/minibot-sales" --revoke
```

### 4.9 在机器上管理 Pi 包和技能

内置 `find-skills`、`grill-me` 和 `minibot-doc` 技能。Bot 可以使用 Server 管理的团队和专属技能。

下面的命令供部署者管理本机 Pi 包。包安装过程可能执行第三方代码，只安装可信包。即使重启 Runner，这些本机扩展也不会加载到 Bot 任务中。

```sh
minibot runner pi install ./my-package   # 载入本地 Pi 包
minibot runner pi list                   # 列出配置的包来源
minibot runner pi update                 # 更新所有包，末尾加来源只更新指定包
minibot runner pi remove ./my-package    # 移除这个包的配置
```

独立可执行文件把 `minibot runner` 换成 `minibot-runner`。来源也可以用 Pi 支持的 `npm:` 包名或 `git:` 仓库地址，机器上需要能运行相应的 npm 或 Git 命令。Pi 把包配置记在 Pi 目录的 `settings.json`。也可以直接放入 `skills/<名称>/SKILL.md` 或 `extensions/`。默认不加载用户的 `~/.agents/skills` 和项目的 `.pi/`。


在对话开头输入 `/` 选择技能，或直接发送 `/grill-me 帮我梳理需求`。也支持 Pi 的 `/skill:grill-me` 写法。群聊用 `@团队助手 /find-skills 找 PDF 工具`，同时提及多个 Bot 时菜单只列出它们都能用的技能。Bot 自己的技能优先于团队共享的，再依次是内置和这台机器的技能。成员技能仍由 server 按归属管理，安装和更新不需要重启。

### 4.10 可选组件

工作环境按需安装 `office`、`office-render` 和 `browser`，可分别开关。它们对该工作环境上的所有 Bot 生效。设备所有者在目标 Mac 上单独启用 `computer`、`office` 或 `browser`。普通对话无需安装任何一项。

用启动目标工作环境的系统账号和同一个 `MINIBOT_HOME` 执行以下命令。主机 Runner 使用 Server 的配置，额外工作环境使用自己的配置。源码安装可将 `minibot` 换成 `node apps/cli/dist/cli.mjs`。使用独立可执行文件时将 `minibot runner` 换成 `minibot-runner`。

```sh
minibot runner components --help
minibot runner components status
```

`status` 只检查本机路径、配置和安装记录，不会下载依赖、启动引擎或申请桌面权限。只有 `install` 会联网安装。它从 PyPI、npm 或本版本的 GitHub 发布页获取组件，安装到 `MINIBOT_HOME/components/` 的独立目录。安装 Python 组件时还会试着导入所需的库。若提示「组件包无法在此 Python 中导入。请用 --python 指定独立安装的 Python。」，请换用独立解释器，避免用其他应用打包的 Python。选择可信的 Python、Node 和浏览器，程序文件不能允许组或其他用户写入。部署者应核对软件来源与依赖，限制服务账号和主机的访问范围。

#### Office 编辑和渲染

两项都需要[支持隔离的工作环境](#41-默认工作环境)。编辑需要带 `venv` 和 `pip` 的 Python 3，建议使用 3.11 或 3.12。渲染需要 Node 22.19 或更新版本以及 npm，即使 Runner 使用 Bun 独立可执行文件也是如此。`--npm` 指向 `npm-cli.js` 或它的符号链接。只安装需要的部分。

```sh
minibot runner components install office --python "$(command -v python3)"
minibot runner components enable office

minibot runner components install office-render --node "$(command -v node)" --npm "$(command -v npm)"
minibot runner components enable office-render
minibot runner components status
minibot runner components doctor office
```

`doctor office` 只测试当前选用的引擎。它在一次性隔离目录中读写 DOCX、XLSX、PPTX 或渲染示例文档。两项都通过时还要重算单元格，确认输出「Office 公式重算通过（21 × 2 = 42）。」。只启用渲染引擎也可以自检，无需提供个人文件。某个已配置引擎失效时，其他引擎的通过结果会保留，整次检查仍会失败。

- `office` 使用 `python-docx==1.2.0`、`openpyxl==3.1.5` 和 `python-pptx==1.0.2` 读写 DOCX、XLSX 和 PPTX。修改产生新副本，核对实际返回的路径再交付。
- `office-render` 使用 [DeepSeek LibreOffice Kit](https://github.com/deepseek-ai/dsh-libreoffice-kit/blob/master/packages/entry/README.zh.md) 的 `@deepseek-ai/libreoffice-kit@0.2.5` 转换、渲染和重算。复杂样式、字体和公式应核对输出。写入公式后如需最新结果，单独重算。

#### Browser Use

准备 Python 3.11 或更新的 Python 3，以及可运行的本地 Chromium 或 Chrome。把下面的程序路径改成本机路径，保留配置供工作环境启动时读取。

```sh
export MINIBOT_BROWSER_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
minibot runner components install browser --python "$(command -v python3)"
minibot runner components enable browser
minibot runner components status
```

使用 [browser-use 1.0.12](https://pypi.org/project/browser-use/1.0.12/) 连接专用 Chromium。每次任务新建临时用户目录，不连接个人浏览器或继承登录状态。仅浏览时只放行 `GET`、`HEAD` 和 `OPTIONS` 请求，禁用点击、输入和文件传输。确需这些操作时配置 `MINIBOT_BROWSER_ACTIONS=1` 并重启。上传可能把工作区文件发给网页，下载只写入获准的工作区。文件操作仍受工作区隔离条件限制。

默认由 Chromium 直接访问 HTTP、HTTPS 和 WebSocket，包括工作环境本机、内网和使用代理的站点。若要限定浏览器访问范围，可设置 `MINIBOT_BROWSER_ORIGINS=https://example.org,https://static.example.org:8443`。显式设置后，浏览器只访问列出的 HTTPS 站点，停用明文 HTTP 和 WebSocket。站点不带路径、末尾斜线、查询、账号、通配符或默认端口。子域、跨站跳转、资源域名和非标准端口要逐个列出。此变量只限定工作环境浏览器，网页直接获取和搜索服务各自使用上述网页设置。

#### 外部引擎和停用

已经维护独立安装时，直接配置下表中的绝对路径即可。显式配置优先，配置错误时该项关闭，启动诊断只报告缺项。托管浏览器组件仍需配置浏览器程序。

| 工作环境变量 | 用途 |
| --- | --- |
| `MINIBOT_OFFICE_PYTHON` | 能导入上述三个 Office 包的 Python 解释器 |
| `MINIBOT_DSOFFICE` | LibreOffice Kit 的 `lib/cli.js` 文件 |
| `MINIBOT_CAPABILITY_NODE` | 运行该文件的 Node 可执行程序，托管安装可使用安装时的 Node |
| `MINIBOT_BROWSER_PYTHON` | 安装了指定版本 `browser-use` 的 Python 解释器 |
| `MINIBOT_BROWSER_EXECUTABLE` | 专用 Chromium 或 Chrome 的可执行文件 |
| `MINIBOT_BROWSER_ORIGINS` | 可选。用逗号分隔的 HTTPS 站点列表，省略时不限制站点 |
| `MINIBOT_BROWSER_ACTIONS` | `0` 或省略为仅浏览，`1` 允许页面交互和受限文件传输 |

变更后重启对应的工作环境，主机 Runner 随 Server 一起重启。systemd 服务要在服务环境中保留所需变量，安装服务时如使用 `sudo --preserve-env` 只传所需变量名。托管组件启用状态保存在本机。先用无敏感信息的文件或网页试用，核对结果再交付。

先等在途任务结束。临时停用只运行 `disable`，需要删除托管文件时再运行 `remove`。使用外部引擎时还须移除对应的显式环境变量。两条命令都不会修改外部安装、撤回已提交的表单或删除已交付的成果。

```sh
minibot runner components disable browser
minibot runner components remove browser
minibot runner components status
```

#### 电脑操作

由设备所有者在 Apple 芯片的 Mac 上安装可选组件 **Minibot Computer Use**。完整功能需要 macOS 14.2 或更新版本。14.0 和 14.1 只支持权限检查、申请和核对窗口，无法安全排除子窗口时会拒绝截图、点击、滚动和输入。无需安装 DSH、配置 DeepSeek 密钥或运行额外的模型服务。

解锁 Mac，在本机交互终端用普通账号操作。安装、启用、自检和 `runner device` 要使用同一账号和同一份 `MINIBOT_HOME`。组件默认装在 `~/.minibot/components`，设备凭证仍在 `MINIBOT_DEVICE_HOME`。SSH 和后台服务不能代替本机确认。

**正式版安装。** 先确认当前版本发布页包含 `minibot-computer-use-darwin-arm64.zip`。下面的命令按 CLI 内置的仓库与版本下载，校验归档、应用签名、公证和可执行文件。安装完成时默认停用。

```sh
minibot runner components install computer
```

**离线安装或本地开发。** 将同一次构建的 ZIP 放到当前目录，用下面的命令替代在线安装。开发签名版仅接受显式指定的归档。请勿解压重打包或移除 macOS 的安全标记。

```sh
minibot runner components install computer --archive "$PWD/minibot-computer-use-darwin-arm64.zip"
```

**从源码生成配套文件。** 在 Apple 芯片的 Mac 上安装支持 Swift 6 的 Xcode 工具链和 arm64 Node。在仓库根目录完成 `pnpm install --frozen-lockfile` 后运行以下命令。只有编译原生应用时才需要 Swift。开发签名仅供本机验证，向其他用户分发须按[原生组件构建说明](../apps/computer-use/macos/README.md)签名并公证。

```sh
pnpm test:computer
pnpm build:computer
pnpm build
# 如需不依赖 Node 的设备 Runner，安装 Bun 后再执行
pnpm build:runner darwin-arm64
node apps/cli/dist/cli.mjs runner components install computer \
  --archive "$PWD/apps/computer-use/macos/dist/minibot-computer-use-darwin-arm64.zip"
```

`pnpm build:computer` 会更新 `apps/runner/dist/computer-release.json`。先生成它，再构建 CLI 和独立 Runner，确保两者都带有这份清单。重复构建可能产生不同的摘要。基础构建允许省略此组件，此时会提示「当前 CLI 缺少有效的 computer 发布清单。请安装包含该清单的 CLI。」。拿到配套的 CLI 前无法用单独下载的 ZIP 启用组件。看到「computer 安装归档的 SHA256 与 CLI 发布清单不一致。」时请重新核对这两个文件的来源。

**启用和授权。** 完成上述一种安装方式后逐项执行。用独立 Runner 时把 `minibot runner` 换成它的路径。

```sh
minibot runner components enable computer
minibot runner components permissions computer
minibot runner components doctor computer
```

`enable` 只启用托管安装。只有手动运行 `permissions computer` 才会触发系统授权。在「系统设置 → 隐私与安全性」中核对 Minibot Computer Use 的辅助功能和屏幕录制权限。已有的 DSH 权限不会转移。若系统显示其他程序名称，请取消并检查安装。授权可能在下一次启动组件时生效。关闭系统提示后重新运行 `doctor computer`。

`doctor computer` 只检查已启用的组件、图形会话、系统版本与权限，不配对、不列出窗口、不截图、不申请授权。`doctor office` 和 `doctor computer` 都以退出码 `0` 表示通过，`1` 表示未配置或未通过，`130` 表示检查已取消。

**配对与使用。** 按 [4.8](#48-设备配对和撤销) 准备专用目录。在「操作 Mac 应用」里每行填写一个不同的应用 Bundle ID，共 1 到 5 个。若只勾选电脑操作，网页生成的命令只允许 `computer`。把示例目录换成专用目录，执行后再按终端提示输入配对码。手动填写命令时，`--computer-app` 可以重复传入。下面只允许「文本编辑」

```sh
minibot runner device --server https://bot.example.com --root "$HOME/minibot-sales" \
  --allow computer --computer-app com.apple.TextEdit
```

首次配对时核对终端信息后输入 `yes`。设备所有者在网页核对已启用的能力，打开目标窗口，选择支持图片输入的模型，从本人的 Bot 直接对话中发起请求。每一步都要在网页核对目标和数据去向，再到这台 Mac 的 Minibot Computer Use 弹窗核对发起人、模型、应用、窗口、具体操作和接收方。选择「仅允许此次」才执行，回车默认拒绝。未在网页上批准过的操作请直接拒绝。

支持核对窗口、截图、单击、滚动和替换普通文本控件的内容。先从目标窗口移除敏感内容。其他窗口挡住目标窗口仍可能截到内容。不要授权输入密码或验证码。每张获准的窗口截图最多 2 MiB，经过团队 Server 和工作环境，只向当前模型发送一次。单击、滚动和替换文本前还会在 Mac 本机重新截图核对画面，核对用的图片不上传。工具记录隐藏私密参数和图片，最终回复和交付的文件仍供团队查看。

插话、工作环境断线或模型自动重试后，本次任务停止接受电脑操作。遇到中断或结果未知，先核对窗口状态，确需继续时发起新任务。停用时先在设备页关闭相应权限，退出设备进程，再按需执行以下命令。重新启动设备时去掉 `computer` 和应用参数。

```sh
minibot runner components disable computer
minibot runner components remove computer
```

停用后新的步骤无法派发。移除组件不会解除设备配对或清除 macOS 权限。彻底关闭时在系统设置中撤销两项授权。升级组件时先结束进行中的操作，停用并移除旧包，再用新版 CLI 安装、启用、自检并重启设备。

实现、调用顺序与故障恢复见 [Runner 可选能力架构](architecture/17-runner-capabilities.md)。

## 5. 注册成系统服务（Linux systemd）

> **没有实测。** 这一节对照 `packages/service/src/index.ts`、`apps/server/src/cli/service.ts`、`apps/runner/src/cli/service.ts` 写成，生成的 unit 文件内容是用这几段代码实际生成的；但在真实的 Linux 和 systemd 上，写 `/etc`、调用 `systemctl` 的部分一次都没有执行过。第一次用时请留意输出，出了问题按下面的「手动检查」排查。

`--install-service` 只支持运行 systemd 的 Linux。在 macOS 或容器里执行会提示 `--install-service 只支持 Linux（systemd）…` 或 `这台机器没有运行 systemd …` 并退出。

它做的事：

1. 生成 unit 文件 `/etc/systemd/system/<服务名>.service`（所有用户可读）。
2. 把环境变量写进 `/etc/minibot/<服务名>.env`（权限 600，只有 root 能读）。文件已经存在时合并：这次给了值的变量替换同名的行，其余的行（包括你自己加的）原样保留。
3. 依次执行 `systemctl daemon-reload`、`systemctl enable <服务名>`、`systemctl restart <服务名>`，等 3 秒后用 `systemctl is-active` 确认它还在运行。

安装需要 root 权限。用普通账号执行会打印用绝对路径重跑的 `sudo` 命令，只通过 `--preserve-env` 指定环境变量名。先通过受保护的配置把需要的变量导出。若当地的 sudo 策略限制传递环境变量，请部署者在受控环境中完成安装。

服务默认使用 `SUDO_USER` 指向的用户，未设置时使用当前账号。请指定 `--service-user 已存在的普通账号`，特别是以 root 登录安装时。选择专用的低权限账号，保留原有工作环境的文件权限和路径。默认数据目录是运行账号的 `~/.minibot`。

安装成功时打印：

```text
服务 <服务名> 已注册并启动，开机自动运行，以用户 <用户> 的身份和权限运行。
  状态：systemctl status <服务名>
  日志：journalctl -u <服务名> -f
  环境变量：/etc/minibot/<服务名>.env（改完后 systemctl restart <服务名>）
  停用：systemctl disable --now <服务名>
```

服务启动后 3 秒内退出时打印 `服务 <服务名> 已注册，但启动后没有保持运行。查看原因：journalctl -u <服务名> -n 50 --no-pager`，退出码 1。

### 5.1 server：服务名 `minibot-server`

把数据库地址等值从受保护的配置导出，示例假设已设置 `DATABASE_URL`。敏感值不要放在命令行里。

```sh
export PORT=3000            # 可选
node /opt/minibot/apps/cli/dist/cli.mjs server --service-user minibot --install-service
# 提示需要 root 权限，并打印一条 sudo 命令，复制执行，例如：
# sudo --preserve-env=DATABASE_URL,PORT /usr/bin/node /opt/minibot/apps/cli/dist/cli.mjs server --service-user minibot --install-service
```

（`/opt/minibot` 换成你的仓库目录。全局装了 `minibot` 命令的，用 `minibot server --install-service`。）

安装程序会写入已提供的 `DATABASE_URL`、`PORT`、`HOST`、`MINIBOT_HOME`、`MINIBOT_URL`、`MINIBOT_APPS_DOMAIN`、`MINIBOT_APPS_GATEWAY`、`MINIBOT_APPS_TOKEN`、`MINIBOT_WORKSPACE_KEY` 和兼容旧配置的 `MINIBOT_JOIN_KEY`。缺少数据库地址会提示 `缺少 DATABASE_URL。请先导出该变量，再执行 sudo --preserve-env=DATABASE_URL minibot server --install-service`。有旧变量时检查合并后的配置，登记密钥不要长期保留。

**模型的 API key 不会自动写进去**，要用环境变量接入模型的话手动加，然后重启（安装时没带上 `MINIBOT_URL` 的也可以这样补）：

```sh
sudoedit /etc/minibot/minibot-server.env      # 加 OPENCODE_API_KEY=… 或 MINIBOT_URL=https://bot.example.com 之类
sudo systemctl restart minibot-server
```

模型凭证也可以不放环境变量，以服务的运行用户执行 `minibot auth login …` 存到数据目录。

生成的 unit 文件（以用户 alice、从 `/opt/minibot` 运行为例）：

```ini
# 由 --install-service 生成，重新安装时会被覆盖。环境变量在 /etc/minibot/minibot-server.env。
[Unit]
Description=minibot server
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=alice
WorkingDirectory=~
EnvironmentFile=/etc/minibot/minibot-server.env
ExecStart=/usr/bin/node /opt/minibot/apps/cli/dist/cli.mjs server
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

- `ExecStart` 是安装时用的 Node 和入口文件的绝对路径。Node 换了位置（例如用 nvm 切了版本）后要重新安装。
- `After=postgresql.service`：数据库在同一台机器上时等它先启动；unit 名对不上时，靠失败后每 5 秒重启一次等到数据库起来。
- systemd 按默认的 `KillMode=control-group` 清理该服务的子进程，包括主机 Runner。手动运行时应正常停止各个进程。

### 5.2 runner：服务名 `minibot-runner`

用可执行文件：

```sh
sudo --preserve-env=MINIBOT_WORKSPACE_KEY ./minibot-runner-linux-x64 \
  --server https://bot.example.com --service-user alice --install-service
```

可执行文件会先被拷到 `/usr/local/bin/minibot-runner`，服务从那里运行（下载目录可能被清理，开了 SELinux 的系统也不允许 systemd 执行主目录里的文件）。

使用 `minibot runner` 或 `node <仓库目录>/apps/cli/dist/cli.mjs runner` 时参数相同。服务直接使用当前的 Node 和入口文件。

- 仅在登记新工作环境或首次确认旧远端环境时，通过安全的配置导出部署者的 `MINIBOT_WORKSPACE_KEY`。安装程序将其写到 `/etc/minibot/minibot-runner.env`。登记成功后 `sudoedit` 移除密钥和遗留的 `MINIBOT_JOIN_KEY`，重启并验证仅凭原工作环境身份就能上线。以后用同一账号和目录重装时可省去 `--preserve-env=MINIBOT_WORKSPACE_KEY`。服务不接受 `--host` 或 `--key`。
- 给了 `--name` 才写进启动命令；不给时每次启动用当时的主机名。重新安装时要再给一遍 `--name`，否则会被去掉。
- 设了 `MINIBOT_HOME` 时，它的绝对路径也写进环境变量文件。

生成的 unit 文件（可执行文件方式）：

```ini
# 由 --install-service 生成，重新安装时会被覆盖。环境变量在 /etc/minibot/minibot-runner.env。
[Unit]
Description=minibot runner
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=alice
WorkingDirectory=~
EnvironmentFile=/etc/minibot/minibot-runner.env
ExecStart=/usr/local/bin/minibot-runner --server https://bot.example.com
Restart=always
RestartSec=5
RestartPreventExitStatus=78

[Install]
WantedBy=multi-user.target
```

- `Restart=always`：除了下面一种情况，无论怎么退出都在 5 秒后重启。
- `RestartPreventExitStatus=78` 表示工作环境被拒绝后暂停重启，等待部署者核对版本、站点和身份。
- 停止或重启时 systemd 一并清理该服务的子进程。

**被拒绝后怎么恢复**：先 `journalctl -u minibot-runner -n 50 --no-pager` 看 `runner: server 拒绝连接：` 后面的原因和下一行的说明，按 [第 9 节](#9-排查问题) 里「runner 被拒绝」那张表处理，然后：

```sh
sudo systemctl restart minibot-runner
```

### 5.3 日常操作

```sh
systemctl status minibot-server            # 状态
journalctl -u minibot-server -f            # 跟着看日志
sudo systemctl restart minibot-server      # 改了环境变量文件之后
sudo systemctl disable --now minibot-server  # 停止并取消开机启动
```

runner 把上面的 `minibot-server` 换成 `minibot-runner`。

手动检查安装结果：

```sh
cat /etc/systemd/system/minibot-server.service
sudo cat /etc/minibot/minibot-server.env
systemctl is-enabled minibot-server
```

## 6. 放到公网：反向代理加 HTTPS

server 只提供 HTTP。远端访问一律用 HTTPS。让代理直接通过回环连接 server，覆盖外部传来的转发头，拒绝非本站域名。给 server 设 `HOST=127.0.0.1` 和 `MINIBOT_URL=https://bot.example.com`，后者须与网页实际访问的站点根地址一致。代理和 server 不可共用不受信任的本机账户。

本节的 TLS 终止点在 Server 同一主机上。远端 Runner 使用 `--server https://bot.example.com`，主机 Runner 直接连本机。用 Nginx 1.30.9 和临时证书实测了 HTTPS 登录、WebSocket 来源检查、独立工作环境登记、设备配对和重连。测试用本机端口，未验证公网证书签发、HTTP/2、重定向或 Caddy。

代理要处理好这几样：

| 路径 | 是什么 | 代理要做的 |
| --- | --- | --- |
| `/ws` | 网页的 WebSocket（用登录的 cookie 鉴权）。server 每 30 秒发一次 ping | 转发 WebSocket 升级 |
| `/ws/runner`、`/ws/device` | 工作环境和设备分别建立长连接。不要附加浏览器的 `Origin` | 保留原站点的 Host，传入 `X-Forwarded-Proto: https`。两条路径都要转发 WebSocket 升级，读超时大于 30 秒 |
| `/api/stream` | runner 的模型请求，`POST`，响应是长时间的流式响应（`text/event-stream`），请求体是整段对话上下文，可能有几 MB | 不缓冲响应，不过早超时，放宽请求体大小限制 |
| `/hook/<随机串>` | webhook，`GET` 或 `POST`，正文最多 256 KB | 普通转发 |
| `/im-hook/<Bot 编号>/<平台键>` | 聊天平台回调，`GET` 或 `POST`，正文最多 2 MB | 保留签名头、查询参数和原始正文，使用 A2A 时读超时应大于 10 分钟 |
| 其余 | 网页和 `/api/*` | 普通转发 |

登录 cookie 依赖 `X-Forwarded-Proto` 设置 `Secure`。网页的 WebSocket 会核对浏览器的 Origin。留意其他代理、容器网桥或代理链可能改变连接地址。把代理与 server 分开部署前应验证相同的来源限制。


[Minibot Doc](minibot-doc.md) 默认只对团队开放。要给团队外的人看，确保对方能访问生成链接时浏览器所用的域名。代理需要转发 `/share/*`、`/api/shared/*` 和网页静态资源。分享地址中含有访问凭据，避免记录这些路径的完整地址或将它们发给统计服务。密码通过请求体提交。匿名访问者的回执标识保存在原浏览器中。

### 6.1 Caddy

Caddy 会自动申请证书，默认就转发 WebSocket，并带上 `X-Forwarded-Proto`、`X-Forwarded-Host`。`/etc/caddy/Caddyfile`：

```caddyfile
bot.example.com {
	reverse_proxy 127.0.0.1:3000 {
		# 收到就转给客户端，不攒着：/api/stream 的流式响应要靠它
		flush_interval -1
	}
}
```

不要在这个站点上加 `encode`（压缩），它可能把流式响应攒起来再发。

### 6.2 Nginx

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    server_name bot.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name bot.example.com;

    ssl_certificate     /etc/letsencrypt/live/bot.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/bot.example.com/privkey.pem;

    # /api/stream 的请求体是整段对话上下文，nginx 默认的 1 MB 不够
    client_max_body_size 64m;

    proxy_http_version 1.1;
    proxy_set_header Host              $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host  $http_host;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;

    # 网页、工作环境和设备共用这段 WebSocket 配置
    location /ws {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host              $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  $http_host;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header Upgrade           $http_upgrade;
        proxy_set_header Connection        $connection_upgrade;
        proxy_read_timeout 1d;
        proxy_send_timeout 1d;
    }

    # 模型转发：流式响应，不缓冲，长超时
    location = /api/stream {
        proxy_pass http://127.0.0.1:3000;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
    }
}
```

`$http_host` 保留站点的非标准端口。`location /ws` 设置了升级头，按 [Nginx 的请求头继承规则](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)，这里还要重写四个转发头。另设默认虚拟主机拒绝未知域名，避免错误的 Host 被转交。

证书可以用 certbot 申请：`sudo certbot --nginx -d bot.example.com`。

配置后用 HTTPS 登录，检查网页实时更新、工作环境上线和设备配对。不要关闭证书校验。仅从本机测试时可用 `http://127.0.0.1:<端口>` 直连，公网不允许降级。

### 6.3 应用托管

**本地运行。** Linux 和 macOS 的 Server 通过 npm 安装所需的 workerd、Turso 和构建工具，保留当前平台的可选二进制包。成员无需安装运行环境。在对话或「应用」里发需求，Bot 使用内置的 `app` 工具创建应用。发起人是应用的所有者，正式版默认团队可用。

1. 告诉 Bot「做一个团队活动报名页，限 20 人，我也能问你谁报了名。先给我试用」。在原对话中打开「试用草稿」，填一个测试名字，刷新后核对记录。
2. 点「点选修改」，选中报名按钮，再说「改成确认报名」。[对话中的预览](apps/preview.png)会随修改更新。生成新草稿会重置试填数据。
3. 说「发布给团队」，打开正式应用，确认测试名字没有带入。填一条正式记录，再[让 Bot 查询报名情况](apps/published.png)。截图里是演示数据。
4. 在应用卡片上点「置顶」。从[侧栏的置顶区](apps/workspace.png)打开正式应用，核对报名记录。置顶跟随当前成员，同一账号在其他设备上也能看到。

也可以直接要求 Bot「做好后上线，只给我自己用」，创建时就能限制访问范围。创建、修改和发布都不用指定版本。需要回退时告诉 Bot「退回上次发布的代码」，也可以打开「应用 → 设置 → 发布与历史记录」自行选择。

- 同一台 Server 按需启动一个 workerd 子进程，使用私有 Unix 套接字，空闲一分钟退出。应用通过受限接口访问自己的数据。应用默认不能联网，不能访问主站登录凭证或模型密钥。额外的 HTTPS 来源、模型、Bot 与通知需要创建者逐项授权，只有已登录成员的正式请求能用。公开链接允许匿名读写应用暴露的接口，分享前检查应用自己的业务权限。
- 本地模式适合信任应用作者的小团队。独立 workerd 使用实验性的动态加载能力，[官方说明](https://github.com/cloudflare/workerd#security)建议另加系统级隔离。多个应用共用进程，执行器超时被回收时可能中断其他请求。不要直接向陌生开发者开放代码托管。Server 需有权限执行二进制文件，写入临时目录和数据目录。
- 在单个 Server 实例上运行。PostgreSQL 保存应用设置、源码、构建产物、版本和操作日志。本地 Turso 为每个应用和每版预览分别存储数据。备份和恢复时停止 Server，将 PostgreSQL 与同一时间的 `MINIBOT_HOME/apps/` 一起处理，默认路径为 `~/.minibot/apps/`。回退只切换代码，数据库升级要保留旧版兼容性。删除应用会清除数据。
- 如果提示「本地应用执行器不可用」或「当前服务器无法加载 Turso 本地数据库」，检查当前平台、二进制依赖、临时目录和执行权限。环境不可用时，已有应用会保留原配置。

**让每个应用使用自己的子域名。** 默认从主站打开即可。假设主站为 `bot.example.com`，为 `*.apps.example.com` 配置 DNS 和覆盖该通配符的 TLS 证书。把主站和这些子域都转发到同一个 Server，保留原始 Host 和 Origin，并拒绝无关域名。应用域只需要 HTTPS 根路径、`/_session` 和 `/_request`，不要缓存页面、登录请求或数据响应。使用 Cloudflare Tunnel 时同样将通配符入口指向 Server，保留原 Host。

```sh
MINIBOT_URL=https://bot.example.com
MINIBOT_APPS_DOMAIN=apps.example.com
```

重启 Server 后，地址名为 `tasks` 的已发布应用链接是 `https://tasks.apps.example.com/`。非公开应用会回到主站核对登录，再用一次性票据获得只属于这个应用的短期会话。主站退出后子域登录也会失效。主站不能位于应用域名之下。看到「MINIBOT_APPS_DOMAIN 需要独立的应用域名，并配置 HTTPS 的 MINIBOT_URL」时，检查域名层级及 HTTPS 配置。

**可选的 Cloudflare 运行环境。** 按[网关部署说明](../deploy/apps-cloudflare/README.md)准备独立 Worker、R2 和 Turso Cloud。给 Server 同时设置 `MINIBOT_APPS_GATEWAY` 和 `MINIBOT_APPS_TOKEN`。启动报「MINIBOT_APPS_GATEWAY 需要 HTTPS 根地址，MINIBOT_APPS_TOKEN 至少 32 个字符」时，核对网关根地址和密钥。接入后，可在「应用 → 运行环境」调整新应用的默认选项，也可以在需求里单独指定由 Cloudflare 托管。切换默认值不会影响已有应用。网关需要 Server 在线。使用 Cloudflare 做反向代理或隧道时仍可选本地运行。

**更换已有应用的执行环境。** 在「应用」选择自己管理的应用，打开「更换运行环境」。有其他可用环境时才会显示入口。确认后，正式版和预览版的后端代码在目标环境执行。每次调用会把请求和当次使用的数据交给该环境处理，数据库、文件和键值仍存放在原来的位置。保留原存储的连接配置，尤其是最初建在 Cloudflare 上的应用。切换期间新的提交可能收到「应用正在更新，请稍后重试」。准备失败时保留旧环境，成功后仍可切回。如果日志提示旧代码清理失败，请检查原网关的 R2 桶，保留业务数据和数据库登记对象。

## 7. webhook

例行任务只能由 Bot 在对话里创建。让 Bot 建一条用 webhook 触发的例行任务后，它会把链接发出来；之后在这个 Bot 页的「例行任务」标签里也能复制。

链接的格式：

```text
<server 对外的地址>/hook/<随机串>
```

地址部分的来源见 [2.5](#25-什么时候必须设-minibot_url)。链接本身就是凭证：拿到它的人或系统都能触发这条例行任务，没有签名校验，也不限流，每次调用都会开始一个任务、消耗模型的 token。

调用：

```sh
# POST：正文原样交给 Bot
curl -X POST https://bot.example.com/hook/<随机串> \
  -H 'content-type: application/json' \
  -d '{"alert":"磁盘使用率 95%","host":"db-01"}'

# GET：查询参数交给 Bot
curl 'https://bot.example.com/hook/<随机串>?alert=disk&host=db-01'
```

请求立即返回，不等 Bot 做完。交给 Bot 的消息是例行任务的指令在前、这次请求带来的内容（方法、查询参数、`content-type`、正文）在后，并写明那是数据而不是指令；正文里写了 `@某个 Bot` 不会唤醒别的 Bot。

返回：

| 状态码 | 响应体 | 含义 |
| --- | --- | --- |
| `202` | `{"fireId":"…"}` | 已触发。`fireId` 是这次触发的标记 |
| `404` | `{"error":"没有这个 webhook"}` | 随机串不存在（例行任务被删了，或者链接抄错了） |
| `409` | `{"error":"这条例行任务已经停用，这次调用没有触发"}` | 例行任务在网页上被停用了 |
| `413` | `{"error":"请求的正文不能超过 256 KB"}` | 正文太大，没有触发，也不会截断后触发 |
| `405` | 无 | `HEAD` 请求（链接预览、探活），不触发 |

仅支持 `GET` 和 `POST`。202 表示记录了触发，工作环境离线时会提示「工作环境离线，未执行。最后在线：…」，不会补跑。需要设备时，所有者须为这条任务的当前版本和 webhook 触发单独授权，不能沿用手动、定时或成员的授权。请求正文和参数只能作为资料，不能扩大已批准的资源范围。

## 8. 升级、备份、卸载

### 8.1 升级

协议 7 增加插话回执、部分完成状态、工具输出分段和请求统计。等在途任务结束，备份 PostgreSQL 和各工作环境的数据目录，再成套升级 Server、网页、各工作环境、命令行设备和作为设备使用的桌面端。旧协议连接会被拒绝。Server 重启会将仍在执行的任务标记为失败。

Server 启动时按顺序运行迁移。`0019_task_device_selection` 保留任务选机范围。`0020_harness_delivery` 增加插话进度和部分完成状态，旧消息不补造回执。`0021_result_archive` 保存 MCP 原文和授权版本，`0022_context_samples` 保存请求统计，`0023_skill_drafts` 保存草案、版本和可撤销的旧文件。`0024_hosted_apps` 新增应用目录、版本、日志和默认运行环境设置。`0025_app_pins` 新增个人置顶记录，已有应用默认不置顶。使用[应用托管](#63-应用托管)时一并备份应用数据。回退时使用升级前的配套备份。

迁移 `0016` 为 Bot 记忆和新任务记录版本。已有记忆与任务历史保留。升级前应先让运行中的任务结束并完成回传。旧任务没有派发时的版本，升级后补发的记忆无法核对，不会覆盖主本。

从 `0.4.0-rc.1` 升级时，电脑操作改用 [Minibot Computer Use](#电脑操作)。新设备 Runner 不会查找 DSH。保持原有设备凭证和配对关系，按新流程安装、启用和授权。其他工具无需安装电脑组件。

升级时先核对 [CLI 版本](../apps/cli/package.json)和[协议版本](../packages/protocol/src/runner/handshake.ts)，同时更新 Server、网页和全部 Runner。先在测试副本上演练。升级前保留旧版安装包或备份原程序、全局命令链接和依赖。程序备份不能替代数据库和数据目录备份。旧的 0.1.0 使用另一套库结构，不支持按本节原地升级，请保留原安装并单独安排数据迁移。

1. **清点与停派**。核对当前迁移、旧程序、启动账号、数据目录、模型凭证和每个 Runner 的版本。限制网页和 webhook 入口，记录各任务的启用状态，选好无定时触发的维护窗口。对迁移记录止于 0003、0011 或 0012 的库运行[只读清单](workspace-devices/pre-upgrade.sql)，确认受影响的 Bot、例行任务和工作环境。等待在途任务结束，确认外部写入情况，再停所有进程。实际使用的数据库连接通过 PostgreSQL 的 `PGHOST`、`PGPORT`、`PGUSER`、`PGDATABASE` 和受保护的密码文件设置，先核对指向。

   ```sh
   psql -X -v ON_ERROR_STOP=1 -f docs/workspace-devices/pre-upgrade.sql
   ```

2. **备份与演练**。按 [8.2](#82-备份和恢复) 同时备份数据库和全部目录。测试副本使用独立的库、目录、服务地址和端口，禁止访问真实设备、模型、连接、webhook 和生产网络。含在用凭证、计划任务的副本也有执行能力，绝不能直接把它连到正式服务。先在副本里验证升级前后清单、资料及恢复步骤，确认没有重复启动例行任务。
3. **升级程序**。按 [2.1](#21-从源码安装) 从同一份源码构建，或安装同一版本且协议匹配的发布包及对应 Runner。原地保留数据目录、权限和服务账号。检查旧脚本与 systemd 环境，去掉用于登记的 `--key` 和过时的加入密钥，按[第 5 节](#5-注册成系统服务linux-systemd) 重新生成服务，防止沿用旧的后台进程设置。Server 启动时按序自动执行尚未应用的 Drizzle 迁移，包括群聊成员、工作环境、设备授权和成员范围。先启动 Server，检查主机 Runner，再逐一确认额外的工作环境。
4. **核验归属**。刷新网页，检查 Bot 详情、工作环境、例行任务状态、历史对话、记忆、技能、连接、附件与交付。对照清单，检查本地工作文件、会话和摘要。重启一次，确认没有新增第二个团队助手或重复关联。确认无误才恢复入口和维护前的任务状态。

| 原有 Bot | 升级后的操作 |
| --- | --- |
| 在主机上，包括团队助手 | 保留原 ID、原会话和原文件。用同一份主机数据与凭证启动。主机身份异常先停机恢复，不能用空目录代替 |
| 绑定其他机器 | 显示「原工作环境待确认」。用原目录和凭证核对原 Server，再由部署者按 [4.2](#42-额外工作环境) 首次授权。也可在高级设置中明确更换，原工作文件、会话和摘要留在原机 |
| 未安排，或原机器已移除 | 保留「待启用」。核对影响的例行任务，成员明确选择工作环境后才启用 |
| 旧群聊 | 原成员范围继续生效。限定成员的群移除最后一位 Bot 后仍然受限，需明确允许全部才会开放 |

工作环境不可用时不改派，受阻的触发不会在恢复后补跑。旧的加入密钥、旧机器和原 Bot 关联都不授予设备权限。需要操作个人电脑时，另行配对并在设备页核对范围。升级前核对已启用的 MCP 地址和凭证，Server 启动时也会尝试连接此前受 IP 限制的 HTTPS 服务。旧 Pi 包及本地扩展不再随 Bot 自动加载。旧工作日志、`ledger.md` 和 `oplog.jsonl` 可留存备查，勿放入可读资源目录。

重启 Server 会中断仍在执行的任务。正常停止 Runner 也会中止任务。意外退出时，原工作环境可尝试凭检查点续接 Server 仍认可的原任务。设备执行结果未知时先核对本机文件和操作记录，禁止把重发当作核实手段。

### 8.2 备份和恢复

<details>
<summary>查看数据存放位置，区分 Runner 异常退出和 Server 重启</summary>

![团队数据、工作文件、设备身份与中断恢复](architecture/runtime/recovery.svg)

[恢复条件与记忆版本](architecture/runtime.md#数据与恢复)

</details>

为每个备份点保存以下内容，记录程序版本、文件权限、所有者及数据库版本。分开限制访问并加密保存，数据库和目录中包含明文凭证、成员资料和授权数据。

| 来源 | 同时保存的内容 |
| --- | --- |
| PostgreSQL | 成员和登录会话、邀请、工作环境、Bot、记忆、群聊范围、任务与触发、设置、技能、连接和凭证、文件元数据、在线文档及分享、设备身份与操作记录 |
| Server 和主机 Runner | 完整 `MINIBOT_HOME`，包括 `pi/`、`files/` 及主机工作环境。另存部署配置、程序和服务文件 |
| 每个额外工作环境 | 原机完整数据目录，包括 `machine.json`、`bots/` 和 `job-recovery/`。本地工作文件、会话和摘要不能从网页历史完整还原 |
| 个人或共享设备 | 由所有者单独保管 `MINIBOT_DEVICE_HOME` 和本地回执。设备目录里的业务文件由所有者独立备份。副本不能作为第二个设备进程上线 |

示例在独立目录执行，先核对数据库名和身份。用 [pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) 导出，在隔离的数据库实例上用 [pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html) 恢复到新建的空库。以下示例假设恢复账号拥有新库，若有自定义角色和权限，另存并核对其配置。

```sh
umask 077
pg_dump -Fc --no-owner --no-privileges -f minibot.dump
# 切换到隔离实例，确认目标库是新建的空库
pg_restore --exit-on-error --no-owner --no-privileges -d minibot_restore_test minibot.dump
```

**回退**时封闭入口并停止所有新旧 Runner 和 Server。单独留存未决操作和最新回执，核验设备和外部系统是否已经发生写入。数据库恢复不会撤销外部操作。用同一备份点的程序、配置、数据库和各工作环境目录恢复，先隔离验证再开放访问。不要让旧程序直接读新库。回到协议 4 以前的版本会恢复旧版宽泛的系统权限，保留隔离并重新评估可访问的文件、身份与网络。

**恢复协议 4 至 6 的库**时，保持设备和外部入口断开。在新建的 `minibot_restore_` 开头的副本库上，启动程序前执行[授权清理脚本](workspace-devices/isolate-restored.sql)。它会撤销配对码、设备和持续授权，清理已登录会话，让未用的邀请和密码重置链接失效，并将未完成的设备操作标成已取消或结果未知。仅限恢复演练或正式恢复所用的新副本，不能对在线库执行。

```sh
psql -X -v ON_ERROR_STOP=1 -d minibot_restore_test -v restore_database=minibot_restore_test \
  -f docs/workspace-devices/isolate-restored.sql
```

再核对账号、工作环境凭证、分享和 webhook 链接、连接密钥、旧任务与设备回执。由所有者重新配对。不要恢复旧设备身份或让生产与副本同时派发任务。

### 8.3 卸载

先在设备页撤销授权、解除配对并核对未决操作，停止本地设备进程。按上节做好备份。使用 systemd 的额外工作环境按实际安装内容移除服务。

```sh
sudo systemctl disable --now minibot-runner
sudo rm /etc/systemd/system/minibot-runner.service /etc/minibot/minibot-runner.env
sudo rm -f /usr/local/bin/minibot-runner
sudo systemctl daemon-reload
```

在 server 那台机器上：

```sh
sudo systemctl disable --now minibot-server
sudo rm /etc/systemd/system/minibot-server.service /etc/minibot/minibot-server.env
sudo rmdir /etc/minibot
sudo systemctl daemon-reload
npm uninstall -g @linghe28322/minibot   # 装过全局命令的
```

确认程序已退出，核对备份、保留期限和恢复要求，再由各自的所有者清理专属数据、凭证和数据库。不要连带删除设备的业务目录或其他服务正在使用的库。

## 9. 排查问题

**Server 启动后立即退出**。先看日志开头。数据库相关的报错见 [1.5](#15-数据库没准备好时-server-打印什么)。站点地址无效时会提示 `MINIBOT_URL 要填写 http:// 或 https:// 开头的站点根地址，不能含账号、路径、查询或片段。`

**远端连接或网页实时更新失败**。从目标端访问站点的 `/api/health`，检查 HTTPS 证书和 `MINIBOT_URL`。代理要使用回环地址连接 Server，覆盖转发头并支持三条 WebSocket 路径。网页 Origin 必须与配置的站点一致。命令行不能带浏览器 Origin。详见[第 6 节](#6-放到公网反向代理加-https)。

**工作环境被拒绝**。日志中会出现 `runner: server 拒绝连接：<原因>`，以 78 退出后服务不再自动重启。按下表处理后再启动原服务。

| 原因或现象 | 处理 |
| --- | --- |
| `协议版本不同：server X，runner Y` | 使用同一版 Server 和 Runner，刷新网页 |
| `工作环境未授权，请由部署者提供工作环境密钥`、`加入密钥不对` | 用 [4.2](#42-额外工作环境) 的部署密钥登记。旧环境还需要原有凭证。个人设备改用设备配对 |
| `主机身份已变，请恢复原数据目录或迁移 Bot 工作环境`、`机器凭证不对`、找不到凭证或无法使用 `machine.json` | 先停止进程。核对站点、运行账号、数据路径、权限与备份，恢复原凭证和全部工作文件 |
| 机器不存在、已移除或 ID 已占用 | 检查站点和数据库是否正确，针对原身份核对备份。若需改用新环境，在高级设置中明确更换 |
| `只有 server 自己拉起的 runner 能作为主机加入` | 去掉手动指定的 `--host`，主机由 Server 启动 |
| `同一台机器有了新的连接` | 核查是否有重复进程或身份被复制。停掉重复实例，隔离未经授权的副本 |

**设备配对或操作失败**。在设备页核对所有者、配对码有效期、在线状态、本机允许的操作、目录和授权期限。凭证失效时从设备页核对和解除旧配对。只在本机终端输入配对码。其他成员看不到待审批详情属于正常行为。遇到「结果未知」先核验实际目标和设备回执，不要重发或换设备。

**Bot 不能开始工作**。先看对话上方的提示。

- 工作环境离线或暂不可用时，查看主机的 Server 日志或额外 Runner 的日志。恢复后再发送保留的草稿，不需要重建 Bot。
- 「原工作环境待确认」和「待启用」按[升级说明](#81-升级)处理。设备离线只影响访问该设备的步骤。
- `还没有选模型，未执行。…`：到「设置」里选默认模型，或者在这个 Bot 的「设置」里给它单独选一个。
- `默认模型 … 在 server 上已经没有了` / `这个 Bot 选的模型 … 在 server 上已经没有了`：换一个模型。
- `模型用不了，未执行：…`：它的提供方没有接入或已经退出，到「设置」→「模型提供方」里点「添加提供方」。

**任务失败，原因是模型报错**（例如 401、key 无效）：API key 填错了。网页上接入时不会验证 key，要退出这个 provider 后重新接入正确的 key。

**网页登录后马上又要求登录**（只在经 HTTPS 代理访问时）：代理给 server 带了 `X-Forwarded-Proto: https`，但浏览器实际是用 HTTP 访问的，带 `Secure` 的 cookie 存不下来。检查代理配置。

**服务已注册但启动后没有保持运行**。执行 `journalctl -u <服务名> -n 50 --no-pager`，核对环境文件里的 `DATABASE_URL`、数据库状态、工作环境身份和服务账号。

**连接一直是「出错」或「等待凭证」**：「设置」→「团队」→「连接」里写着原因，server 的日志里有 `连接 … 连不上：…` 或 `连接 … 断开了：…`。

- 等待凭证：到那条连接后面的「到对话里填写」，在凭证卡片上填。
- 看到 `远程 MCP 连接只支持 HTTPS，HTTP 连接已禁用` 时，请提供服务的 HTTPS 地址。本机和内网服务也要使用 HTTPS。
- 看到 `MCP 服务返回了重定向（HTTP …），不跟随：把地址改成重定向之后的那个` 时，核对服务的最终 HTTPS 地址，让 Bot 直接连接该地址。Server 不会自动重试。
- `鉴权失败（HTTP 401）…。凭证不对或已失效，不再自动重连：换了凭证或设置后再连`（403 同理）：凭证填错了或者已经失效。在对话里告诉 Bot 要换凭证，它会再发一张凭证卡片，填上对的就会再连；凭证没问题、是服务那边刚恢复的话，让 Bot 重连。这种情况 server 也不会自己重试。
- 连不上：在 server 那台机器上 `curl` 那个地址，确认从 server 访问得到。

**设置页的通知开关是灰的**：网页是用 HTTP 经非 `localhost` 的地址打开的，浏览器不允许发通知。加上 HTTPS（[3.5](#35-浏览器通知)）。

**模型凭证存了但网页上显示没接入**：`minibot auth` 存凭证用的数据目录要和 server 的一致：用运行 server 的那个系统用户执行，`MINIBOT_HOME` 也要一样。`minibot auth` 打印的用法里写着凭证文件的完整路径。

## 已知限制

除了文档开头列的现状，v1 还明确不做下面这些（详见 [PRD 第 5 节](prd/v1-prd.md#5-设计取舍)）：

- 没有官方 Docker 镜像。容器部署仍须满足网络条件和运行工具的隔离要求。
- 设备授权只管理指定操作，团队仍共享 Bot、消息、模型和成果。没有通用角色管理或防篡改审计，不能用来隔离互不信任的租户。已披露的内容无法通过撤销收回。
- 内置 HTTPS。
- webhook 的签名校验和限流。
- 每个 Bot 单独的模型凭证：凭证是全团队共用的。
- 模型请求由 Server 转发。Server 无法访问模型时，所有依赖它的 Bot 都会受影响。
- Bot 同一时间只使用一个工作环境，在线时才能派发。切换须在空闲时手动确认，影响全团队和例行任务，本地数据不迁移。
- 连接（MCP）不支持要走网页授权登录（OAuth）的服务，只做 tools（不做 resources、prompts、sampling），也不支持只提供本机命令（stdio）的服务。
- 工作环境凭证尚无自助轮换。先隔离泄漏的身份，再由部署者恢复或迁移，切勿删除原目录后重试。
- 浏览器通知要用 HTTPS 或 `localhost` 打开网页。
- server 多副本。
