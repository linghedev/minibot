<p align="center">
  <img src="apps/web/public/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">minibot</h1>

<p align="center"><strong>Self-hosted AI assistants for small teams. Share a chat, split the work and keep one document up to date.</strong></p>

<p align="center">
  <a href="README.md">简体中文</a> · English
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/guide.en.md">User guide</a> ·
  <a href="docs/deploy.en.md">Deployment</a> ·
  <a href="docs/architecture/runtime.en.md">Architecture</a> ·
  <a href="CONTRIBUTING.en.md">Contributing</a>
</p>

Before a weekly meeting, paste your notes into a group chat and ask two bots for help.

> @Product Find the requirements we agreed to this week. @Engineering List any actions missing an owner or a deadline. Both of you, quote the lines that support your findings.

Give each bot its own instructions, model and skills. They keep separate context and reply in the same group. Next week, ask the lead bot to update the [shared document](docs/minibot-doc.en.md) so everyone can follow progress at the same link.

**Use minibot with people you trust.** Members share bots, conversations and deliverables. That includes direct messages forwarded from connected chat platforms. Access to a member's computer requires separate pairing and authorization.

## Quick start

**Joining an existing team?** Open your invitation in a browser or point the [macOS app](docs/deploy.en.md#macos-client) at your team's HTTPS address. You don't need a local database. The web interface is in Chinese. This guide includes the labels you'll see.

**Hosting a new team?** You'll need Git, Node.js 22.19+, pnpm 12.23.0 and an [empty PostgreSQL 16+ database](docs/deploy.en.md#prepare-postgresql). If you have existing data, read [Upgrade and restore](docs/deploy.en.md#upgrade-and-restore) first. The server applies migrations at startup.

```sh
git clone https://github.com/linghedev/minibot.git
cd minibot
pnpm install --frozen-lockfile
pnpm build
node apps/cli/dist/cli.mjs --version
```

Replace `YOUR_PASSWORD` with the [URL-encoded database password](docs/deploy.en.md#prepare-postgresql). Keep the first run on the loopback interface.

```sh
export DATABASE_URL='postgres://minibot:YOUR_PASSWORD@127.0.0.1:5432/minibot'
HOST=127.0.0.1 node apps/cli/dist/cli.mjs server
```

1. Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and create the first account. The server starts a local workspace Runner automatically.
2. Connect a model provider with an API key and select a default model. If the server already has credentials, go straight to model selection. You can change it later under Settings → Model providers (设置 → 模型提供方).
3. Send the request below to the team assistant (团队助手). A reply separating decisions from action items checks the whole path through the web app, workspace and model. Your provider may charge for the request.

> Split these notes into decisions and action items. Mark missing information as “TBD.” We agreed to ship on Friday. Lin will draft release notes by Thursday. Nobody has volunteered to run the demo.

The [health endpoint](http://127.0.0.1:3000/api/health) returns `{"ok":true}` when the server is reachable. Configure [HTTPS and the public site URL](docs/deploy.en.md#https-and-proxies) before inviting others. If you use [release artifacts](https://github.com/linghedev/minibot/releases), install the server and every Runner from the same release.

## What you can do

| Goal                         | Start here                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Split a task across bots     | [Create a group and choose a lead](docs/guide.en.md#groups-and-delegation). Mention several bots for independent replies or ask the lead to delegate and summarize.                                                                   |
| Keep a weekly report current | Ask a bot to create a [live document](docs/guide.en.md#files-and-live-documents). Use a [routine](docs/guide.en.md#routines) to update it on a schedule or when a form sends a webhook.                                               |
| Work from your team's chat   | [Connect a messaging channel](docs/guide.en.md#messaging-channels) such as Feishu, WeChat, Telegram, Slack or Discord. Support for replies varies by channel.                                                                         |
| Reuse your team's workflows  | Choose a skill with `/`, review a workflow draft in chat or use [MCP connections](docs/guide.en.md#skills-and-mcp) to call services your team runs.                                                                                   |
| Search and read web pages    | Under Settings → Team, open [Web search and page retrieval](docs/deploy.en.md#web-search-and-page-retrieval). The built-in Exa index handles search by default. Direct fetches can reach local and internal sites from the workspace. |
| Work with files and apps     | Enable [Browser Use or Office](docs/deploy.en.md#optional-components) as needed. [Pair a device](docs/deploy.en.md#pair-a-device) to request a file or interact with a Mac app.                                                       |

## Build a web app with a bot

Ask a bot, “Build an event signup page for 20 people. Let me ask you who signed up in chat. Show me a preview first.” You can also send a request with a reference image from Apps (应用). The bot creates the app and writes the frontend, backend, database migrations and tools it can call from chat.

Try the app in the same conversation. Use 点选修改 to select a button and ask the bot to rename it. Say “Publish it for the team” when ready, or request a live app from the start. You never need to pick a version. Preview entries stay out of the live app.

Switch between apps, documents, files and code in the [chat workspace](docs/apps/workspace.png). Select text and choose 引用 to quote it in chat. Pin a published app with 置顶 to open it from the sidebar. Pins sync across your devices and stay private to your account.

On Linux and macOS the server starts a shared workerd process on demand. Each app gets its own local Turso database. Team members can open the link without installing anything. Use local hosting with trusted authors and back up `MINIBOT_HOME/apps/` alongside PostgreSQL.

You can [configure per-app subdomains and Cloudflare execution](docs/deploy.en.md#hosting-web-apps). Switching an existing app’s runtime keeps its link, database and files in place.

## Use your Mac as a device

Sign in, then choose Devices → Connect this Mac (设备 → 接入这台 Mac…). Pick a dedicated directory and allow just the operations you need. You can also [pair from the CLI](docs/deploy.en.md#pair-a-device). Sign-in alone grants no device access.

Choose Use devices (使用设备) beside the message box to limit a task to specific operations on up to eight devices. The bot can read a Git log on one Mac and a spreadsheet summary on another. For signed-in sites, the owner sets up a dedicated browser on the device and reviews each excerpt before sharing it.

Let active tasks finish and back up PostgreSQL and the workspace data directories before upgrading. Protocol 7 requires matching Server, workspace Runner, device Runner and desktop device builds. See [upgrade and restore](docs/deploy.en.md#upgrade-and-restore).

## Architecture

![Web, macOS and messaging clients connect to a server that dispatches jobs, proxies model calls and checks device grants. Separate Runners host bots and execute device operations.](docs/architecture/runtime/overview.en.svg)

A **workspace Runner** runs bots with Pi Durable. Each bot has its own working directory. A **device Runner** handles individual authorized operations. If the workspace stays online, tasks that don't need your laptop can keep running after you close it.

[Chat and model calls](docs/architecture/runtime.en.md#chat-and-models) · [Device access](docs/architecture/runtime.en.md#device-access) · [Data and recovery](docs/architecture/runtime.en.md#data-and-recovery)

## Before you deploy

- **Platforms.** Linux supports ordinary chat. Workspace file tools, shell commands and device operations require a supported macOS sandbox and a non-root account. Browser, Office and Mac app control are optional components. Set `MINIBOT_BROWSER_ORIGINS` to restrict sites. Without it, the workspace browser may reach local and internal services.
- **Data.** The server manages model credentials. Task content, approved files and screenshots may reach your provider. MCP credentials and web provider keys are stored in plaintext in PostgreSQL. Protect the database, logs and backups. Connect only to services you trust. For MCP, `localhost` refers to the server. For direct page retrieval, it refers to the workspace.
- **Access.** Treat webhook URLs as credentials. Sharing a device lets teammates request access. Its owner decides what to authorize. Revoking access cannot recall delivered data or undo completed actions. See [Data and permissions](docs/guide.en.md#data-and-permissions).

## Contributing

The [contributor guide](CONTRIBUTING.en.md) covers development, test databases, builds and commit conventions. Remove credentials, pairing codes and conversation data before reporting an issue.

[Report an issue](https://github.com/linghedev/minibot/issues) · [Code layout](CONTRIBUTING.en.md#code-map) · [Releases](https://github.com/linghedev/minibot/releases) · [MIT license](LICENSE)
