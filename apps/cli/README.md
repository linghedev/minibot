# @linghe28322/minibot

minibot 是面向小团队的通用 Bot 平台。团队成员可以直接和 Bot 对话，或在群聊里 @ 多个 Bot 分工完成任务。你可以让它起草文稿、分析表格、整理会议纪要，也可以用技能和连接（MCP）扩展它的能力。

Bot 是团队的成员：每个 Bot 一条全团队共用的对话，上下文和记忆由它自己管；可以换到别的机器上干活。它能给自己建例行任务（定时、webhook），把报告写成文件交给团队（成果），读成员随消息发来的附件，用团队让它装上的技能（Agent Skills 格式），经连接（MCP）调用外部服务，令牌由成员在对话里的凭证卡片上填、只存在 server 上。记忆、技能、连接都只在对话里让 Bot 改，在 Bot 详情和团队设置里查看。侧栏的资料库收录全团队的正式交付，Bot 页的资料库只显示这个 Bot 交付的文件和文档。

[Minibot Doc](https://github.com/linghedev/minibot/blob/main/docs/minibot-doc.md) 支持多人阅读、多个 Bot 按任务或数据行更新同一份文档。可以在架构图中查看进度，在利润走势图中查看月度明细，也可以通过已开放的表单请求 Bot 处理业务并在原处收取回执。

**没有任何安全隔离**：Bot 以 runner 所在系统用户的全部权限直接操作机器，所有成员权限相同，webhook 链接本身就是凭证。server 只提供 HTTP，放到公网要自己用反向代理加 HTTPS。只适合成员之间完全互信的小团队。

需要 Node 22.19 或更高版本，server 还需要 PostgreSQL 16 或更高版本（自己安装并建一个空库）。

## 命令

```text
minibot server [--install-service]
minibot runner --server URL --key 加入密钥 [--name 机器名] [--install-service]
minibot runner pi list | install <来源> | update [来源] | remove <来源>
minibot auth login|logout <provider>
minibot reset-password <邮箱>
```

- `minibot server`：启动 server（网页、接口、模型转发），并在本机自动拉起一个 runner，装好就有一个可以对话的「团队助手」。
- `minibot runner`：在一台机器上运行 runner，连上 server 后出现在机器列表里。加入密钥在网页的「设置」里查看，只在这台机器第一次加入时用到；加入后 server 发给它一份机器凭证，存在 `~/.minibot/machine.json`，以后用它连接，所以更换加入密钥不影响已经加入的机器。在网页上移除的机器要重新加入，先删掉这个文件再用加入密钥启动。
- `minibot reset-password`：谁都登不上网页时，在 server 那台机器上给某个成员生成一条重置密码的链接（24 小时有效、只能用一次）。直接连数据库，不需要 server 正在运行，用和 server 一样的 `DATABASE_URL`、`MINIBOT_URL`、`PORT`。能登录的话，更简单的办法是让同事在「设置」的成员列表里生成。
- `minibot runner pi` 用 Pi 管理这台机器的扩展和技能包。只安装可信来源，重启 runner 后生效。在网页对话开头输入 `/` 选技能，内置 `/find-skills` 和 `/grill-me`。
- `minibot auth`：在终端里接入模型（等同于 pi 的 `auth` 命令），作为网页接入的备用。不带参数时打印完整用法。
- `--install-service`：注册成 systemd 系统服务（只支持 Linux，需要 root 权限）。

## 最短的启动方式

```sh
curl -fL -o minibot.tgz https://github.com/linghedev/minibot/releases/latest/download/minibot.tgz
npm install -g ./minibot.tgz
DATABASE_URL=postgres://用户:密码@127.0.0.1:5432/minibot minibot server
```

0.2 起安装包放在 GitHub 的发布页上，上面两条命令装的是最新的一版（先下载再安装：新版的 npm 默认不让直接从网址安装）；npm 上的 `@linghe28322/minibot` 可能不是最新的。

打开 `http://localhost:3000`，创建第一个账号、接入一个模型、选默认模型，然后就可以和「团队助手」对话。

使用协议 3 的版本需要同时升级 server 和所有 runner。已有 Bot 保持原名。

从 0.1.0 升级：数据库不兼容，要建一个新库（旧数据不保留），server 和所有 runner 要一起升级，步骤见部署文档的「升级」。

常用环境变量：`DATABASE_URL`（必填）、`PORT`（默认 3000）、`MINIBOT_URL`（server 对外的地址，其他机器和外部系统要经另一个地址访问 server 时必须设）、`MINIBOT_HOME`（数据目录，默认 `~/.minibot`）。

## 更多

- 介绍、核心概念和当前状态：[README](https://github.com/linghedev/minibot#readme)
- 安装 PostgreSQL、环境变量、连接（MCP）和凭证、加机器、系统服务、HTTPS、webhook、升级和备份：[部署文档](https://github.com/linghedev/minibot/blob/main/docs/deploy.md)

## 许可证

MIT
