# @linghe28322/minibot

minibot 是面向小团队的通用 Bot 平台。团队成员可以直接和 Bot 对话，或在群聊里 @ 多个 Bot 分工完成任务。你可以让它起草文稿、分析表格、整理会议纪要，也可以用技能和连接（MCP）扩展它的能力。

Bot 是团队的成员：每个 Bot 一条全团队共用的对话，上下文和记忆由它自己管；可以换到别的机器上干活。它能给自己建例行任务（定时、webhook），把报告写成文件交给团队（成果），读成员随消息发来的附件，用团队让它装上的技能（Agent Skills 格式），经连接（MCP）调用外部服务，令牌由成员在对话里的凭证卡片上填、只存在 server 上。记忆、技能、连接都只在对话里让 Bot 改，在 Bot 详情和团队设置里查看。侧栏的资料库收录全团队的正式交付，Bot 页的资料库只显示这个 Bot 交付的文件和文档。

[Minibot Doc](https://github.com/linghedev/minibot/blob/main/docs/minibot-doc.md) 支持多人阅读、多个 Bot 按任务或数据行更新同一份文档。可以在架构图中查看进度，在利润走势图中查看月度明细，也可以通过已开放的表单请求 Bot 处理业务并在原处收取回执。

Bot 在工作环境中执行任务。只在可信主机上用非特权账号运行，并限制数据目录的访问权限。团队对话和正式成果供成员查看，个人设备另行配对并按操作授权。请保护 webhook 链接。需要公网访问时使用反向代理和 HTTPS。

需要 Node 22.19 或更高版本，server 还需要 PostgreSQL 16 或更高版本（自己安装并建一个空库）。

## 命令

```text
minibot --version
minibot server [--install-service]
minibot runner --version
minibot runner --server URL [--name 工作环境名] [--install-service]
minibot runner components --help
minibot runner components status
minibot runner components doctor <office|computer>
minibot runner device --server URL --root 专用绝对目录 [--allow read,disk] [--computer-app 应用标识]
minibot runner pi list | install <来源> | update [来源] | remove <来源>
minibot auth login|logout <provider>
minibot reset-password <邮箱>
```

- `minibot server`：启动 server（网页、接口、模型转发），并在本机自动拉起一个 runner，装好就有一个可以对话的「团队助手」。
- `minibot runner` 用于额外的工作环境。部署者在 Server 和待登记的 Runner 上设置独立的 `MINIBOT_WORKSPACE_KEY`。首次确认后保留原数据目录及 `machine.json`，不要删除凭证。
- `minibot runner device` 在设备所有者的 Mac 上运行。通过网页「设备 → 接入设备」选择范围并复制命令，按终端提示单独输入配对码。
- `minibot reset-password`：谁都登不上网页时，在 server 那台机器上给某个成员生成一条重置密码的链接（24 小时有效、只能用一次）。直接连数据库，不需要 server 正在运行，用和 server 一样的 `DATABASE_URL`、`MINIBOT_URL`、`PORT`。能登录的话，更简单的办法是让同事在「设置」的成员列表里生成。
- `minibot runner pi` 供部署者管理本机 Pi 包。Bot 不加载这些本机扩展。可在网页对话开头输入 `/` 查看可用技能。
- `minibot auth`：在终端里接入模型（等同于 pi 的 `auth` 命令），作为网页接入的备用。不带参数时打印完整用法。
- `--install-service`：注册成 systemd 系统服务（只支持 Linux，需要 root 权限）。

## macOS 可选能力

Office 和 Browser Use 由工作环境的部署者按需安装。使用运行目标 Runner 的账号和同一份 `MINIBOT_HOME`。下面的命令会安装并启用两项 Office 组件，可只选择所需的一项。编辑需要带 venv 和 pip 的独立 Python，建议 3.11 或 3.12。渲染需要 Node 和 npm。

```sh
minibot runner components install office --python "$(command -v python3)"
minibot runner components enable office
minibot runner components install office-render --node "$(command -v node)" --npm "$(command -v npm)"
minibot runner components enable office-render
minibot runner components doctor office
```

用 `status` 核对安装记录。`doctor office` 在隔离目录中检验已启用的引擎，两项齐备时会验证公式重算。变更后重启对应的工作环境。Browser Use 另需本机 Chromium、Python 3.11+ 和明确允许的 HTTPS 站点。

个人电脑使用可选的 **Minibot Computer Use**，无需另装 DSH 或提供 DeepSeek 密钥。完整功能需要 Apple 芯片和 macOS 14.2 或更新版本。使用带电脑组件的正式发行版时，由设备所有者在这台 Mac 的本机终端逐项执行。

```sh
minibot runner components install computer
minibot runner components enable computer
minibot runner components permissions computer
minibot runner components doctor computer
```

只有 `permissions computer` 会请求系统授权。请只给 Minibot Computer Use 开放辅助功能和屏幕录制。自检通过后，到「设备 → 接入设备 → 操作 Mac 应用」填写 1 到 5 个应用 Bundle ID，再生成配对码。每步都需在网页批准，并在 Mac 弹窗确认。获准的单个窗口截图会交给当前模型，回复和交付成果对团队可见。

离线安装时改用 `minibot runner components install computer --archive /绝对路径/minibot-computer-use-darwin-arm64.zip`。归档和 CLI 必须来自同一次构建。开发版仅支持这个安装方式。用 `components disable computer` 停用，用 `components remove computer` 移除。撤销系统权限需要在 Mac 系统设置里单独操作。

## 新环境启动

启动前准备好空库与安装包。下例假设安装包保存在当前目录，文件名是 `minibot.tgz`。从 [GitHub 发布页](https://github.com/linghedev/minibot/releases) 下载时先核对目标版本。使用本地构建时替换成实际文件名。

```sh
npm install -g ./minibot.tgz
minibot --version
minibot runner --version
DATABASE_URL=postgres://用户:密码@127.0.0.1:5432/minibot minibot server
```

打开 `http://localhost:3000`，创建第一个账号、接入一个模型、选默认模型，然后就可以和「团队助手」对话。

本构建使用协议 9，不能沿用更早版本的数据库和数据目录，见[部署说明](https://github.com/linghedev/minibot/blob/main/docs/deploy.md#81-升级)。以后升级前先停止派发并备份原程序、数据库、Server 和各 Runner 的数据目录。Server、网页和全部 Runner 必须一起升级。只替换全局命令不会重启服务，启动新版 Server 时才会执行数据库迁移。

0.1.0 的库结构不同，请保留原安装并单独安排迁移。

常用环境变量：`DATABASE_URL`（必填）、`PORT`（默认 3000）、`MINIBOT_URL`（server 对外的地址，其他机器和外部系统要经另一个地址访问 server 时必须设）、`MINIBOT_HOME`（数据目录，默认 `~/.minibot`）。

## 更多

- 介绍、核心概念和当前状态：[README](https://github.com/linghedev/minibot#readme)
- 安装 PostgreSQL、环境变量、连接（MCP）和凭证、加机器、系统服务、HTTPS、webhook、升级和备份：[部署文档](https://github.com/linghedev/minibot/blob/main/docs/deploy.md)

## 许可证

MIT
