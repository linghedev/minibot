# How minibot runs

[简体中文](runtime.md) · English · [Home](../../README.en.md) · [Design archive (Chinese)](README.md)

[Overview](#overview) · [Chat and models](#chat-and-models) · [Device access](#device-access) · [Data and recovery](#data-and-recovery)

All four diagrams render on GitHub. To switch views and languages offline, open [runtime.html](runtime.html#en/overview) in a browser after cloning the repository. Keep the adjacent `runtime/` directory with it.

## Overview

![Browsers, the Mac app and messaging channels reach a team server. It connects to PostgreSQL, model providers, MCP services and two kinds of Runner.](runtime/overview.en.svg)

**A bot runs in its workspace.** If that workspace is on an always-on host, you can close your laptop after sending a request. Your laptop needs to stay online for steps that use its files or apps. If the laptop itself hosts the workspace, putting it to sleep interrupts that work.

| Component | Responsibility | Entry points |
|---|---|---|
| Browser and macOS app | Show the same team's chats, documents and approvals. Send requests through `/api/*` and receive updates on `/ws`. | [Web](../../apps/web/src), [desktop](../../apps/desktop/src/main.ts) |
| Team server | Authenticate members, route jobs, schedule routines, manage channels and approvals, and proxy model calls. It owns the runtime connection to PostgreSQL. | [Startup](../../apps/server/src/main.ts), [service wiring](../../apps/server/src/app.ts), [messaging](../../apps/server/src/features/im) |
| Workspace Runner | Run Pi Durable, manage sessions and work files, and execute tools. The server starts a local Runner by default. Operators can register additional hosts. | [Workspace](../../apps/runner/src/workspace-main.ts), [tools](../../apps/runner/src/features/features.ts) |
| Device Runner | Pair with a separate identity. Receive the parameters for an approved operation and check the target against local policy. | [Device process](../../apps/runner/src/device/main.ts), [policy](../../apps/runner/src/device/policy.ts) |

Both Runners initiate outbound connections. `/ws/runner` carries jobs, progress and tool calls. `/ws/device` carries device operations and receipts. They authenticate independently and share a [protocol version](../../packages/protocol/src/runner/handshake.ts). Deploy the server and Runners from the same build.

## Chat and models

![A group message mentions two bots. The server dispatches jobs, proxies model streams, and sends each bot's progress back to the chat.](runtime/chat.en.svg)

Suppose you write “@Research summarize the feedback. @Review flag claims that lack evidence.” Both bots can work in parallel when they belong to the group and their workspaces are online.

1. The [dispatcher](../../apps/server/src/features/chats/dispatch.service.ts) checks participation, saves the message and broadcasts it. A bot mention takes priority over a quoted bot. Addressing only people, a stale mention or a quote from a removed bot leaves the message in the group. Other messages follow the group's policy. A fixed lead can reply, bots can wait to be addressed, or the [selector](../../apps/server/src/features/chats/group-selection.ts) can choose up to two available bots. Model calls for selection are queued per group. The server checks membership again before dispatch.
2. The server records each new job and its reply before dispatch. The job includes team and bot memory, available skills, attachments and tools. A follow-up for the same bot in the same busy session can steer the running job.
3. [Pi Durable](../../apps/runner/src/jobs/pi.ts) runs the agent loop. The Runner presents a task token to `POST /api/stream`. The [server](../../apps/server/src/core/llm/llm.ts) uses its own credentials to call the model. Workspace tools run on the Runner. [Server tools](../../apps/server/src/tools.ts) handle MCP calls, routines and shared documents.
4. The [Runner Hub](../../apps/server/src/core/hub/hub.ts) deduplicates events by sequence number and assembles replies. A group bot can use [`delegate_task`](../../apps/server/src/features/chats/delegation.service.ts) to wait for colleagues, or [`message_bot`](../../apps/server/src/features/chats/handoffs.service.ts) to ask publicly and optionally follow up once. Colleagues use separate sessions and cannot delegate again.

**Change alerts.** The [source service](../../apps/server/src/features/sources/sources.service.ts) reads data and evaluates conditions. The [scheduler](../../apps/server/src/features/routines/occurrences.service.ts) records a match and advances its baseline in one transaction. Unchanged checks use no model. The [brief](../../apps/server/src/features/briefing/briefing.service.ts) links to original records. The web app also shows [usage reminders](../../apps/server/src/features/usage/usage.service.ts).

**Messaging channels have their own delivery rules.** The gateway records which account, group or thread a message came from. A direct message routed into a bot's conversation becomes visible to the team. The server checks the destination again before sending anything back. Routine webhooks use `/hook/:token`. Platform callbacks use `/im-hook/…`. See [messaging setup](../deploy.en.md#messaging-channels).

**Where a web request originates matters.** With [web search and page retrieval](../deploy.en.md#web-search-and-page-retrieval) enabled, the server calls the selected provider. A direct fetch runs on the workspace host. Its network determines which internal sites it can reach. Search terms, URLs and page contents may pass through different services.

## Device access

Members [pair a Mac](../deploy.en.md#pair-a-device) from the desktop client or the CLI. Owners manage sharing and permitted operations on the Devices page. The bot runs in its workspace and requests device access when needed. Each device executes one approved operation at a time. Website sign-in stays on the Mac and the owner reviews each excerpt before sharing it.

![A file request goes through server checks, a device preflight and owner approval. A temporary transfer delivers a copy to the workspace.](runtime/device.en.svg)

Suppose a bot needs `orders.xlsx` from a member's Mac. Sharing the device lets colleagues request access. The owner can inspect the bot, path, operation and destination before approving. An existing scoped read grant can cover the request. Manual, scheduled and webhook runs of a routine require separate grants.

The device rechecks the target and its local policy before execution. The [temporary transfer service](../../apps/server/src/features/devices/transfer.service.ts) gives the device a one-use upload credential. The workspace claims a copy using the job token. Its contents may reach the model or appear in a team reply. A file enters the library when a bot delivers it.

Controlling a Mac app also requires confirmation on that Mac. An approved window screenshot may reach the current model. If an operation's result is unknown, check the device and its receipts before taking further action. See [approval handling](../../apps/server/src/features/devices/operations.service.ts) and [device setup](../deploy.en.md#pair-a-device).

## Data and recovery

![The server owns team records, each workspace holds files and checkpoints, and the device holds its identity and receipts. Recovery depends on which process stopped.](runtime/recovery.en.svg)

- **Transient model failure.** Pi Durable retries eligible model requests up to three times. This retry policy applies to model calls only.
- **Workspace Runner crash.** The original Runner reconnects with its credentials and [local recovery journal](../../apps/runner/src/jobs/recovery.ts). It can resume from a checkpoint and resend unacknowledged events only if the server still has the live job and authorizes recovery. A graceful Runner shutdown or a server restart does not automatically replay interrupted jobs.
- **Workspace move.** The server checks the new host is online. The old host keeps its files, session logs and summaries. The server holds the authoritative bot memory. A [late update](../../apps/server/src/features/machines/machines.repository.ts) must match the original assignment and memory revision. Moving from A to B and back to A invalidates earlier updates.

Back up PostgreSQL, the server data directory and every workspace together. Owners separately protect device identities and local files. See [upgrades and recovery](../deploy.en.md#upgrade-and-restore) and [contributing](../../CONTRIBUTING.en.md).
