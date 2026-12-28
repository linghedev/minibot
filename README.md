<p align="center">
  <img src="apps/web/public/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">minibot</h1>

<p align="center"><strong>小团队的自托管 AI 助手。在群聊里分工，共同维护一份文档。</strong></p>

<p align="center">
  简体中文 · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/guide.md">使用指南</a> ·
  <a href="docs/deploy.md">部署</a> ·
  <a href="docs/architecture/runtime.md">架构</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

周会前，把会议记录贴到群里，给两个 Bot 各分一件事。

> @产品 从下面的会议记录里找出本周已确认的需求。@研发 列出还缺负责人或截止日期的事项。请各自附上原文依据。

在 minibot 里，你可以给每个 Bot 设置不同的职责、模型和技能。它们各自保留上下文，在同一个群里回复。下次开会时，让负责人更新原来的[团队文档](docs/minibot-doc.md)，大家就能在同一个链接里看到进展。

**适合相互信任的团队。** 成员共享 Bot、对话和交付成果。接入聊天软件后，转入团队的外部私聊也在这个范围内。个人设备需要另行配对和授权。

## 快速开始

**已有团队？** 在浏览器打开邀请链接，或用 [macOS 客户端](docs/deploy.md#macos-团队客户端)连接团队的 HTTPS 地址。成员电脑无需安装 PostgreSQL。

**自己部署？** 下面的步骤适用于新安装。准备 Git、Node.js 22.19+、pnpm 12.23.0 和 [PostgreSQL 16+ 的专用空库](docs/deploy.md#13-建用户和库)。已有数据请先读[升级与备份](docs/deploy.md#8-升级备份卸载)，Server 启动时会自动执行迁移。

```sh
git clone https://github.com/linghedev/minibot.git
cd minibot
pnpm install --frozen-lockfile
pnpm build
node apps/cli/dist/cli.mjs --version
```

把 `YOUR_PASSWORD` 换成[经过 URL 编码的数据库密码](docs/deploy.md#14-写出-database_url)。首次启动只监听本机。

```sh
export DATABASE_URL='postgres://minibot:YOUR_PASSWORD@127.0.0.1:5432/minibot'
HOST=127.0.0.1 node apps/cli/dist/cli.mjs server
```

1. 打开 [http://127.0.0.1:3000](http://127.0.0.1:3000)，创建第一个账号。Server 会自动启动主机 Runner。
2. 选模型提供方，建议先用 API key 接入，再选默认模型。Server 已配置凭证时可直接选模型。之后可以在「设置 → 模型提供方」更换。
3. 把下面这段话发给「团队助手」。看到分开的决定和待办，就验证了从网页、工作环境到模型的完整请求。模型提供方可能收取费用。

> 把这段记录分成决定和待办，缺失的信息写“待定”。我们决定周五发布。小林周四前整理更新说明，演示还没有人认领。

[健康检查](http://127.0.0.1:3000/api/health)返回 `{"ok":true}` 表示 Server 可达。邀请同事前，先配置 [HTTPS 和站点地址](docs/deploy.md#6-放到公网反向代理加-https)。也可以使用[发行包](https://github.com/linghedev/minibot/releases)，请按同一版本配套安装 Server 和所有 Runner。

## 团队可以怎样用

| 你想做的事        | 从哪里开始                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 几个 Bot 一起做事 | [建群并指定负责人](docs/guide.md#群聊与分工)。点名多个 Bot 让它们并行回复，或只交给负责人，再由它分派和汇总。                                            |
| 持续更新周报      | 让 Bot 创建[在线文档](docs/guide.md#文件与在线文档)，再设[例行任务](docs/guide.md#例行任务)按时更新。表单系统也能用 Webhook 触发。                       |
| 在现有群里提问    | 从 Bot 设置[接入聊天软件](docs/guide.md#接入聊天软件)。支持飞书、微信、Telegram、Slack、Discord 等，各平台的收发能力不同。                               |
| 复用团队做法      | 用 `/` 选技能，也可以请 Bot 把已验证的流程整理成草案，在对话里确认保存。通过 [MCP 连接](docs/guide.md#技能和连接)调用团队已有的服务。                    |
| 搜索和读取网页    | 在「设置 → 团队 → [网页搜索与获取](docs/deploy.md#27-网页搜索与获取)」中选择或添加提供方。默认用内置 Exa 搜索，由工作环境直接读取网页，支持本机和内网。  |
| 处理工作文件      | 按需开启 [Browser Use 和 Office](docs/deploy.md#410-可选组件)。要读取成员电脑上的文件或操作 Mac 应用时，再[配对设备](docs/deploy.md#48-设备配对和撤销)。 |

## 让 Bot 开发 Web 应用

直接告诉 Bot「做一个团队活动报名页，限 20 人。我也想在对话里问你谁报了名，先给我试用」。也可以在侧栏「应用」里发需求、附参考图。Bot 用内置工具创建应用，编写前后端、数据库迁移和自己能调用的业务工具。

在原对话里试填，点「点选修改」选中按钮，再说「改成确认报名」。满意后告诉 Bot「发布给团队」。也可以一开始就要求直接上线，全程不用选版本。试填的数据不会带到正式应用。

在[对话工作区](docs/apps/workspace.png)里切换应用、文档、文件和代码，选中文字后点「引用」继续提问。发布后点「置顶」，下次从左侧栏直接打开正式应用。置顶只对自己可见，会同步到其他设备。

Linux 和 macOS 上默认由 Server 按需启动共享的 workerd，使用每个应用独立的本地 Turso 库。成员无需安装开发环境。请只在信任应用作者的团队中使用本地运行，备份 PostgreSQL 时一并备份 `MINIBOT_HOME/apps/`。

配置 HTTPS 的 `MINIBOT_URL`、`MINIBOT_APPS_DOMAIN` 和通配符 DNS、证书、反向代理后，应用会使用独立子域名。可选的 `MINIBOT_APPS_GATEWAY` 和 `MINIBOT_APPS_TOKEN` 用于接入 Cloudflare。创建者可从应用详情切换已有应用的运行环境，数据库和文件仍在原位。详见[应用部署与限制](docs/deploy.md#63-应用托管)和[网关配置](deploy/apps-cloudflare/README.md)。

## 让 Bot 使用自己的电脑

Mac 客户端登录后，选应用菜单「设备 → 接入这台 Mac…」。新建专用目录，只勾选需要的操作，点「核对并配对」。只登录不会开放本机。也可以在网页「设备 → 接入设备」生成一次性码，在目标 Mac 运行页面提供的 `minibot runner device` 命令。

在对话框点「使用设备」，为这次任务选择电脑和操作，最多 8 台。可以让同一个 Bot 在一台 Mac 查 Git 提交，在另一台读表格摘要。选择「仅工作环境」会关闭本次设备请求。授权前请核对具体操作和数据去向。

使用设备浏览器时，在本机安装并启用 Browser Use，指定公网 HTTPS 站点，在专用窗口登录。命令行对应 `--browser-site`、`--browser-login` 和 `--browser-clear`。只支持本人在直接对话中读取静态页面，发送摘录前需要在本机确认。[配对、组件安装和撤销](docs/deploy.md#48-设备配对和撤销) · [多设备架构](docs/architecture/18-distributed-devices.md)

## 架构

![浏览器、macOS 客户端和消息渠道连接 minibot Server，Server 负责派单、模型转发和设备授权。两类 Runner 分别运行 Bot 和执行设备操作。](docs/architecture/runtime/overview.svg)

**工作环境 Runner** 通过 Pi Durable 运行 Bot，每个 Bot 有自己的工作目录。**设备 Runner** 只在获准的范围内执行单步操作。如果工作环境一直在线，成员合上笔记本后，不依赖这台设备的任务仍能继续。

[群聊与模型调用](docs/architecture/runtime.md#群聊与模型) · [设备授权](docs/architecture/runtime.md#设备授权) · [数据存放与中断恢复](docs/architecture/runtime.md#数据与恢复)

## 部署前须知

本次使用协议 7。升级前请让运行中的任务结束，备份 PostgreSQL 数据库和工作环境的数据目录。升级时请同时更新 Server、网页、所有 Runner 和提供设备接入的 Mac 客户端，详见[升级步骤](docs/deploy.md#81-升级)。

- **平台。** Linux 可运行普通问答。工作区文件、Shell 和设备操作需要支持隔离的 macOS 和非 root 账号。浏览器、Office 和 Mac 应用操作组件均按需安装。工作环境浏览器默认可访问本机和内网，可设置 `MINIBOT_BROWSER_ORIGINS` 限定站点。
- **数据。** 模型凭证由 Server 管理。模型可能收到任务内容、获准的文件或截图。MCP 凭证和网页提供方的 API 密钥以明文存入 PostgreSQL，请保护数据库、工作日志和备份。只连接受信任的服务。MCP 的 `localhost` 指 Server，直接读取网页时指工作环境。
- **授权。** Webhook 链接本身就是凭证。共享设备允许成员发起请求，所有者决定是否授权。撤权无法收回已交付的数据或撤销已经执行的操作。详见[数据与权限](docs/guide.md#数据与权限)。

## 参与项目

[贡献指南](CONTRIBUTING.md)包括本地开发、测试数据库、构建和提交约定。提交问题前请移除密钥、配对码和聊天内容。

[报告问题](https://github.com/linghedev/minibot/issues) · [开发文档](docs/architecture.md) · [版本发布](https://github.com/linghedev/minibot/releases) · [MIT 许可证](LICENSE)
