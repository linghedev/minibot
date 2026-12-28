# Deploy minibot

[简体中文](deploy.md) · English · [Home](../README.en.md) · [User guide](guide.en.md) · [Runtime diagrams](architecture/runtime.en.md)

[New installation](#new-installation) · [Models](#models-and-mcp) · [HTTPS](#https-and-proxies) · [macOS](#macos-client) · [Messaging](#messaging-channels) · [Workspaces](#workspaces) · [Devices](#pair-a-device) · [Components](#optional-components) · [Backups](#upgrade-and-restore) · [Troubleshooting](#troubleshooting)

Run one server for one trusted team. It serves the web app and API, opens PostgreSQL and starts a local workspace Runner. Keep the server, web app and all Runners on the same build. Check the [handshake version](../packages/protocol/src/runner/handshake.ts) when comparing releases. If you're upgrading an existing site, **start with [Upgrade and restore](#upgrade-and-restore)**. Startup can change your database.

## New installation

Use a dedicated non-root OS account. The server needs Node.js 22.19+ and PostgreSQL 16+. A source build also needs Git and pnpm 12.23.0. Linux supports ordinary chat. Workspace file operations, shell commands and device execution require a supported macOS sandbox running under a non-root account. A model provider may charge for requests.

### Prepare PostgreSQL

As a PostgreSQL administrator, create a login and a dedicated empty database owned by it. On a Homebrew installation, the current user is typically the local administrator. On Debian or Ubuntu you can run each command as the `postgres` user with `sudo -u postgres`.

```sh
createuser --pwprompt minibot
createdb -O minibot minibot
```

Use a strong, unique password. Percent-encode reserved characters in the password component of the URL. For example, `@` becomes `%40`. Use a protected environment file or service configuration for real credentials. Avoid putting secrets in shell history. The database owner needs permission to create and alter its tables. Keep unrelated tables in a different database.

### Build and start

```sh
git clone https://github.com/linghedev/minibot.git
cd minibot
pnpm install --frozen-lockfile
pnpm build
node apps/cli/dist/cli.mjs --version
node apps/cli/dist/cli.mjs runner --version
```

Replace `YOUR_PASSWORD` with the encoded password for the role above. Bind to loopback so you can claim the first account before exposing the site.

```sh
export DATABASE_URL='postgres://minibot:YOUR_PASSWORD@127.0.0.1:5432/minibot'
HOST=127.0.0.1 node apps/cli/dist/cli.mjs server
```

The server stays in the foreground. Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The [health check](http://127.0.0.1:3000/api/health) should return `{"ok":true}`. Create the first member with a name, email and a password of at least eight characters. Connect a provider, choose a model and send the [sample request](../README.en.md#quick-start) to the team assistant (团队助手).

In the rest of this guide, replace `minibot` with `node apps/cli/dist/cli.mjs` if you're working from a source build. A built CLI reads the process environment. For development, `pnpm dev:server` also reads the repository's `.env`.

### Install a release

If a matching [GitHub release](https://github.com/linghedev/minibot/releases) includes `minibot.tgz`, set `MINIBOT_TAG` to the exact tag, including its leading `v` where present. Check the artifact source and the matching Runner versions before installing.

```sh
curl -fL -o minibot.tgz "https://github.com/linghedev/minibot/releases/download/${MINIBOT_TAG:?set an exact release tag}/minibot.tgz"
npm install -g ./minibot.tgz
minibot --version
minibot runner --version
```

npm downloads the package dependencies during installation. A standalone Runner binary from the same release can replace `minibot runner` on a compatible host without Node.js. Check the OS and CPU architecture before downloading. Use the source build if matching artifacts are unavailable.

### Configuration

| Variable | Where to set it | Purpose |
|---|---|---|
| `DATABASE_URL` | Server | Required PostgreSQL connection URL. |
| `HOST`, `PORT` | Server | Defaults to all interfaces on port 3000. Bind to `127.0.0.1` behind a local proxy. |
| `MINIBOT_URL` | Server | Canonical site root such as `https://bot.example.com`. Needed for remote pairing and externally usable links. Omit user info, paths, queries and fragments. |
| `MINIBOT_APPS_DOMAIN` | Server | Optional wildcard domain suffix for [app links](#hosting-web-apps). Requires HTTPS on the main site. |
| `MINIBOT_APPS_GATEWAY` | Server | Optional HTTPS root URL of the Cloudflare app gateway. Set this together with the token. |
| `MINIBOT_APPS_TOKEN` | Server | Random secret of at least 32 characters matching the gateway’s `MINIBOT_TOKEN`. Keep it out of app code. |
| `MINIBOT_HOME` | Server and each Runner | The local data directory, default `~/.minibot`. Keep the same account and path when restarting. Give separate installations separate directories. |
| `MINIBOT_WORKSPACE_KEY` | Server and an extra workspace's first connection | Operator-controlled registration secret. `MINIBOT_JOIN_KEY` grants neither workspace nor device access. |
| `MINIBOT_DEVICE_HOME` | Device Runner | Separate device identity directory, default `~/.minibot-device`. Keep it outside the workspace and allowed device roots. |

### Models and MCP

Model access is shared across the team. Start with an API key. The subscription login flow requires verification with the provider, including token refresh and an actual model request.

- In the UI, open Settings → Model providers (设置 → 模型提供方), choose Add provider (添加提供方), search by name or model and click Next (下一步). After connecting, explicitly choose Set as default (设为默认).
- Alternatively provide a supported environment variable such as `ANTHROPIC_API_KEY`, `OPENCODE_API_KEY` or `OPENAI_API_KEY` to the server, or run `minibot auth login` under its OS account with the same `MINIBOT_HOME`. Server-configured access must be removed at its source. The server calls the model on behalf of the Runner.
- For MCP, ask a bot to add a trusted HTTPS endpoint. Supply a header such as `Authorization: Bearer ${secret:GITHUB_TOKEN}` and put the token in the credential card. Connections support MCP tools over HTTPS. Services requiring interactive OAuth or local stdio commands are unsupported. `localhost` here means the server itself.
- Authenticate internal services and restrict server egress. The server may reach internal endpoints that individual members cannot. **MCP credentials and configured web provider keys are stored in plaintext in PostgreSQL.** Protect the database and backups. Never put secrets in a prompt or URL.

### Web search and page retrieval

If your build includes Settings → Team → Web search and retrieval (设置 → 团队 → 网页搜索与获取), choose search and retrieval separately. Select Add provider, enter its name, endpoint and key, add it to the list and save. Changes apply to the team's next calls.

- Automatic search uses the first configured provider or the built-in Exa index when the list is empty. A failed query isn't forwarded to a second service. DeepSeek, Tavily and Exa support both operations. SearXNG supports search with JSON enabled.
- A direct fetch runs on the workspace host. It can reach that host's local and internal HTTP or HTTPS sites and reads text or HTML without browser credentials or JavaScript. The response limit is 4 MB, with up to 20,000 characters kept per URL. Content may reach shared logs and the model.
- Provider requests run on the server. The selected service can receive the search terms or complete URL. Use trusted endpoints, HTTPS for keys and network restrictions for internal services. Avoid URLs containing credentials. Builds without these settings can have different web access defaults.

## HTTPS and proxies

Set `HOST=127.0.0.1` and `MINIBOT_URL=https://bot.example.com` on the server and restart it. Put a TLS reverse proxy on the same host. Keep the internal HTTP port private. Accept the intended hostname, overwrite untrusted forwarding headers and preserve the browser origin and public scheme. A minimal Caddy site looks like this.

```caddyfile
bot.example.com {
    reverse_proxy 127.0.0.1:3000 {
        flush_interval -1
    }
}
```

| Route | Proxy requirement |
|---|---|
| `/ws`, `/ws/runner`, `/ws/device` | WebSocket upgrades and long-lived connections. |
| `/api/stream` | Streaming POST requests. Disable response buffering and allow large contexts and long model calls. |
| `/hook/<token>` | Routine triggers. Keep full URLs out of logs. |
| `/im-hook/<botId>/<platform>` | Platform callbacks. Preserve raw body, query and signature headers. Allow up to 2 MB and more than ten minutes for A2A. |
| `/share/*`, `/api/shared/*`, other requests | Forward the whole site, including static files and API routes. Treat document share URLs as credentials. |

Test login, a streaming reply and reconnection from a second machine. Then create a single-use invitation under Settings → Members and invitations (设置 → 成员与邀请). Each invitation is valid for seven days. All members can see team conversations and deliveries.

### macOS client

On macOS 13+, obtain a trusted DMG for the right CPU, drag `minibot.app` to Applications and enter the team's full HTTPS root URL. Confirm the site before logging in. Joining a team does not require a local server, database or workspace registration. Access to local files or apps requires separate device enrollment.

The app remembers one team. Changing teams stops the managed device, starts unpairing and clears that site's local login, cache and unsent drafts. Already downloaded files and the team's server data stay in place. If you are offline, the app keeps the unpair request for a retry.

For a local build, run `pnpm dev:desktop` or `pnpm build:desktop` on a Mac. The latter outputs the app and DMG under `apps/desktop/dist/mac/`. Local ad hoc signing is intended for testing on the build Mac. For distribution configure `MINIBOT_MAC_SIGN_IDENTITY` and `MINIBOT_MAC_NOTARY_PROFILE` with your signing identity and Keychain notary profile. See the [packaging checklist (Chinese)](deploy.md#维护者从源码打包).

### Static designs

Run `pnpm --filter @minibot/web build --mode design` to replace the contents of `dist/design/`. Serve that directory at the site root with unmatched paths falling back to `index.html`. Visit `/design` for the gallery. It uses example data and needs no running server or Runner. Do not enter real credentials.

## Hosting web apps

On Linux and macOS, keep the platform-specific optional packages for workerd, Turso and esbuild when installing miniBot. Use a single server instance with permission to execute the binaries and write to its temporary and data directories. Ask a bot in chat or under Apps (应用) to build an event signup page, check registrations from chat and show you a preview. The bot creates the project with the built-in `app` tool. The requesting member owns it. Published apps are available to the team by default.

1. Add a test name in the [chat preview](apps/preview.png) and check that it survives a refresh. Use 点选修改 to select the signup button and ask for a new label. Each new draft starts with fresh preview data.
2. Ask the bot to publish for the team. Open the [live app](apps/published.png), check that the test name is absent, sign up and ask the bot to confirm the registration. The screenshots use sample data.
3. Select 置顶 on the published app card. Reopen it from the [pinned section in the sidebar](apps/workspace.png) and check the registration. Only your account sees the pin, including on your other devices.

You can also request immediate publication for your own use. The bot can set the app to private when it creates it. Creating, editing and publishing require no version numbers. To restore earlier code, ask the bot to roll back or open 发布与历史记录 in the app settings.

**Local execution.** One shared workerd process starts on demand and exits after a minute of inactivity. Running code times out after 30 seconds. Recycling a stalled process can interrupt other apps. The dynamic loader is experimental. Only allow trusted authors and review [workerd’s guidance on operating system isolation](https://github.com/cloudflare/workerd#security) before widening access. Apps get no network access by default. Only signed-in members using the live app can use the HTTPS sites, bots, model and notifications the creator approves. A public app can expose read and write operations to anonymous users.

**Subdomains.** The main site serves apps by default. To publish an app named `tasks` at `https://tasks.apps.example.com/`, point wildcard DNS for `*.apps.example.com` at your proxy and install a matching TLS certificate. Set `MINIBOT_URL=https://bot.example.com` and `MINIBOT_APPS_DOMAIN=apps.example.com`, then restart. Keep the main site outside the app domain. Forward both hosts to the same server, preserve Host and Origin and reject other hosts. Disable caching for the app routes `/`, `/_session` and `/_request`. Private apps exchange a one-time ticket from the main site for a short-lived app session. Signing out on the main site revokes it.

**Cloudflare.** Follow the [gateway setup guide (Chinese)](../deploy/apps-cloudflare/README.md) to provision a Worker, R2 and Turso Cloud. Configure both gateway variables above and restart. Keep the server online. Apps → Runtime (应用 → 运行环境) sets the default for new apps. You can also ask the bot to host a new app on Cloudflare. For an existing app, the creator can select Change runtime (更换运行环境) in its details. The new runtime processes the backend code, requests and data used in each call for both preview and live versions. Keep the original storage configuration in place. Switching runtimes leaves the database, keys and files where they are.

**Backups.** PostgreSQL holds app metadata, source files, builds, versions and logs. Stop the server and back up PostgreSQL and `MINIBOT_HOME/apps/` together for local apps. The default directory is `~/.minibot/apps/`. Restore both from the same point in time. Back up the R2 bucket and Turso databases for remote storage. Rolling back code keeps the current data and schema, so keep migrations compatible with earlier versions.

## Messaging channels

<details>
<summary>Follow a group request through the server, workspace and model</summary>

![Group routing, model calls and streamed progress](architecture/runtime/chat.en.svg)

[Message routing in detail](architecture/runtime.en.md#chat-and-models)

</details>

Open Connect a chat platform (接入聊天软件) in a bot's settings. Use only trusted accounts and groups. **Messages and attachments forwarded from direct chats become visible to the team.** Each bot can have one active account per platform. Use one receiving gateway per account.

| Platform | Connection |
|---|---|
| Feishu / Lark | Use Feishu's QR flow or supply an app ID and secret. Enable the bot, long connections, message and card events, grant permissions and publish the app. |
| DingTalk, WeCom intelligent bot, WeChat | Use the QR flow. DingTalk also accepts Stream credentials and WeCom accepts a bot ID and secret. WeChat supports direct messages only. |
| Telegram | Supply a bot token. Resolve an existing webhook or competing long poller before connecting. |
| Slack, Discord, QQ | Use Slack Socket Mode and its app and bot tokens, Discord's message content intent and bot invite, or QQ bot credentials and message permissions. |
| WeCom custom app, LINE, WhatsApp Cloud API, Twilio SMS | Configure the exact public HTTPS callback shown in setup and the platform credentials. Twilio's public URL must match its POST target. |
| Mattermost, Home Assistant, ntfy, A2A | Install the server-side JSON configuration shown by the wizard. Home Assistant and ntfy only display notifications. A2A needs a callback and a separate bearer token for each peer. |

Server-managed settings live under `<MINIBOT_HOME>/im/<botId>/<platform>/config.json`. Limit file access to the server account. For interactive channels, get a ten-minute binding code in the setup dialog or personal Chat accounts (聊天账号). Send it privately to the bot and test a reply. For supported groups, mention the bot once, approve the discovered group or topic in settings and repeat the question.

Verify actual receipt and delivery. If delivery is uncertain, check the external conversation before sending again. Disconnecting removes platform credentials saved in the database and keeps history. To decommission a channel, revoke credentials at the provider and remove its dedicated configuration files. See the [platform checklist (Chinese)](deploy.md#接入聊天软件).

### Routine webhooks

Ask the bot to create the routine in chat. It returns a URL under `/hook/<token>`. A GET query or POST body supplies input. Treat the URL as a bearer credential. Limit callers and traffic at the proxy. The endpoint has no built-in signature verification or rate limiting.

| Status | Meaning |
|---|---|
| `202` | A trigger was recorded. Check the returned `fireId` and the conversation for the outcome. Offline workspaces miss that run. |
| `404` or `409` | Unknown URL or disabled routine, respectively. |
| `405` or `413` | HEAD requests do not trigger a run. Request bodies over 256 KB are rejected. |

## Workspaces

The local Runner starts with the server. Bot files live in `<MINIBOT_HOME>/bots/<botId>/workspace/` and session logs and summaries in `bots/<botId>/sessions/`. The server keeps the authoritative bot memory. An operator who can log in as the Runner account can read the local data.

To add a trusted always-on host, provision a new high-entropy `MINIBOT_WORKSPACE_KEY` through protected configuration on the server and the new Runner. Restart the server after changing its environment. Give the Runner a dedicated `MINIBOT_HOME` and verify the HTTPS site.

```sh
minibot runner --server https://bot.example.com --name data
```

After the first confirmed connection, stop that Runner, remove its registration secret and restart with the same directory. Remove the server's registration secret and restart during maintenance when enrollment is complete. Keep `machine.json` and the rest of the directory together. A lost identity requires a backup or an operator-led migration.

A workspace receives job context and attachments. Move an idle bot under Bot settings → Advanced (设置 → 高级设置). Check affected routines first. Files and session history stay on the old machine. Closing a team member's laptop only affects jobs that need that laptop as a workspace or device.

## Pair a device

<details>
<summary>See who authorizes a file read and where the copy goes</summary>

![Device preflight, owner approval, execution and temporary file transfer](architecture/runtime/device.en.svg)

[Device authorization in detail](architecture/runtime.en.md#device-access)

</details>

A device handles a particular approved operation. Use a separate device identity on a supported Mac. Run as the owner, without root privileges.

**Mac client.** Sign in and choose Devices → Connect this Mac (设备 → 接入这台 Mac…). Name it, pick or create a dedicated directory, select operations and confirm pairing. Requests are private by default. You can allow team members to request operations during pairing. They still need your authorization. Only the owner can request browser and desktop control. The app handles the one-time code. Use Manage this Mac (管理这台 Mac…) to pause, resume, sign in to a website or unpair. The app keeps serving while its window is closed. Quitting or signing out stops the device. Desktop identities and components live under `~/.minibot-desktop-devices` and `~/.minibot-desktop-components`, separately from the CLI.

**Web and CLI.** Use the following steps on each Mac you want to connect.

1. Open Devices → Connect device (设备 → 接入设备). Choose the required operations and generate a single-use code, valid for five minutes. For remote pairing, configure HTTPS and `MINIBOT_URL` first.
2. Prepare a dedicated directory owned only by this account, mode `0700`. Use a real absolute path. Exclude credentials, applications, home directories, workspace data, hard links and symlinks. The following example grants local support for file reads and disk checks. Use the command shown by your team site for your chosen capabilities.
3. Paste the code **only at the terminal prompt**. Check the site, owner ID, directory and allowed operations before typing `yes`. Reuse the same account, site, root and `MINIBOT_DEVICE_HOME` on restart.

```sh
mkdir -m 700 "$HOME/minibot-sales"
minibot runner device --server https://bot.example.com \
  --root "$HOME/minibot-sales" --allow read,disk --name Sales
```

The device starts out private. Sharing allows team requests. The owner reviews the operation and destination. Web controls can narrow the locally declared scope. Scheduled, manual and webhook runs require separate, limited read-only grants. Review them again after changing a routine, its document or its effective time zone.

Before sending a message, choose Use devices (使用设备) to limit that task to particular capabilities on up to eight devices. Workspace only (仅工作环境) disables device requests for the task. Retrying rechecks the same selection. Selection and sharing still require the owner's authorization. Messages from external groups cannot request device operations.

The bot can use `read` to inspect approved file copies in the workspace's `device/` directory. The workspace blocks `bash` access to this directory.

You can allow `git` for local status, the last 20 commits and up to 100 local branches, or `office` for a text summary of a document up to 4 MiB. Enable Office on the device first. The summary covers at most the first 20 DOCX paragraphs, the first 20 PPTX slides or cells A1:H20 of the first XLSX worksheet. The `command` capability only supports `df -h .`, `uname -m`, `uname -s`, `date -u`, `sw_vers -productVersion` and `true` with fixed arguments.

**Device browser.** Use Chrome or Chromium and Python 3.11+. The macOS device rejects Edge. Enable Browser Use on the target Mac. Set one to sixteen public HTTPS origins. In the desktop app, choose Website login (网站登录) and confirm whether to save after closing the dedicated window. For the CLI, run the following in an interactive terminal.

```sh
export MINIBOT_BROWSER_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
minibot runner components install browser --python "$(command -v python3)"
minibot runner components enable browser
minibot runner device --server https://bot.example.com --root "$HOME/minibot-sales" \
  --allow read,disk,browser --browser-site https://orders.example.com --name Sales
```

After pairing, stop the device process, run the next command and sign in locally. Close the window, then type `yes` to save. Replace `--browser-login` with `--browser-clear` to remove that login. Reconnect with the previous device command and review access again.

```sh
minibot runner device --server https://bot.example.com --root "$HOME/minibot-sales" \
  --browser-site https://orders.example.com --browser-login https://orders.example.com
```

Only the owner can request a page in a direct bot conversation. Reads use same-origin GET and HEAD requests with page scripts disabled. Cross-site sign-in and client-rendered sites may fail. The owner must approve each excerpt locally, even with a standing site grant. Check the destination, URL and excerpt before confirming. Declining prevents the excerpt from being sent, but the site may already have seen the request.

To suspend or remove access, use Devices (设备) to pause, revoke grants or unpair. Check receipts before retrying an operation with an unknown result. Revocation cannot undo previous operations. Password resets invalidate existing device identities and related grants. Pair again after checking the account.

## Optional components

Install only what your team uses. Run workspace component commands as the account running that workspace, with the same `MINIBOT_HOME`. Check `minibot runner components status` for configuration. Run the relevant self-test where supported and restart the affected workspace to pick up changes. Restart the server for its built-in Runner.

### Office

Use Python 3 with `venv` and pip. The editing component reads and writes Word, Excel and PowerPoint files in a supported workspace. Modifications produce a new copy. Check its path before delivery.

```sh
minibot runner components install office --python "$(command -v python3)"
minibot runner components enable office
minibot runner components status
minibot runner components doctor office
```

For PDF conversion, rendering and formula recalculation, add the separate LibreOffice Kit component. Check fonts, formulas and complex layouts in the output.

```sh
minibot runner components install office-render --node "$(command -v node)" --npm "$(command -v npm)"
minibot runner components enable office-render
minibot runner components doctor office
```

### Browser Use

Prepare Python 3.11+, a local Chromium or Chrome executable and a list of trusted HTTPS origins. Replace the example path and origin, and keep the settings in the Runner's startup environment. With some builds, omitting `MINIBOT_BROWSER_ORIGINS` allows the browser to reach local and internal sites. Set it explicitly to limit access.

```sh
export MINIBOT_BROWSER_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
export MINIBOT_BROWSER_ORIGINS="https://example.org"
minibot runner components install browser --python "$(command -v python3)"
minibot runner components enable browser
minibot runner components status
```

List each required HTTPS origin, including resource hosts, separated by commas. Omit paths, trailing slashes, credentials and wildcards. Each job uses a temporary browser profile. Browsing is the default. `MINIBOT_BROWSER_ACTIONS=1` also permits interaction and limited file transfers. Review upload destinations before enabling it.

To disable and uninstall a component, run `minibot runner components disable browser` followed by `minibot runner components remove browser`, replacing `browser` as needed. For externally managed engines see [path overrides (Chinese)](deploy.md#外部引擎和停用). Local Pi package management uses `minibot runner pi list`. Installing a Pi extension locally does not load it into bot jobs. For repeatable team workflows use [skills](guide.en.md#skills-and-mcp).

### Mac app control

Full Minibot Computer Use functionality requires Apple silicon and macOS 14.2 or later. The device owner runs these commands interactively on the unlocked Mac using the same account and `MINIBOT_HOME` as the device process. Confirm the release includes `minibot-computer-use-darwin-arm64.zip`. For a local build, replace the first command with `minibot runner components install computer --archive "$PWD/minibot-computer-use-darwin-arm64.zip"`. Use a ZIP and CLI from the same build.

```sh
minibot runner components install computer
minibot runner components enable computer
minibot runner components permissions computer
minibot runner components doctor computer
```

Only the permissions command requests system access. Grant Accessibility and Screen Recording to Minibot Computer Use. After the self-test, choose Control Mac apps (操作 Mac 应用) during pairing and list one to five application bundle IDs. Use an image-capable model. Review each step on the web and confirm locally on the Mac. An approved window screenshot may reach the model provider and team members can see delivered results.

## Linux services

The service helper targets Linux with systemd. First validate a foreground start and stop it before installing a service. Use a dedicated non-root service account and stable executable paths. Provide configuration through a protected environment. Choose the command for the process on that host.

```sh
minibot server --service-user minibot --install-service
minibot runner --server https://bot.example.com --service-user minibot --install-service
```

The installer prints the privileged command with the environment variable names to preserve. Review it before running it. Keep `/etc/minibot/minibot-server.env` and `/etc/minibot/minibot-runner.env` private. Check `systemctl status minibot-server` and `journalctl -u minibot-server`, substituting `minibot-runner` for a separate workspace. Test this setup on your Linux host. See [unit examples (Chinese)](deploy.md#5-注册成系统服务linux-systemd).

## Upgrade and restore

Wait for running tasks to finish and back up PostgreSQL and workspace data directories. Upgrade the server, web UI, all Runners and enrolled desktop clients together for protocol 7. Restarting the server marks active tasks as failed. Migrations run on startup. Migration `0019` preserves device selection, `0020` adds follow-up delivery and partial completion, `0021` adds MCP results and access versions, `0022` adds per-request statistics and `0023` adds reviewable skill drafts and version history. Migration `0024_hosted_apps` adds the app catalog, releases, logs and default runtime setting. Migration `0025_app_pins` stores personal pins. Existing apps start unpinned. See [app backups](#hosting-web-apps) before upgrading.

Workspace Runners store web and local results under `bots/<botId>/results/<sessionId>/`. The server stores redacted MCP results in PostgreSQL and checks current access on each read. Each store keeps up to 128 results and 64 MiB per bot and session. References expire after seven days. Quotas can remove older results sooner. Work logs and conversation histories have separate lifetimes. Direct fetch accepts responses up to 4 MiB and provider responses are limited to 2 MiB.

<details>
<summary>Locate team records, workspace files, device identities and recovery journals</summary>

![Storage and recovery after a workspace crash, server restart or reassignment](architecture/runtime/recovery.en.svg)

[Recovery conditions](architecture/runtime.en.md#data-and-recovery)

</details>

1. **Inventory and drain.** Record program versions, the [protocol](../packages/protocol/src/runner/handshake.ts), OS accounts, data directories, routine schedules and migration history. Stop new user and webhook requests. Wait for running jobs and external writes to finish. For databases ending at migration `0003`, `0011` or `0012`, use the [read-only inventory](workspace-devices/pre-upgrade.sql). The old 0.1.0 database layout requires separate migration planning.
2. **Stop and back up together.** Stop the server and all Runners. Preserve PostgreSQL, the entire server `MINIBOT_HOME`, every workspace directory including credentials and checkpoints, configuration and the exact old binaries. Device owners should protect local files and identities separately. Keep permissions intact and restrict access to backups.
3. **Rehearse offline.** Use a separate database instance, paths, ports and credentials. Block access to production, devices, model providers, MCP services, messaging accounts and webhooks. A restored copy can contain live credentials and runnable schedules. Do not let both copies dispatch jobs.
4. **Upgrade together.** Install the matching server, web app and Runners. Keep existing workspace directories and accounts. Start the server, verify migrations and the host Runner, then reconnect extra workspaces. Check bot assignments, documents, grants and a sample reply before reopening the site. Graceful shutdown and server restart do not automatically replay interrupted jobs.

For a database backup, point the PostgreSQL client environment at the stopped site's database instance. Verify the database name and use a protected backup directory.

```sh
pg_dump -Fc -d minibot -f minibot.dump
```

For a restore rehearsal, **switch the PostgreSQL client to the isolated instance first**. Create a fresh database as the restore owner. The sample name is deliberately different from the production name.

```sh
createdb minibot_restore_test
pg_restore --exit-on-error --no-owner --no-privileges -d minibot_restore_test minibot.dump
```

For a protocol 4 or 5 backup, before starting the restored app, run the [grant cleanup script](workspace-devices/isolate-restored.sql) only against the isolated copy. It requires a database named `minibot_restore_*` without other client connections. It invalidates sessions, invitations, reset links, pairings and grants, and marks pending device operations cancelled or unknown.

```sh
psql -X -v ON_ERROR_STOP=1 -d minibot_restore_test -v restore_database=minibot_restore_test \
  -f docs/workspace-devices/isolate-restored.sql
```

For other schema versions, check the matching version's recovery instructions before reconnecting anything. Review accounts, workspaces, credentials, shared links, past receipts and schedules. Pair devices again. To roll back, restore the old binaries **and** all data from the same backup point. Rolling back a database cannot undo actions already taken on devices or third-party services.

## Troubleshooting

| Symptom | What to check |
|---|---|
| The server exits at startup | Verify PostgreSQL 16+, the encoded URL, database ownership, ability to reach the database and an unused HTTP port. |
| Health succeeds but chat fails | Check the workspace is online, provider credentials and the selected model. Open View reason (查看原因) in the failed reply. Check server access to the provider. |
| A Runner cannot reconnect | Compare versions, site root, proxy WebSockets and `machine.json`. Preserve existing identities and restore missing data from backup. |
| Someone forgot a password | A teammate can issue a single-use reset link in Members and invitations. If everyone is locked out, run `minibot reset-password person@example.com` on the server with its `DATABASE_URL` and `MINIBOT_URL`. Share the link privately. It expires in 24 hours. |
| An operation says its outcome is unknown | Check device receipts and external state before trying again. |
| Browser notifications are unavailable | Use HTTPS or localhost and check site permissions in the browser. |

Test real OAuth flows, browser notifications, third-party accounts, MCP endpoints and the reverse proxy in your own deployment. The [Chinese operations manual](deploy.md) also includes full Nginx and systemd examples, release-specific migration notes, exact console messages and uninstall steps.
