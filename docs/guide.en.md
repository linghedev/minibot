# Using minibot with your team

[简体中文](guide.md) · English · [Home](../README.en.md) · [Deployment](deploy.en.md) · [Architecture](architecture/runtime.en.md)

[First steps](#first-steps) · [Groups and delegation](#groups-and-delegation) · [Files and live documents](#files-and-live-documents) · [Routines](#routines) · [Change alerts and pending work](#change-alerts-and-pending-work) · [Skills and MCP](#skills-and-mcp) · [Messaging channels](#messaging-channels) · [Data and permissions](#data-and-permissions)

**Check who's in your team before sharing data.** All members have the same permissions. Each bot has one shared conversation. Even when you message a bot directly, your teammates can see the messages, attachments and replies. Tell people about this before connecting external accounts.

## First steps

Open your invite in a browser or connect the [Mac app](deploy.en.md#macos-client) to your team's HTTPS site. To host a team, follow the [quick start](../README.en.md#quick-start). Initial setup creates the team assistant (团队助手) once. Deleting it is permanent.

1. Open the team assistant. Paste some non-sensitive meeting notes and ask for decisions, owners, deadlines and supporting quotes.
2. To reuse the format, say “Remember this layout for our weekly meeting notes.” Ask for bot memory if the preference applies to this bot alone. Ask for team memory if every bot should know it.
3. Click your name at the bottom of the sidebar. Under Settings → Members and invitations (设置 → 成员与邀请), create a single-use invite valid for seven days. To sign out, open Account and security (账号与安全).

### Find a conversation and pick up where you left off

- The sidebar sorts conversations by recent activity. Search names or message text to jump to an earlier message. A blue dot marks unread items. Use the overflow menu to pin, group, hide or mark a conversation unread. These preferences are stored per account in this browser.
- When you switch pages in the same tab, the app keeps your draft, attachments, quote and reading position. Sending or cancelling a draft started from a template or message menu restores the previous draft. Refreshing the page or signing out clears temporary state.
- Replies stream into the chat. Send another message to clarify a request in progress. Esc leaves the task running. Expand the elapsed time to check whether the bot used your follow-up, inspect context usage and page through long outputs.
- If you see Partial (部分完成), check which actions ran before asking the bot to continue. A reply that reached its length limit can continue from the last paragraph.
- Ask for the date and a link when checking a past decision. Searches start in the current chat. In the bot’s own web chat you can also ask it to check accessible groups.
- Use the message actions to copy, quote or jump to the original. The overflow menu lets you continue, regenerate, create a routine or save a workflow as a skill.
- In Settings → General → Notifications (设置 → 通用 → 通知), turn on notifications for this browser. On HTTPS or localhost, you can receive background alerts when a task ends or a credential is needed.

### Manage bots and models

Give a new bot a unique name. Click its name above the chat to open details, routines and library. Set its instructions, avatar and model as needed. Models that support reasoning default to high effort.

Go to Settings → Model providers (设置 → 模型提供方) and click Add provider (添加提供方). Search by provider or model, then select Next (下一步). Once connected, select Set as default (设为默认) beside a model to change the team's default. Refresh reloads configuration and the model catalog. Send a message to test an actual model call.

You can inspect team memory, skills and connections in team settings. Ask a bot to make changes. Shortcuts that prepare a request let you review the draft before sending it.

## Groups and delegation

Choose New group (新建群聊), pick people and optionally bots, and give the group a name or let minibot suggest one. Manage group (管理群聊) lets you add or remove participants. Selecting all bots includes future bots. Everyone on the team can read a group. Join it to post, or leave to stop unread indicators and notifications. When someone leaves an all-team group, future teammates still join automatically.

New groups with bots default to automatic replies (自动接话). The server may send recent group text and excerpts of bot roles to a model to choose zero, one or two bots. That call counts toward usage. Choose a lead for a consistent owner, or select 仅点名或引用 for mentions and quotes only. Upgrading keeps existing reply settings.

| What you want | How to send the message |
|---|---|
| Talk to a teammate | Type `@` and choose a person, or quote their message. Bots stay quiet when you address only people. |
| Two independent replies | Type `@` and use the arrow keys and Enter to pick a bot. Repeat for the second bot and give each a task. |
| A follow-up from the same bot | Quote its reply and add your request. An explicit mention takes precedence. |
| One combined answer | Ask a bot to delegate parts to other group bots, wait for results and combine the findings. |
| A draft now and a check later | Ask one bot to post a question to a colleague in this group, then report back after the reply. |
| A note for teammates | Post in a people-only group or a group set to mentions and quotes only. |

For a group with two bots named Product and Engineering, try this request.

> @Product Group the user requests in these notes. @Engineering Identify requests with missing acceptance criteria. Each of you, quote the original text and list open questions.

> @Editor Post an initial announcement now. Ask Sales to check the stock here. Once you hear back, give me a version I can publish.

The request and reply appear in the group with links to the messages they refer to. When asked, the editor follows up once after the requested results arrive. With automatic replies on, the original requester can immediately follow up with “缩短一半” (cut it in half). If someone has spoken in between, quote the summary to make the intended recipient clear. You can stop each job separately. Removing a bot stops its work in that group. An @ in bot output cannot start a conversation loop.

You can still chat when bots are offline. Stale mentions and quotes from a bot that has left never redirect to the lead. If work was interrupted, check existing replies before asking a bot to pick it up. [See how group messages are routed](architecture/runtime.en.md#chat-and-models).

## Files and live documents

Use the attachment button, drag files into the chat or paste a screenshot. Each message accepts up to 10 attachments of up to 20 MB each. Attachments stay in the conversation. A model with image input may receive the screenshot itself.

| What you need | What to ask for |
|---|---|
| A report that stays current | “Use Minibot Doc to turn these notes into a weekly report. Let me filter by owner. Deliver it to the library and update the same document next week.” |
| A fixed snapshot | “Export this report as a downloadable `.mdoc` snapshot.” Future edits to the live document leave the snapshot unchanged. |
| A regular file | “Create `actions.csv` with columns for owner, date and task. Deliver the file.” This requires file tools in the workspace. |

Bots use `doc` to maintain live documents and `deliver` to hand off files. Share a document link with another bot and ask it to update only its section. A document can include filters, forms, actions and receipts. The [Minibot Doc examples](minibot-doc.en.md) cover progress reporting and feedback.

The sidebar library (资料库) lists team deliverables. The bot page lists that bot's work. Search by filename, description or bot name. Preview text, Markdown and images, download a file or return to the original message. Delivered work keeps its original attribution even after a bot is deleted.

## Routines

Ask a bot to create or change a routine in chat. Specify when to run, where to find inputs and where to post results. Start from a message or template if convenient. Check the schedule, time zone and destination on the bot's Routines (例行任务) tab.

> Every Friday at 4 pm in the team's time zone, summarize unfinished items in this report. Post to the project group, flag missing owners and say when nothing changed.

Routines support one-time runs, recurring schedules and webhooks. Each run starts a fresh session with the previous result. Include a link when the bot should update a particular document.

**Example for forms.** Ask the bot to update the registration count whenever a form arrives. Copy its webhook URL to the form system. Anyone with the URL can trigger the routine, so keep it out of public logs and tickets. HTTP `202` acknowledges the trigger. Check the chat for completion. Runs missed while the workspace is offline aren't replayed automatically. [Request format and status codes](deploy.en.md#routine-webhooks).

Open Run history (执行记录) on a bot's Routines tab to check one routine or all runs, including links back to chat. Consecutive missed times appear together. Run a missed schedule once if it is still useful. The next scheduled time stays the same. For a missed one-time routine, the list and history both offer 补跑一次. They share a single attempt, even across browsers. If a bot named in the instruction has been renamed or left the group, check the members and update the instruction before running it again. For a watch, choose Check now (立即检查) to see the current state. Past observations cannot be reconstructed.

## Change alerts and pending work

**Watch registrations.** In a bot's messaging settings, connect a Feishu or Lark app, grant the relevant read access for tables, documents or calendars, publish the app and share the resource with it. Send the table link to that bot.

> Tell me how many registrations we have now. Check every 15 minutes and let me know here when the count reaches 30. Include the table link.

**Watch a pull request.** Send a public GitHub PR link and ask the bot to check every half hour and tell you if checks fail. You can also check public issues and PR status. Anonymous requests are subject to rate limits.

Creating a watch starts a baseline check. The first successful read establishes the starting point. Ask about the current value separately if it may already meet the condition. An alert fires when the condition becomes true, and can fire again after it clears. An unchanged check uses no model. The first read failure prompts a warning. Use Check now to see any ongoing error. Content checks on tables cover up to 500 rows. For larger tables, use a view or watch the total count. Calendar queries span up to 31 days and do not expand recurring events.

**Follow up.** Open Pending (待处理) in the sidebar to see today's brief. Jump to the original reply, credential card, missed run, outgoing draft or your own device request. Ask a bot for a list of unfinished work with links, or schedule a regular brief.

**Review a message before sending.** Ask the bot to draft a notice to a connected chat and wait for your approval. Review the account, destination and text in the original conversation. Edit, cancel or confirm there. If delivery is uncertain, check the destination before sending anything again. You can still ask the bot to send directly. After an interruption, check the original delivery receipt. You cannot retry the whole task once an outgoing message has been queued.

**Check consumption.** Expand Team model usage (团队模型用量) in Settings. View today, this week or this month by bot, model and routine. The team total includes automatic reply decisions, also shown separately. Cost estimates use current model prices and flag missing data. Set an optional monthly token reminder in a bot's details. It appears in the brief when reached and work continues. Deleting a group or bot preserves the team totals.

## Skills and MCP

- **Run a skill.** Type `/` at the start of a message, search by name or description and press Enter. Try `/grill-me Help me plan a reading group`. In a group you can mention a bot first, then type `/`.
- **Install a skill.** Inspect the Agent Skills directory, including `SKILL.md`, scripts and resources. Ask the bot to package a directory already in its workspace for itself or for the team. Workspace shell commands cannot fetch remote repositories. [Local Pi packages](deploy.en.md#optional-components) are managed separately.
- **Save a workflow.** Ask for a skill draft after verifying the steps. Review the inputs, steps, exceptions and example in chat. Choose the current bot or the team and confirm. Replacing a skill replaces all its files. The original requester can undo the save while that version is current.
- **Name an MCP tool.** Include the full name, such as `mcp__events__lookup_badge`, in your message to prioritize that tool. A clear match in your message can also bring one read-only tool into the first request. The bot can search for other tools by keyword.
- **Read a large result again.** Ask the same bot in the same chat to find a term or page through its saved results. References last up to seven days, subject to storage limits and current connection access.
- **Connect an MCP service.** Tell a bot which trusted HTTPS endpoint to use and which bots should have access. The server can reach public, internal and server-local addresses. `localhost` means the server host. Supply a header template such as `Authorization: Bearer ${secret:GITHUB_TOKEN}` and enter the actual token on the credential card. The server substitutes it at request time. Service responses may appear in chat. [Configure access](deploy.en.md#models-and-mcp).

### Search and read web pages

Under Settings → Team → [Web search and page retrieval](deploy.en.md#web-search-and-page-retrieval) (设置 → 团队 → 网页搜索与获取), choose the search service and retrieval method separately. External services may receive queries and full URLs. A direct fetch uses the bot's workspace, including any internal sites it can reach. Content may appear in job logs and model requests. Never include credentials in URLs.

## Messaging channels

1. Open a bot's settings, select Connect a chat platform (接入聊天软件) and search for your platform. Scan the code or enter credentials. Check the [channel setup guide](deploy.en.md#messaging-channels) for callback and conversation support.
2. For platforms that require binding, get a one-time code in the connection window or under Chat accounts (聊天账号) in personal settings. Send it in a direct message to the external bot, then send “Hello” to test the reply. Home Assistant and ntfy only receive notifications and skip binding.
3. On supported platforms, mention the bot in the group, confirm the group or topic in bot settings, then repeat your question. Only connect trusted accounts and internal groups.

## Use two devices in one task

1. Sign in on each Mac and choose Devices → Connect this Mac (设备 → 接入这台 Mac…). Pick a dedicated folder and the operations you want to allow. You can also [pair by CLI](deploy.en.md#pair-a-device).
2. In Devices (设备), open Manage (管理) for each Mac. Check that Git access (查看 Git 仓库) is enabled on one and Office text extraction (提取 Office 文本) on the other.
3. Ask the bot in chat to compare the last 20 commits on the first Mac with cells A1:H20 of the first worksheet in a spreadsheet on the second. Include each device’s name and the path relative to its shared folder.
4. Review requests in the conversation or on the Devices page before approving. If a device goes offline, the bot can continue with steps that don’t need it.

For a signed-in site, enable Browser Use on your Mac, specify its public HTTPS origin and sign in through the dedicated window. Only the owner can request static page text in a direct conversation. Inspect the excerpt on the Mac before sending it.

## Data and permissions

**Workspaces run bots.** By default the server starts a local Runner with a persistent directory per bot. To move a bot, wait for current work to finish, choose an online host in Bot settings → Advanced (设置 → 高级设置) and review affected routines. If the target goes offline before confirmation, the old assignment and grants remain. Memory follows the bot. Files, session logs and summaries stay on the previous host. When a workspace goes offline, keep the tab open and send the draft yourself once it reconnects.

**Personal devices require [separate pairing](deploy.en.md#pair-a-device).** Initially only the owner can request operations. Sharing allows teammates to ask. Only the owner sees the full parameters on the approval card. Check the path, operation, contents and destination. Approved files are copied into the workspace. File contents and window screenshots may reach the model. An offline device affects only steps that depend on it.

- In Devices (设备), review receipts, pause, unpair or revoke ongoing access. Scheduled, manual and webhook runs require separate grants for limited read-only operations. Recheck grants after changing the routine, its linked document or its effective time zone.
- Revocation cannot undo completed actions or recall delivered data. If a result is unknown (结果未知), inspect the device before repeating a write or command.
- MCP credentials and web provider keys are stored in plaintext in the database. Restrict access to the server, Runners, database, logs and backups. Anyone who can log in as the workspace account can read its local files. See [Device access](architecture/runtime.en.md#device-access) and [Data and recovery](architecture/runtime.en.md#data-and-recovery).
