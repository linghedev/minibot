# 部署 minibot

这份文档按实际操作的顺序写：准备 Node 和 PostgreSQL，安装并启动 server，在网页上完成首次设置，加其他机器，注册成系统服务，放到公网，以及升级、备份、卸载和排查问题。

本文对应 0.3。从 0.2.x 升级不用换库，数据库自动迁移。**从 0.1.0 升级要建一个新库，旧数据不保留**，server 和所有 runner 要一起升级，见 [8.1](#81-升级)。

## 先看现状

- **安装包在 GitHub 的发布页上**：`npm install -g https://github.com/linghedev/minibot/releases/latest/download/minibot.tgz`（[2.2](#22-用-npm-安装)）。npm 上的 `@linghe28322/minibot` 还停在 0.1.0，不要从那里装。本文的命令示例大多按从源码运行来写（`node apps/cli/dist/cli.mjs …`）：用 npm 装的，把这一段换成 `minibot …` 就行，其余一样。
- **runner 的可执行文件可以下载**：在 [GitHub 的发布页](https://github.com/linghedev/minibot/releases)，Linux x64、Linux arm64、macOS（Apple 芯片）各一个文件（[4.3](#43-方式二可执行文件机器上不用装-node)）。
- **没有在 Linux 上实际运行过**。开发和验证都在 macOS arm64 上完成。Linux x64、arm64 的 runner 可执行文件只确认能编译出来；`--install-service`（systemd）读写 `/etc`、调用 `systemctl` 的部分一次都没有真正执行过。本文里 Linux 和 systemd 的步骤是对照代码写的，没有实测。
- **用订阅账号登录模型没有走到底**：只验证到「去浏览器授权」那一步。用 API key 接入是完整验证过的，建议先用 API key。
- **没有任何安全隔离**：Bot 以 runner 所在系统用户的全部权限操作机器，所有成员权限相同，webhook 链接本身就是凭证，主机上的 Bot 读得到 server 的模型凭证。凭证卡片上填的值明文存在数据库里（[2.6](#26-连接mcp和凭证)）。server 只提供 HTTP，放到公网必须自己加 HTTPS（[第 6 节](#6-放到公网反向代理加-https)）。详见仓库 [README](../README.md) 开头。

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
pnpm pack                                   # 生成 linghe28322-minibot-0.0.0.tgz
npm install -g ./linghe28322-minibot-0.0.0.tgz
minibot                                     # 打印用法
```

npm 可能提示 `protobufjs` 的安装脚本被拦下了，这个脚本只做版本检查，不需要运行。

### 2.2 用 npm 安装

不想克隆仓库的，直接装发布好的包（需要 Node 22.19 或更高版本，不需要 pnpm）。安装包放在 GitHub 的发布页上，文件名是 `minibot.tgz`：

```sh
curl -fL -o minibot.tgz https://github.com/linghedev/minibot/releases/latest/download/minibot.tgz
npm install -g ./minibot.tgz
```

先下载再安装，是因为新版的 npm（12 起）默认不让直接从网址安装（报 `Refusing to fetch`）；装完后 `minibot.tgz` 可以删掉。这样装的是最新的一版。要装指定的版本，把地址里的 `latest/download` 换成 `download/v<版本号>`，如 `…/releases/download/v0.2.0/minibot.tgz`。安装时 npm 还要从 npm 仓库下载依赖，机器要能访问 GitHub 和 npm 仓库。npm 上的 `@linghe28322/minibot` 还停在 0.1.0：`npm install -g @linghe28322/minibot` 装到的是旧版本，和 0.2 以后的 server、runner 不能一起用。

装好后命令是 `minibot`：`minibot server`、`minibot runner …`、`minibot auth …`、`minibot reset-password …`。

### 2.3 启动

```sh
DATABASE_URL=postgres://minibot:换成你的密码@127.0.0.1:5432/minibot \
  node apps/cli/dist/cli.mjs server
```

正常启动时打印：

```text
server: http://localhost:3000（加入密钥在网页的「设置」里查看）
runner 已连接：主机（<机器 id>）
runner: 已连接 http://127.0.0.1:3000
```

第一行之后，server 会在本机拉起一个 runner 子进程（主机 runner），后两行是它连上的日志。它以 server 的系统用户运行，用同一个数据目录。server 退出时它也会退出；它意外退出时 server 在 1 秒后重新拉起它。

第一次启动（或者数据目录被清掉之后）主机 runner 要先作为新机器加入，多打印两行：

```text
server: http://localhost:3000（加入密钥在网页的「设置」里查看）
新机器加入：主机（<机器 id>），是主机
runner 已连接：主机（<机器 id>）
runner: 已作为新机器加入，机器凭证存在 /home/alice/.minibot/machine.json，以后用它连接
runner: 已连接 http://127.0.0.1:3000
```

主机 runner 加入时用的不是团队的加入密钥，是 server 每次启动时随机生成、只经环境变量交给它的一把；加入之后它和别的机器一样用 `machine.json` 里的机器凭证连接（[4.7](#47-机器凭证machinejson)）。

Bot 加过连接（MCP）时，启动后 server 还会去连它们，每条打印一行结果，见 [2.6](#26-连接mcp和凭证)。

加入密钥不会打印到日志里，在网页的「设置」→「团队配置」里查看。端口已经被别的进程占用时，server 打印 `端口 … 已经被别的进程占用。结束那个进程，或者用环境变量 PORT 换一个端口。` 并退出。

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
| `PORT` | HTTP 端口，网页、接口、两个 WebSocket 入口、webhook 都在这一个端口上 | `3000` | 3000 被占用时 |
| `HOST` | 监听哪个地址。放在同一台机器的反向代理后面时设成 `127.0.0.1` | 不设，监听全部网络接口 | 一般不设 |
| `MINIBOT_URL` | server 对外的地址，例如 `https://bot.example.com`。加机器的命令、Bot 给出的 webhook 链接都用它拼。必须以 `http://` 或 `https://` 开头，结尾的 `/` 会被去掉 | 不设，按请求推断（见下） | 浏览器访问 server 用的地址，和其他机器、外部系统访问它用的地址不一样时 |
| `MINIBOT_HOME` | 数据目录：模型凭证在 `<数据目录>/pi/`，主机 runner 的数据也在这里 | `~/.minibot` | 想放在别处时 |
| `MINIBOT_JOIN_KEY` | 盖过数据库里的加入密钥（不改数据库里的值）。设了之后新机器加入时要用这个值（已经加入的机器用各自的机器凭证，不受影响），网页上也不能再更换加入密钥 | 不设，用数据库里的（第一次启动时随机生成，可以在网页上更换，见 [4.1](#41-加入密钥)） | 一般不设 |
| 模型的环境变量 | pi 认的 provider 环境变量，例如 `OPENCODE_API_KEY`、`ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`DEEPSEEK_API_KEY`、`OPENROUTER_API_KEY`。设了的 provider 自动算「已接入」 | 不设 | 想用环境变量而不是网页接入模型时（[3.2](#32-接入模型)） |

主机 runner 继承 server 的环境变量，但会去掉 `DATABASE_URL` 和所有被 pi 当成模型凭证的变量，主机上的 Bot 执行的命令里读不到它们（不过仍然读得到 `<数据目录>/pi/auth.json`，见 README 开头）。

runner（`minibot runner` 或 `minibot-runner`）读的：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `MINIBOT_JOIN_KEY` | 加入密钥，等同于 `--key`；命令行同时给了 `--key` 时以命令行为准。只在这台机器第一次加入时用到，之后用机器凭证连接（[4.7](#47-机器凭证machinejson)）。runner 读完后把它从自己的环境里删掉，Bot 执行的命令读不到 | 无 |
| `MINIBOT_HOME` | 数据目录 | `~/.minibot` |
| `PI_CODING_AGENT_DIR` | runner 的 Pi 目录，存放包配置、扩展、技能、`web-search.json` 和网页缓存。不会改变 server 存放模型凭证的目录。 | `<数据目录>/pi` |

runner 已内置 [pi-web-access](https://github.com/nicobailon/pi-web-access)。直接让 Bot 搜索或读取网址即可，机器需要能访问搜索服务和目标网页。未配置密钥时可通过 Exa MCP 搜索，服务可能限流。搜索词、要核查的说法和网址可能发给外部服务，工作记录会显示相关内容。

要限制搜索提供商，例如只用 Exa，可在运行 Bot 的机器上把下面的设置合入 `<数据目录>/pi/web-search.json`（若设置了 `PI_CODING_AGENT_DIR`，则用该目录）。配置对这台 runner 上的所有 Bot 生效。搜索提供商的用量与 server 上的模型用量分开计算。

```json
{ "webSearch": { "allowedProviders": ["exa"] } }
```

如果任务报 `加载 pi 扩展失败：…`，按后面的报错检查配置文件的 JSON 和提供商名称。用默认配置时无需创建这个文件。

`minibot` 不读启动目录里的 `.env` 文件。`.env` 只在开发时由 `pnpm dev:server` 读取。

### 2.5 什么时候必须设 `MINIBOT_URL`

server 要在两处写出「自己的地址」：网页上加机器的命令（`--server <地址>`），以及 Bot 建 webhook 时给出的链接（`<地址>/hook/<随机串>`）。

- 设了 `MINIBOT_URL`：两处都用它。
- 没设：加机器的命令用这次网页请求推断出的地址；webhook 链接用最近一次登录过的网页请求推断出的地址（server 启动后还没有人访问过网页时，是 `http://localhost:<PORT>`）。推断的规则是：有反向代理带来的 `X-Forwarded-Proto`、`X-Forwarded-Host` 时用它们（多个值时取第一个），否则是 `http://` 加请求的 `Host`。

所以没设时，**你在 server 那台机器上用 `http://localhost:3000` 打开网页，加机器的命令和 webhook 链接里写的就是 `localhost`**，别的机器和外部系统用不了。下面这些情况都要设 `MINIBOT_URL`：

- 在 server 本机上用浏览器操作，但其他机器要经局域网 IP 或域名连它。
- 反向代理没有带 `X-Forwarded-Host`。
- 成员经 VPN、内网穿透等地址访问网页，而机器和监控系统用的是另一个地址。

改了 `MINIBOT_URL` 之后，Bot 页「例行任务」标签里显示的 webhook 链接会跟着变（链接是每次显示时拼出来的，随机串不变），但 Bot 之前在对话里发出的链接还是旧地址，之前复制到外部系统里的链接也要换掉。

server 不支持放在子路径下（例如 `https://example.com/minibot/`）：runner 连接时用的是 `/ws/runner` 这样的绝对路径。要用单独的域名或端口。

### 2.6 连接（MCP）和凭证

连接是 Bot 能调用的外部服务（有 HTTP 地址的 MCP 服务），只能由 Bot 在对话里添加和维护，在「设置」→「团队」→「连接」里可以查看所有连接，单个 Bot 的连接也能在它的详情里查看。部署时要知道的：

- **都由 server 去连。** 连接的地址由 server 那台机器去访问，所以要从 server 访问得到，机器上的 runner 不需要。
- **值的两种写法。** 请求头的值可以写成 `${secret:NAME}`（成员在对话里的凭证卡片上填，默认的做法）或直接写的值（只用于不敏感的内容）。不能引用 server 的环境变量：连接的地址由 Bot 定，Bot 又可能被网页、文件里的内容诱导，能引用的话一条请求头就能把它们发到任意地址。
- **不跟随重定向。** 跟随的话，请求头里的凭证会被带到别的地址。服务返回 3xx 时这条连接是「出错」，原因写 `MCP 服务返回了重定向（HTTP 301 到 https://…），不跟随：把地址改成重定向之后的那个`，让 Bot 把地址改成「到」后面的那个。
- **凭证存在数据库里，明文。** 凭证卡片上填的值存在 `connection_secrets` 表里，不加密；不会出现在对话、模型的请求、任何一台机器上，也不会出现在接口、工具结果和日志里。数据库的备份文件和数据库的访问权限都要当成密钥对待：能读这个库的人就读得到全部凭证。连接被删掉时它的凭证一起删。
- **server 的日志。** server 每次去连都打印一行结果（`github` 是连接的名称）：

  ```text
  连接 github 已连上，提供 12 个工具
  连接 github 连不上：<原因>
  连接 github 断开了：<原因>
  ```

  server 启动时去连全部启用的连接。每条连接每 30 秒 `ping` 一次，`ping` 不通、调用时连不上都算断开。断开了和连不上的按 1～60 秒退避自动重连；等待凭证、已停用、服务返回了重定向、鉴权失败（HTTP 401、403），这几种不重试，等填了凭证、改了连接或者让 Bot 重连时再连。原因里出现的凭证会被换成 `***`。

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

- **修改密码**：「设置」→「账号与安全」→「修改密码」，填现在的密码和两遍新密码（至少 8 位）。改好之后，你在别的浏览器和电脑上的登录全部失效，当前这个不受影响。
- **忘了密码**：产品不发邮件，有两条路。
  - 请任何一个同事在「设置」→「成员与邀请」里点你那一行的「生成重置链接」，把链接（`<网页地址>/reset/…`）发给你。打开后设新密码就直接登录了。链接 24 小时有效、只能用一次；再生成一条时，之前没用过的作废。重置之后你原来的登录全部失效。
  - 谁都登不上时（只有一个成员，或者大家都忘了），在 server 那台机器上执行 `minibot reset-password <邮箱>`，它打印一条同样的重置链接。它直接连数据库，不需要 server 正在运行，但要和 server 用同样的环境变量：`DATABASE_URL`（必填）、`MINIBOT_URL`（链接里的地址；没设时用 `http://localhost:<PORT>`，并提示你换成浏览器访问 server 用的地址）。邮箱不存在时打印 `没有邮箱是 … 的成员。` 并列出现有成员的邮箱，以非零状态退出。

    ```sh
    DATABASE_URL=postgres://minibot:密码@127.0.0.1:5432/minibot minibot reset-password boss@example.com
    # 装成了系统服务时，环境变量在只有 root 能读的文件里，用 Node 读进来：
    sudo node --env-file=/etc/minibot/minibot-server.env /opt/minibot/apps/cli/dist/cli.mjs reset-password boss@example.com
    ```

- **移除成员**：「设置」→「成员与邀请」里别人那一行的「移除」。所有成员都可以移除别人，但不能移除自己（避免把团队锁在外面）。被移除的人账号删除，登录立即失效，开着的网页回到登录页；这个成员生成的、还没用过的邀请链接和重置链接一起作废，在对话里说过的话留着，显示成「已离开的成员」。
- **删除群聊**：点群聊页顶上的群聊名，菜单里「删除这个群聊」。确认弹窗写明会删掉多少条消息、哪些把结果发到这里的例行任务；在里面执行中的任务先停止。所有成员都看不到它了，正开着它的人回到首页。Bot 自己的对话不能删，它跟着 Bot 走，删除 Bot 时一起删。

### 3.5 浏览器通知

每个成员可以在「设置」→「通用」→「通知」里打开「在这个浏览器里接收通知」：网页不在前台时，任务结束、有凭证卡片要填时弹一条系统通知。开关只存在这个浏览器里。

浏览器只允许 HTTPS 或 `localhost` 打开的网页发通知。用 `http://192.168.1.10:3000` 这样的地址打开时，开关是禁用的，下面写着「这个浏览器现在不能发通知。用 HTTPS 打开网页才能接收通知。」要用通知，按 [第 6 节](#6-放到公网反向代理加-https) 加上 HTTPS。浏览器拒绝过授权时，写的是「浏览器拒绝了通知。到浏览器的网站设置里允许这个网址发通知，再回来打开。」

## 4. 加机器

### 4.1 加入密钥

一台新机器第一次连 server 时要带加入密钥，全团队共用一把。在网页的「设置」→「团队配置」里查看（不会出现在 server 的日志里）。机器页的「加一台机器」弹窗里给出的命令已经带上了它和 server 的地址。加入之后，server 发给这台机器一份只属于它的机器凭证，以后它用机器凭证连接，不再用加入密钥（[4.7](#47-机器凭证machinejson)）。

**更换加入密钥**（例如密钥泄露了）：「设置」→「团队配置」→「更换加入密钥」，会生成一把新的，立刻生效。后果：

- 只有之后加入的新机器要用新密钥。
- 已经加入的机器（连着的、离线的、主机）用各自的机器凭证连接，不受影响，不用改任何设置。装成服务的机器上 `/etc/minibot/minibot-runner.env` 里留着的旧密钥用不到了，可以不管；以后重新安装服务时带上新的 `--key`。
- 拿到旧密钥的人不能再加入新机器，但更换加入密钥不会让已经加入的机器失效。要让某台机器不能再连，在网页的「机器」里移除它（[4.8](#48-移除机器和重新加入)）。

server 设了环境变量 `MINIBOT_JOIN_KEY` 时，生效的是它，网页上不能更换（设置页显示一行说明）；要换就改 server 的环境变量后重启 server。

那个弹窗里有两条命令，都可以直接用：一条下载可执行文件（`curl … minibot-runner`，机器上不用装 Node），一条是先 `curl` 下载 `minibot.tgz`、再 `npm i -g ./minibot.tgz`（从发布页装，见 [2.2](#22-用-npm-安装)），之后 `minibot runner …`（机器上已经有 Node 的）。下面分别说明这两种方式，以及从源码运行的写法。

### 4.2 方式一：用 Node 运行（机器上要有 Node 22.19+）

在要加入的机器上按 [2.1](#21-从源码安装) 从源码构建（或者把在别处 `pnpm pack` 出来的 `linghe28322-minibot-0.0.0.tgz` 拷过来 `npm install -g`），然后：

```sh
node apps/cli/dist/cli.mjs runner --server http://192.168.1.10:3000 --key <加入密钥>
# 装成全局命令之后：
minibot runner --server http://192.168.1.10:3000 --key <加入密钥>
```

第一次连上时 runner 打印：

```text
runner: 已作为新机器加入，机器凭证存在 /home/alice/.minibot/machine.json，以后用它连接
runner: 已连接 http://192.168.1.10:3000
```

server 的日志里同时打印 `新机器加入：<机器名>（<机器 id>）` 和 `runner 已连接：<机器名>（<机器 id>）`。机器出现在网页的机器列表里。这时它上面还没有 Bot，在机器页给它新建一个。

之后再启动时 runner 用 `machine.json` 里的机器凭证连接，只打印 `runner: 已连接 <server 地址>`，不需要再带加入密钥（带了也不用）。`machine.json` 不要拷到别的机器上，见 [4.7](#47-机器凭证machinejson)。

### 4.3 方式二：可执行文件（机器上不用装 Node）

可以直接下载发布好的文件（见本节末尾的命令），也可以自己编译。自己编译：在装了 Bun 的开发机上，从源码目录执行：

```sh
pnpm build:runner                # 编译全部平台
pnpm build:runner linux-x64      # 只编译一个平台；可选 linux-x64、linux-arm64、darwin-arm64
```

产物在 `apps/runner/dist/minibot-runner-<平台>`，每个约 85～110 MB，里面带着 Bun 的运行时。编译别的平台时 Bun 要下载那个平台的运行时，要能访问外网。Linux 的版本动态链接 glibc，Alpine 这类用 musl 的系统跑不了；x64 用的是不要求 AVX2 的 baseline 版本。v1 只打算发布 Linux x64 和 arm64 两个平台，macOS arm64 的版本只给开发验证用。

拷到目标机器上运行：

```sh
chmod +x minibot-runner-linux-x64
./minibot-runner-linux-x64 --server http://192.168.1.10:3000 --key <加入密钥>
```

可执行文件和 `minibot runner` 跑的是同一份代码，用法一样，只是没有 `runner` 这个子命令。

不想自己编译的，直接下载发布好的文件。在目标机器上执行（会按这台机器的系统和架构选文件）：

```sh
curl -fL -o minibot-runner https://github.com/linghedev/minibot/releases/latest/download/minibot-runner-$(uname -s | tr A-Z a-z)-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')
chmod +x minibot-runner
./minibot-runner --server http://192.168.1.10:3000 --key <加入密钥>
```

发布页上有三个文件：`minibot-runner-linux-x64`、`minibot-runner-linux-arm64`、`minibot-runner-darwin-arm64`。Linux 的两个需要 glibc（Alpine 这类用 musl 的系统跑不了）。

### 4.4 参数

| 参数 | 说明 |
| --- | --- |
| `--server URL` | server 的地址，必填。`http://` 会自动换成 `ws://` 连 `/ws/runner`，`https://` 换成 `wss://`。结尾的 `/` 会被去掉 |
| `--key 密钥` | 加入密钥。不给时读环境变量 `MINIBOT_JOIN_KEY` |
| `--name 机器名` | 机器在列表里的名字，默认是这台机器的主机名。之后也可以在网页上改名 |
| `--install-service` | 注册成 systemd 服务（[第 5 节](#5-注册成系统服务linux-systemd)） |
| `--service-user 用户` | 和 `--install-service` 一起用：服务以哪个系统用户运行 |
| `--version` | 打印版本号后退出 |

不想让加入密钥出现在命令行（进程列表里所有用户都看得到）时，用环境变量：

```sh
MINIBOT_JOIN_KEY=<加入密钥> minibot runner --server http://192.168.1.10:3000
```

runner 以执行它的系统用户运行，这台机器上的 Bot 就有这个用户的全部权限。

断线时 runner 继续执行手上的任务，并按 1、2、4 … 最长 30 秒的间隔重连，重连后补发断线期间的进度。

### 4.5 数据目录里有什么

runner 的数据目录是 `MINIBOT_HOME`，默认 `~/.minibot`（运行 runner 的那个用户的主目录下）：

| 路径 | 内容 |
| --- | --- |
| `machine.json` | 这台机器的 id 和 server 发给它的机器凭证，第一次加入时写下，权限 600（[4.7](#47-机器凭证machinejson)）。删掉或损坏后，这台机器只能用加入密钥作为一台新机器加入（主机除外：主机 runner 会自己重新加入，新的接替旧的，Bot 都带过去） |
| `bots/<botId>/memory.md` | Bot 记忆在这台机器上的那份。主本在 server：每次任务开始时由 runner 按 server 下发的写好，Bot 在任务里改它，任务结束时有变化就报回 server |
| `bots/<botId>/.memory-synced.md` | server 上已经有的那一版 Bot 记忆，runner 用它判断 `memory.md` 有没有还没报回 server 的修改。不要手动改 |
| `bots/<botId>/sessions/<会话 id>.jsonl` | 会话的完整记录，包括每次工具调用的输入和输出。Bot 在自己的对话、每个群聊里各有一个文件；例行任务每次触发一个新文件 |
| `bots/<botId>/skills/<名称>/` | 这个 Bot 自己的技能，取用时从 server 取来。只是缓存：每次取用时先清空再按 server 上的重写，删掉也没关系 |
| `bots/<botId>/outputs/` | 系统提示词建议 Bot 把要交付的文件写在这里（由 Bot 自己建）。交付后文件内容已经在 server 上，这里的不会自动删 |
| `builtin-skills/<名称>/` | runner 启动时写入的内置技能，重启时覆盖 |
| `pi/` | 默认的 Pi 目录，见 [4.9](#49-在机器上管理-pi-包和技能)。设置了 `PI_CODING_AGENT_DIR` 时 runner 用指定的目录 |
| `skills/<名称>/` | 团队共享的技能，取用时从 server 取来，这台机器上的 Bot 共用。同样只是缓存 |
| `attachments/<消息 id>/<文件名>` | 成员随消息发来的附件，任务开始前下载到这里，同一条消息 @ 了这台机器上的几个 Bot 时共用一份。不随任务结束删除；runner 每次准备附件时顺带清理（最多一小时一次）：7 天没动过的消息目录删掉，总量超过 1 GB 时从最旧的删起 |

server 的数据目录（同样是 `MINIBOT_HOME`，默认 `~/.minibot`）里另有 `pi/`：`auth.json`（存下的模型凭证）、`models.json`（自定义模型，可选）、`models-store.json`；以及 `files/`：成果和附件的内容（`files/<id 的前两个字符>/<id>`，文件名只存在数据库里）。`files/` 不设总量上限，网页「设置」→「团队配置」里显示它一共占了多大；删除 Bot 或对话后，团队仍能在资料库里预览和下载已交付的成果，这些文件继续占用磁盘。单独删除成果时，server 同时删除对应文件。没有被成果或消息引用的文件由 server 每小时清一次，附件上传满 24 小时才会被清理。主机 runner 和 server 用同一个数据目录，所以上表的内容也在这里。

`files/` 里是成员上传的附件和 Bot 交付的成果的原始文件：目录权限建议设成 700（`chmod 700 ~/.minibot/files`），所在的磁盘要留出余量，没有总量上限。主机上的 Bot 和 server 是同一个系统用户，读得到 server 的整个数据目录（模型凭证 `pi/auth.json`、`files/`）、server 进程的环境变量（`/proc/<server 的 PID>/environ`，里面有 `DATABASE_URL`），以及这个用户读得到的其他文件，比如开发时用的 `.env`。主机 runner 只能以 server 的系统用户运行；介意的话，不要让 Bot 在主机上干活：把自动创建的 Bot 删掉或换到别的机器，也不在主机上新建 Bot。

同一台机器上跑多个 runner（包括在 server 那台机器上再跑一个）时，每个要用不同的 `MINIBOT_HOME`。共用一个数据目录的两个 runner 是同一个机器 id：后连上的把先连着的顶掉，被顶掉的打印 `runner: server 拒绝连接：同一台机器有了新的连接` 后以 78 退出。

### 4.6 runner 的退出码

| 退出码 | 情况 |
| --- | --- |
| `0` | 收到 `SIGINT`、`SIGTERM`：先停掉执行中的任务（这些任务标成失败，原因「runner 被结束，任务中断」），再退出 |
| `78` | 被 server 拒绝，不会再自动重连：加入密钥不对、机器凭证不对或已作废（这台机器在网页上被移除了）、带了 `--host`、协议版本和 server 不同、同一台机器有了新的连接。原因打印在 `runner: server 拒绝连接：` 后面，大多数原因下一行还有一段说明该怎么做，见 [第 9 节](#9-排查问题) 的表。另外两种情况也以 78 退出：没有机器凭证、也没有给加入密钥；加入时机器凭证写不进 `machine.json`（[4.7](#47-机器凭证machinejson)） |
| `1` | 参数不对（如没有 `--server`）、`--install-service` 失败 |

### 4.7 机器凭证（`machine.json`）

每台机器第一次用加入密钥加入时，server 发给它一份只属于它的机器凭证。runner 把机器 id 和凭证存在数据目录的 `machine.json`（默认 `~/.minibot/machine.json`，权限 600），server 只存凭证的哈希。以后这台机器都用「机器 id + 机器凭证」连接。拿到加入密钥的人只能加入一台新机器，顶替不了已经加入的机器。

- **不要把 `machine.json` 拷到别的机器上**，包括拷整个数据目录、用装好的系统镜像克隆机器。两台机器会共用一个身份：后连上的那台把先连着的顶掉，被顶掉的 runner 打印 `runner: server 拒绝连接：同一台机器有了新的连接` 后以 78 退出，网页上只看得到一台。克隆出来的机器先删掉 `machine.json`，再用加入密钥启动，作为一台新机器加入。
- **备份**：`machine.json` 跟着数据目录一起备份（[8.2](#82-备份)）。备份文件要当成密钥保管：拿到它就能冒充这台机器。
- **重装系统**：先把 `machine.json` 拷出来，装好后放回原处（运行 runner 的那个用户的 `~/.minibot/`，或者同一个 `MINIBOT_HOME`），权限改成 600。这台机器还是原来那台，Bot 照常在上面。
- **凭证文件丢了**（重装系统时没留、删了数据目录）：这台机器只能作为一台新机器加入，原来的 Bot 不会跟过来。用加入密钥启动 runner；装成服务的，`/etc/minibot/minibot-runner.env` 里的加入密钥还是现在这把时直接 `sudo systemctl restart minibot-runner`，换过的带上新的 `--key` 重新安装。新机器和列表里已有的一台同名时，server 打印：

  ```text
  已经有一台叫「backup-01」的机器。如果是同一台机器重装系统或删了数据目录后重新加入，原来那条记录不会再连上，请在网页的「机器」里移除它。
  ```

  到网页的「机器」里移除原来那台（显示离线的那条），再到各个 Bot 的对话里选择新机器。
- **没有凭证、也没给加入密钥**时 runner 不去连，打印下面这段后以 78 退出（路径是这台机器上 `machine.json` 的位置）：

  ```text
  runner: 这台机器还没有加入 server（/home/alice/.minibot/machine.json 不存在或里面没有机器凭证），第一次连接要用加入密钥：--key 加入密钥，或者环境变量 MINIBOT_JOIN_KEY。加入密钥在网页的「设置」里查看。如果这台机器以前加入过、凭证文件丢了（重装系统、删了数据目录），它会作为一台新机器加入，原来那台请在网页的「机器」里移除。
  ```

- **凭证写不进去**：加入成功了但数据目录不可写时，runner 打印 `runner: 已加入 server，但机器凭证写不进 …：<原因>。修好数据目录的权限后删掉网页上新出现的这台机器，再重新启动 runner。` 并以 78 退出。照它说的做。
- **没有轮换凭证的办法。** 怀疑 `machine.json` 泄露了，按 [4.8](#48-移除机器和重新加入) 移除这台机器再重新加入。

### 4.8 移除机器和重新加入

在网页的「机器」里可以移除一台机器（主机不能移除）。它上面的 Bot 变成「没有机器」，对话、记忆、例行任务、技能、连接、成果都保留；这台机器的机器凭证作废。那台机器上的 runner：

- 在线时被立刻断开，执行中的任务记为失败，runner 打印下面两行后以 78 退出（装成服务的不会被 systemd 重新拉起）：

  ```text
  runner: server 拒绝连接：这台机器已经从 minibot 里移除，它的机器凭证已作废
  runner: 这台机器的机器 id 和机器凭证存在 /home/alice/.minibot/machine.json，它们在 server 上已经不能用了。要让这台机器重新加入：删掉这个文件，再用加入密钥启动 runner，它会作为一台新机器加入，原来的 Bot 不会跟过来；网页的「机器」里如果还留着原来那台，请把它移除。
  ```

- 离线时被移除的，下次启动时被拒绝，第一行的原因是 `server 上没有这台机器：已被移除，或者凭证不是这个 server 发的`，第二行同上，同样以 78 退出。

直接重启 runner 没有用，会一直被拒绝。要让这台机器重新加入，用运行 runner 的那个用户删掉 `machine.json`，再用加入密钥启动：

```sh
rm ~/.minibot/machine.json      # 设了 MINIBOT_HOME 的，删那个目录里的
minibot runner --server http://192.168.1.10:3000 --key <加入密钥>
```

装成服务的：`sudo -u <服务的用户> rm ~<服务的用户>/.minibot/machine.json`，确认 `/etc/minibot/minibot-runner.env` 里的 `MINIBOT_JOIN_KEY` 是现在的加入密钥（换过的带上新的 `--key` 重新安装），再 `sudo systemctl restart minibot-runner`。

它作为一台新机器加入，上面没有 Bot。要让原来的 Bot 使用它，在各自的对话里选择这台机器。

### 4.9 在机器上管理 Pi 包和技能

每台机器自带联网扩展 `pi-web-access` 和两个技能 `find-skills`、`grill-me`。

用运行这台 runner 的系统用户操作，保持 `MINIBOT_HOME` 和 `PI_CODING_AGENT_DIR` 与进程一致。扩展以这个用户的权限执行代码，这台机器上的所有 Bot 都会加载它，只安装你信任的包。

```sh
minibot runner pi install ./my-package   # 载入本地 Pi 包
minibot runner pi list                   # 列出配置的包来源
minibot runner pi update                 # 更新所有包，末尾加来源只更新指定包
minibot runner pi remove ./my-package    # 移除这个包的配置
```

独立可执行文件把 `minibot runner` 换成 `minibot-runner`。来源也可以用 Pi 支持的 `npm:` 包名或 `git:` 仓库地址，机器上需要能运行相应的 npm 或 Git 命令。Pi 把包配置记在 Pi 目录的 `settings.json`。也可以直接放入 `skills/<名称>/SKILL.md` 或 `extensions/`。默认不加载用户的 `~/.agents/skills` 和项目的 `.pi/`。

改完后重启这台 runner。主机 runner 由 server 启动，重启 server 即可。看到 `runner: 有 Pi 包尚未安装，已跳过。用 minibot runner pi list 查看配置。` 时，检查包来源和运行用户，补装后再重启。

在对话开头输入 `/` 选择技能，或直接发送 `/grill-me 帮我梳理需求`。也支持 Pi 的 `/skill:grill-me` 写法。群聊用 `@团队助手 /find-skills 找 PDF 工具`，同时提及多个 Bot 时菜单只列出它们都能用的技能。Bot 自己的技能优先于团队共享的，再依次是内置和这台机器的技能。成员技能仍由 server 按归属管理，安装和更新不需要重启。

## 5. 注册成系统服务（Linux systemd）

> **没有实测。** 这一节对照 `packages/service/src/index.ts`、`apps/server/src/cli/service.ts`、`apps/runner/src/cli/service.ts` 写成，生成的 unit 文件内容是用这几段代码实际生成的；但在真实的 Linux 和 systemd 上，写 `/etc`、调用 `systemctl` 的部分一次都没有执行过。第一次用时请留意输出，出了问题按下面的「手动检查」排查。

`--install-service` 只支持运行 systemd 的 Linux。在 macOS 或容器里执行会提示 `--install-service 只支持 Linux（systemd）…` 或 `这台机器没有运行 systemd …` 并退出。

它做的事：

1. 生成 unit 文件 `/etc/systemd/system/<服务名>.service`（所有用户可读）。
2. 把环境变量写进 `/etc/minibot/<服务名>.env`（权限 600，只有 root 能读）。文件已经存在时合并：这次给了值的变量替换同名的行，其余的行（包括你自己加的）原样保留。
3. 依次执行 `systemctl daemon-reload`、`systemctl enable <服务名>`、`systemctl restart <服务名>`，等 3 秒后用 `systemctl is-active` 确认它还在运行。

所以要 root 权限。不用 root 执行时，它不会安装，而是打印一条要你执行的 `sudo …` 命令（用绝对路径写出 Node 和入口文件，环境变量写成 `名字="$名字"` 由你的 shell 展开）。

服务默认以执行 `sudo` 的那个用户运行（取 `SUDO_USER`），`--service-user 用户名` 可以改。直接以 root 登录执行（没有经过 `sudo`）时，服务以 root 运行，Bot 就有 root 权限。服务以那个用户的主目录为工作目录，没设 `MINIBOT_HOME` 时数据目录是那个用户的 `~/.minibot`，和你手动运行时是同一个。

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

先把变量 `export` 到当前 shell（`sudo` 默认不带环境变量，打印出来的 `sudo` 命令要靠你的 shell 展开 `$DATABASE_URL`；只写在命令前面的临时变量展开不出来）：

```sh
export DATABASE_URL=postgres://minibot:换成你的密码@127.0.0.1:5432/minibot
export PORT=3000            # 可选
node /opt/minibot/apps/cli/dist/cli.mjs server --install-service
# 提示需要 root 权限，并打印一条 sudo 命令，复制执行，例如：
# sudo DATABASE_URL="$DATABASE_URL" PORT="$PORT" /usr/bin/node /opt/minibot/apps/cli/dist/cli.mjs server --install-service
```

（`/opt/minibot` 换成你的仓库目录。全局装了 `minibot` 命令的，用 `minibot server --install-service`。）

写进环境变量文件的是 `DATABASE_URL`、`PORT`、`HOST`、`MINIBOT_HOME`、`MINIBOT_JOIN_KEY`、`MINIBOT_URL` 这六个（当前环境里有值的才写）。要让 `MINIBOT_URL` 被带进去，安装时它得在环境里：用 sudo 时和 `DATABASE_URL` 一样写在 sudo 后面。缺 `DATABASE_URL` 时安装失败，提示 `缺少 DATABASE_URL。sudo 默认不带环境变量，请写在 sudo 后面：…`。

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
- 停止或重启服务时结束它启动的全部进程，包括主机 runner，以及**主机上的 Bot 在后台启动的进程**；server 崩溃时也一样。unit 里没写 `KillMode`，用的是 systemd 默认的 `KillMode=control-group`。不用 systemd、自己起 server 时，server 被 `SIGKILL` 强行结束的话，这些进程会留下来，要自己结束。

### 5.2 runner：服务名 `minibot-runner`

用可执行文件：

```sh
sudo ./minibot-runner-linux-x64 --server https://bot.example.com --key <加入密钥> --install-service
```

可执行文件会先被拷到 `/usr/local/bin/minibot-runner`，服务从那里运行（下载目录可能被清理，开了 SELinux 的系统也不允许 systemd 执行主目录里的文件）。

用 Node（`minibot runner` 或 `node <仓库目录>/apps/cli/dist/cli.mjs runner`）：同样加 `--install-service`，服务直接用当前的 Node 和入口文件，不拷文件。不用 root 执行时同样会打印要执行的 `sudo` 命令（命令里带着 `--key <加入密钥>`）。

- 加入密钥写进 `/etc/minibot/minibot-runner.env` 的 `MINIBOT_JOIN_KEY`，不写进 unit 文件。它只在这台机器第一次加入时用到，之后 runner 用 `machine.json` 里的机器凭证连接；但它一直留在这个文件里，介意的话加入后删掉这一行再重启服务（以后重新安装时要再给 `--key`）。重新安装时不给 `--key` 就沿用文件里的；文件里也没有时安装失败，提示 `缺少加入密钥，请用 --key 给出（在 Web 上查看）。`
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
KillMode=process

[Install]
WantedBy=multi-user.target
```

- `Restart=always`：除了下面一种情况，无论怎么退出都在 5 秒后重启。
- `RestartPreventExitStatus=78`：被 server 拒绝（[4.6](#46-runner-的退出码)）后**不再自动重启**，避免被移除的机器几秒后自己又加回来。
- `KillMode=process`：停止、重启服务时只结束 runner 自己，Bot 用 `bash` 在后台启动的进程留着。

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

server 只提供 HTTP。放到公网时必须在前面加一个做 HTTPS 的反向代理，否则登录密码、加入密钥、模型的 API key、对话内容都是明文传输。

> **没有实测。** 下面两份示例是对照 server 实际的路径和它认的请求头写的，没有在真实的代理上跑过。

代理要处理好这几样：

| 路径 | 是什么 | 代理要做的 |
| --- | --- | --- |
| `/ws` | 网页的 WebSocket（用登录的 cookie 鉴权）。server 每 30 秒发一次 ping | 转发 WebSocket 升级 |
| `/ws/runner` | runner 的 WebSocket，长时间连着。server 每 30 秒发一次 ping，所以连接不会长时间没有数据 | 转发 WebSocket 升级；读超时要大于 30 秒（Nginx 默认 60 秒够用，示例里设得更长是为了保险） |
| `/api/stream` | runner 的模型请求，`POST`，响应是长时间的流式响应（`text/event-stream`），请求体是整段对话上下文，可能有几 MB | 不缓冲响应，不过早超时，放宽请求体大小限制 |
| `/hook/<随机串>` | webhook，`GET` 或 `POST`，正文最多 256 KB | 普通转发 |
| 其余 | 网页和 `/api/*` | 普通转发 |

请求头：server 用 `X-Forwarded-Proto` 判断是不是 HTTPS（是的话登录 cookie 加 `Secure`），用 `X-Forwarded-Host` 和 `X-Forwarded-Proto` 推断自己对外的地址。即使代理带了这两个头，也建议设 `MINIBOT_URL=https://bot.example.com`，这样 webhook 链接不依赖最近一次是谁、从哪里打开的网页。

runner 和外部系统都用公网地址连 server：`--server https://bot.example.com`。主机 runner 不经代理，直接连 `127.0.0.1`。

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
    proxy_set_header Host              $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host  $host;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;

    # 网页和 runner 的 WebSocket：/ws 和 /ws/runner
    location /ws {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Upgrade    $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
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

server 不在标准端口（443）上对外时，把两处 `$host` 换成 `$http_host`，让端口号也带过去。

证书可以用 certbot 申请：`sudo certbot --nginx -d bot.example.com`。

最后，让 server 只接受代理从本机来的连接：给 server 设 `HOST=127.0.0.1`（见 [2 节的环境变量表](#2-安装和启动-server)），或者用防火墙挡住它自己的端口，例如 `sudo ufw deny 3000/tcp`。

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

只认 `GET` 和 `POST`。机器离线时照样返回 202，对话里会出现「机器离线，未执行。最后在线：…」，不会补跑。

## 8. 升级、备份、卸载

### 8.1 升级

#### 从协议 2 升级到协议 3

1. 等运行中的任务结束，停止旧版 runner 和 server，按[备份说明](#82-备份)备份数据库和数据目录。
2. 用同一版本的程序升级 server 和所有 runner。先启动 server，等数据库迁移完成再启动其他机器的 runner。旧版 runner 连接新版 server 时会收到 `协议版本不同：server 3，runner 2`，以退出码 78 退出。
3. 在机器页确认机器已上线。新安装时自动创建的 Bot 叫「团队助手」，已有 Bot 的名称、职责、记忆和会话不变。

新版不再生成、同步或展示机器台账，也不再为其他 Bot 建立本机目录清单。旧的 `ledger.md` 和 `bots/<botId>/bot.json` 留在原处。数据库迁移会把有内容或同步时间的副本保存到 `machine_ledger_archive` 表，保留机器 ID、名称、原文和同步时间，再从 `machines` 移除相关列。没有这类副本时不创建归档表。

#### 从 0.2.x 升级到 0.3

数据库在 server 启动时自动迁移。下面几处要知道：

- **本机命令类型的连接不再支持**，已有的在迁移时连同它们的凭证一起删掉，不能恢复。要留底的，升级前先备份数据库（[8.2](#82-备份)），或者在旧版看板的「连接」里抄下命令。
- **请求头里写了 `${env:NAME}` 的连接要改**：这种写法不再支持，升级后会原样发给服务，多半变成鉴权失败。在对话里让 Bot 把它改成 `${secret:NAME}`，再在凭证卡片上填。
- **机器上旧的 `bots/<botId>/oplog.jsonl` 不再使用**，不会自动删，可以手动删掉。执行过的命令和改过的文件在会话文件里。
- **server 和 runner 一起升级。** 协议版本没有变，旧版本的 runner 仍然连得上，但它的 Bot 加本机命令类型的连接时会等 60 秒后失败；新版本的 runner 连旧版本的 server 时加不了连接。

#### 从 0.1.0 升级到 0.2 以后的版本

0.2 和 0.1.0 不兼容，**旧数据不保留**：

- **数据库要换一个新的空库。** 0.2 重新生成了唯一的一份迁移，不迁移 0.1.0 的数据。账号、成员、机器列表、Bot、对话和消息、例行任务、团队记忆、设置（加入密钥、默认模型）都不会带过来。用 0.1.0 的旧库启动 0.2 不受支持（多半在启动时打印 `数据库迁移失败：…` 后退出，没有实测）。
- **server 和所有 runner 要一起升级。** runner 和 server 之间的协议版本从 1 变成 2。还没升级的 runner 连上来会被拒绝，打印 `runner: server 拒绝连接：协议版本不同：server 2，runner 1` 并以退出码 78 退出，不再自动重连。

步骤：

1. 停掉 server 和各台机器上的 runner（`sudo systemctl stop minibot-server`、`sudo systemctl stop minibot-runner`）。旧库想留着查看的，先 `pg_dump` 一份（[8.2](#82-备份)）。
2. 按 [1.3](#13-建用户和库) 建一个新的空库（例如 `createdb -O minibot minibot02`），把 server 的 `DATABASE_URL` 改成它；装成服务的改 `/etc/minibot/minibot-server.env`。
3. 按下面的办法升级 server，启动后用浏览器打开，像第一次安装一样走一遍首次访问（[第 3 节](#3-首次访问)）：建账号、接入模型、选默认模型。模型凭证存在 server 的数据目录里（`pi/auth.json`），不在数据库里，所以已经接入的 provider 还在，向导会跳过接入那一步。
4. 新库会生成一把新的加入密钥（server 用环境变量 `MINIBOT_JOIN_KEY` 指定了密钥的除外）。到「设置」→「团队配置」里看新的密钥，按下面的办法升级每台机器上的 runner，同时换上新密钥：装成服务的改 `/etc/minibot/minibot-runner.env` 里的 `MINIBOT_JOIN_KEY`，或者重新安装时带上 `--key`。
5. 机器重新连上后作为新机器出现在机器列表里（0.1.0 的 `machine.json` 里只有机器 id、没有机器凭证，runner 会换一个新的机器 id 用加入密钥加入，再把 server 发的凭证写回 `machine.json`），上面没有 Bot：除了首次访问时自动建在主机上的「主机」Bot，Bot 都要重新建。机器上旧的 `~/.minibot/bots/<botId>/` 目录（旧 Bot 的工作日志、Bot 记忆）不会被删，也不会被新的 Bot 用到；旧的 Bot 记忆要留的，从旧目录的 `memory.md` 里拷出来，在对话里告诉新的 Bot。

#### 一般的升级

从源码安装的：

```sh
cd /opt/minibot
git pull
pnpm install
pnpm build
sudo systemctl restart minibot-server      # 没装成服务的，结束旧进程后重新运行
```

数据库迁移在 server 启动时自动执行。

用 `pnpm pack` 装成全局命令的，在新的源码上重新 `pnpm pack`、`npm install -g ./linghe28322-minibot-<版本>.tgz`，再重启。用 npm 装的：把 [2.2](#22-用-npm-安装) 的两条命令再执行一次，再重启。

runner：

- 用 Node 运行的：和 server 一样更新代码、重新构建，然后 `sudo systemctl restart minibot-runner`。
- 可执行文件：编译新的文件，拷到机器上，重新执行一次 `sudo ./minibot-runner-linux-x64 --server <地址> --install-service`（`--name` 要再给一遍；`--key` 可以省，沿用环境变量文件里的）。它会替换 `/usr/local/bin/minibot-runner` 并重启服务。

runner 和 server 的协议版本不同时，runner 会被拒绝（退出码 78，服务不再重启）。升级 server 后，如果 runner 都连不上了，按 [5.2](#52-runner服务名-minibot-runner) 升级 runner 再重启。

重启 server 时，执行中的任务会被标成失败（「server 重启，任务中断」），不会自动重跑。重启 runner 时，它上面执行中的任务同样标成失败。

### 8.2 备份

数据分三处：

| 在哪 | 有什么 | 怎么备份 |
| --- | --- | --- |
| PostgreSQL | 账号和登录会话、邀请、机器列表、Bot（名称、职责说明、选用的模型、所在的机器、Bot 记忆的主本）、对话和群聊的全部消息、任务记录和 token 用量、例行任务、设置（加入密钥、团队记忆、默认模型、默认时区）；在线文档、数据集、历史版本、组件、模板、操作请求和分享授权、成果与附件的元数据、每个成员读到哪里；技能（含全部文件的内容）、连接和**成员填的凭证**（`connection_secrets` 表，明文） | `pg_dump -Fc -d "$DATABASE_URL" -f minibot.dump`，恢复用 `pg_restore -d <空库> minibot.dump`。备份文件里有明文的凭证，要妥善保管；能连上这个库的账号也一样 |
| server 的数据目录（默认 `~/.minibot`） | `pi/auth.json`（模型凭证）、`pi/models.json`（自定义模型）；`files/`（成果和附件的内容）；主机 runner 的全部数据（见下一行） | 拷贝整个目录。`auth.json` 里是明文凭证，备份文件要妥善保管。`files/` 要和数据库一起备份：数据库里只有元数据，少了 `files/` 成果和附件就下载不了 |
| 每台机器的数据目录（默认 `~/.minibot`） | `machine.json`（机器 id 和机器凭证）、Bot 记忆在这台机器上的那份、会话（完整工作日志）；取用过的技能和下载的附件（都能从 server 重新取到） | 拷贝整个目录。`machine.json` 是这台机器的凭证，备份要妥善保管，只能恢复到原来那台机器上（[4.7](#47-机器凭证machinejson)） |

Bot 记忆的主本在 server 的数据库里，机器上的是每次任务开始时写下的那份。会话文件丢了，Bot 会失去在各个对话里的上下文，但对话里的消息都在数据库里。`machine.json` 丢了，这台机器只能用加入密钥以新机器的身份加入，原来那台留在列表里显示离线：在网页上移除它，再把原来的 Bot 换到新的这台（[4.7](#47-机器凭证machinejson)）。

### 8.3 卸载

在每台机器上停掉 runner 并删除服务：

```sh
sudo systemctl disable --now minibot-runner
sudo rm /etc/systemd/system/minibot-runner.service /etc/minibot/minibot-runner.env
sudo rm -f /usr/local/bin/minibot-runner
sudo systemctl daemon-reload
rm -rf ~/.minibot          # 运行 runner 的用户的数据目录：Bot 记忆、会话、技能和附件
```

在 server 那台机器上：

```sh
sudo systemctl disable --now minibot-server
sudo rm /etc/systemd/system/minibot-server.service /etc/minibot/minibot-server.env
sudo rmdir /etc/minibot
sudo systemctl daemon-reload
rm -rf ~/.minibot          # 运行 server 的用户的数据目录：模型凭证、成果和附件、主机 runner 的数据
sudo -u postgres dropdb minibot
sudo -u postgres dropuser minibot
npm uninstall -g @linghe28322/minibot   # 装过全局命令的
```

最后删掉源码目录。

## 9. 排查问题

**server 启动后立即退出**：看它打印的第一段文字。数据库相关的见 [1.5](#15-数据库没准备好时-server-打印什么)。`MINIBOT_URL` 写得不对时打印 `MINIBOT_URL 要写成 http:// 或 https:// 开头的地址，现在是：…`。

**加机器的命令或 webhook 链接里是 `localhost`**：没设 `MINIBOT_URL`，而网页是从 server 本机用 `localhost` 打开的。设上 `MINIBOT_URL` 后重启 server（[2.5](#25-什么时候必须设-minibot_url)）。

**runner 日志反复出现 `runner: 连接断开，N 秒后重连`**：

- 一直连不上：`--server` 的地址从这台机器访问不到。在这台机器上 `curl <地址>/api/health`，应当返回 `{"ok":true}`。
- 能连上，过一阵就断：多半是反向代理把空闲的 WebSocket 断开了。按 [第 6 节](#6-放到公网反向代理加-https) 给 `/ws/runner` 设长的读超时。

**runner 被拒绝**：runner 打印 `runner: server 拒绝连接：<原因>`，大多数原因下一行还有一段说明，然后以退出码 78 退出，装成服务的不会自己重启。server 的日志里同时有 `拒绝 runner <机器名>（<机器 id>）：<原因>`。按下表处理，处理完重新启动 runner（装成服务的 `sudo systemctl restart minibot-runner`）。

| 原因（`拒绝连接：` 后面的原文） | 什么情况 | 怎么办 |
| --- | --- | --- |
| `加入密钥不对` | 这台机器还没加入过（或者 `machine.json` 丢了），带的加入密钥不是现在的那把，比如网页上更换过 | 到网页「设置」→「团队配置」复制加入密钥，用 `--key` 或 `MINIBOT_JOIN_KEY` 给出；装成服务的带上新的 `--key` 再执行一次 `--install-service` |
| `机器凭证不对` | `machine.json` 里的机器 id 在 server 上有，凭证对不上：文件被改过，或者是从别的机器拷来的 | 删掉 `machine.json`，用加入密钥启动，作为新机器加入，再在网页上移除原来那台（[4.8](#48-移除机器和重新加入)） |
| `server 上没有这台机器：已被移除，或者凭证不是这个 server 发的` | 这台机器离线时在网页上被移除了；或者 `--server` 连的是另一个 server，或者 server 换了一个新库 | 连错了 server 的，先改对 `--server`。确实被移除了、要加回来的，删掉 `machine.json` 再用加入密钥启动（[4.8](#48-移除机器和重新加入)） |
| `这台机器已经从 minibot 里移除，它的机器凭证已作废` | 连着的时候被成员在网页上移除了 | 要加回来的，删掉 `machine.json` 再用加入密钥启动（[4.8](#48-移除机器和重新加入)） |
| `这个机器 id 已经有一台机器，要用它的机器凭证连接` | 用加入密钥加入，报的机器 id 在 server 上已经有一台机器。正常使用遇不到 | 删掉 `machine.json`（如果有），用加入密钥重新启动，runner 会换一个新的机器 id |
| `只有 server 自己拉起的 runner 能作为主机加入` | 启动时带了 `--host`。这个参数只给 server 自己拉起的主机 runner 用 | 去掉 `--host` 再启动 |
| `协议版本不同：server X，runner Y` | runner 和 server 的版本不同 | 把 runner 升级到和 server 同一个版本（[8.1](#81-升级)） |
| `同一台机器有了新的连接` | 另一个 runner 用同一个机器 id 连上了：同一台机器上两个 runner 共用一个数据目录，或者 `machine.json` 被拷到了别的机器上 | 停掉多余的那个；拷过去的那台删掉 `machine.json`，作为新机器加入（[4.7](#47-机器凭证machinejson)） |

第一列里前六种的下一行说明：`加入密钥不对` 是 `runner: 加入密钥在网页的「设置」里查看，用 --key 或环境变量 MINIBOT_JOIN_KEY 给出；装成服务的，带上新的 --key 再运行一次 --install-service。`；`--host` 那一种是 `runner: --host 只给 server 自己拉起的主机 runner 用。在别的机器上去掉 --host 再启动。`；`这个机器 id 已经有一台机器…` 那一种是 `runner: server 上已经有一台用这个机器 id 的机器，这个 runner 没有它的机器凭证。如果这台机器以前加入过：把当时的 <machine.json 的路径> 放回来，不用加入密钥启动。否则删掉 <machine.json 的路径>（有的话）再用加入密钥启动，它会换一个新的机器 id、作为一台新机器加入。`；其余三种（机器凭证不对、server 上没有这台机器、这台机器已经被移除）都是 [4.8](#48-移除机器和重新加入) 里那段「这台机器的机器 id 和机器凭证存在 …，它们在 server 上已经不能用了。……」。

**runner 启动就退出，说 `这台机器还没有加入 server`**：这台机器没有机器凭证，又没给加入密钥，见 [4.7](#47-机器凭证machinejson)。

**机器在列表里显示离线**：在那台机器上看 runner 是否在运行（`systemctl status minibot-runner`）和它的日志。主机离线：看 server 的日志，主机 runner 的输出也在里面。

**Bot 的回复是一句说明，没有干活**：

- `还没有安排机器，未执行。请在这个 Bot 的对话里选择机器。` 打开这个 Bot 的对话，在输入框上方选择一台在线机器。
- `机器离线，未执行。最后在线：…` 表示 Bot 所在机器的 runner 没连上。等它重新上线，或在对话里点「切换机器」。
- `还没有选模型，未执行。…`：到「设置」里选默认模型，或者在这个 Bot 的「设置」里给它单独选一个。
- `默认模型 … 在 server 上已经没有了` / `这个 Bot 选的模型 … 在 server 上已经没有了`：换一个模型。
- `模型用不了，未执行：…`：它的提供方没有接入或已经退出，到「设置」→「模型提供方」里点「添加提供方」。

**任务失败，原因是模型报错**（例如 401、key 无效）：API key 填错了。网页上接入时不会验证 key，要退出这个 provider 后重新接入正确的 key。

**网页登录后马上又要求登录**（只在经 HTTPS 代理访问时）：代理给 server 带了 `X-Forwarded-Proto: https`，但浏览器实际是用 HTTP 访问的，带 `Secure` 的 cookie 存不下来。检查代理配置。

**注册服务时提示 `服务 … 已注册，但启动后没有保持运行`**：按提示执行 `journalctl -u <服务名> -n 50 --no-pager` 看原因，常见的是环境变量文件里的 `DATABASE_URL` 不对、数据库还没起来、加入密钥不对。

**连接一直是「出错」或「等待凭证」**：「设置」→「团队」→「连接」里写着原因，server 的日志里有 `连接 … 连不上：…` 或 `连接 … 断开了：…`。

- 等待凭证：到那条连接后面的「到对话里填写」，在凭证卡片上填。
- `MCP 服务返回了重定向（HTTP … 到 …），不跟随：把地址改成重定向之后的那个`：让 Bot 把连接的地址改成「到」后面的那个（常见的是 `http://` 要换成 `https://`，或者末尾少了 `/`）。这种情况 server 不会自己重试，改了地址才会再连。
- `鉴权失败（HTTP 401）…。凭证不对或已失效，不再自动重连：换了凭证或设置后再连`（403 同理）：凭证填错了或者已经失效。在对话里告诉 Bot 要换凭证，它会再发一张凭证卡片，填上对的就会再连；凭证没问题、是服务那边刚恢复的话，让 Bot 重连。这种情况 server 也不会自己重试。
- 连不上：在 server 那台机器上 `curl` 那个地址，确认从 server 访问得到。

**设置页的通知开关是灰的**：网页是用 HTTP 经非 `localhost` 的地址打开的，浏览器不允许发通知。加上 HTTPS（[3.5](#35-浏览器通知)）。

**模型凭证存了但网页上显示没接入**：`minibot auth` 存凭证用的数据目录要和 server 的一致：用运行 server 的那个系统用户执行，`MINIBOT_HOME` 也要一样。`minibot auth` 打印的用法里写着凭证文件的完整路径。

## 已知限制

除了文档开头列的现状，v1 还明确不做下面这些（详见 [PRD 第 5 节](prd/v1-prd.md#5-设计取舍)）：

- 官方的 Docker 镜像和 compose 文件。可以自己打包，但放进容器后 Bot 只能操作容器内部。
- 审批、容器或沙箱隔离、角色和权限、防篡改的审计。
- 内置 HTTPS。
- webhook 的签名校验和限流。
- 每个 Bot 单独的模型凭证：凭证是全团队共用的。
- 机器直连模型：server 连不上模型接口时，所有 Bot 都不能工作。
- 调度：Bot 同一时间只在一台机器上。任务结束后可以在对话、详情或设置里换机器。换机对全团队和例行任务生效，原机器上的本地文件不会转移。机器离线就不执行，不会自动换到别的机器，任务也不排队。
- 连接（MCP）不支持要走网页授权登录（OAuth）的服务，只做 tools（不做 resources、prompts、sampling），也不支持只提供本机命令（stdio）的服务。
- 机器凭证没有轮换的接口：只能移除这台机器再重新加入（[4.8](#48-移除机器和重新加入)）。
- 浏览器通知要用 HTTPS 或 `localhost` 打开网页。
- server 多副本。

