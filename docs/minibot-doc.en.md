# Track progress and collect feedback with Minibot Doc

[简体中文](minibot-doc.md) · English · [Home](../README.en.md) · [Team guide](guide.en.md)

Ask a bot to create a document in chat. It writes the content, maintains the data and adds interactions such as filters, buttons and forms. Once the bot delivers it, the chat card and the library (资料库) open the same document.

## Choose a format

You can ask in plain language or select the built-in `/minibot-doc` skill. Specify a filename or format when it matters.

| Request | Result |
|---|---|
| “Draw the system. A browser reaches the order service through a gateway. The service reads and writes PostgreSQL.” | An architecture diagram in a live document. It can include alternate views and progress when status data is available. |
| “Turn this week's tasks into a release report.” | A live document card. Ask the bot to update the same report next week. |
| “Send a downloadable copy of the report, file only.” | A `.mdoc` snapshot. Later changes to the online report leave this file unchanged. |
| “Export the report as `report.md`.” | A Markdown file with the requested name. |

Close the document with the top-right button or Esc to return to chat or the library. If a dialog or history panel is open, Esc closes that first. A document opened from a direct link returns to the team library.

## Try a release report

Give a bot the relevant project files, task list or test report. For example, a team releasing a knowledge base could ask for this.

> Create a Minibot Doc for our knowledge base launch and deliver it to the team library. Diagram import, OCR, indexing, retrieval, acceptance tests and rollout. Show each stage's owner and status. Link nodes to tasks and let me filter tasks by owner. Count passed tests from the results. Mark missing results as pending. Leave rollout for later.

Share the delivered link with a testing bot. Specify which parts it should maintain.

> After each retest, update only the acceptance results and related tasks in this document. Notify me if a test fails or the full suite passes.

A document can also request an action from its maintainer. For consequential actions, describe the condition, confirmation and expected result.

> Add a “Release after tests pass” button. Explain the impact and ask for confirmation. Run once for the whole team. After all 20 tests pass, ask the authorized release bot to enable the trial, verify it and post the result here. If it lacks access, explain what's missing.

At 19/20 the action waits. After the last test passes, the server rechecks the conditions, target and grants before dispatch. The bot needs access through its workspace or configured tools. If the connection drops or the outcome is unknown, check the request ID and external state before retrying.

### Explore the examples

The [design build](deploy.en.md#static-designs) uses sample data. Refreshing resets its state. It leaves the team library untouched.

| Path | Try this |
|---|---|
| `/design/docs/launch` | Follow a release and review its acceptance criteria. Add `?history=1` to open history. |
| `/design/docs/visuals` | Select the OCR step and switch diagram views. Inspect the evidence for question two and replay its retrieval steps. Request a simulated retest to see approval and a receipt. |
| `/design/docs/profit` | Select a month on the chart to filter its underlying records. |
| `/design/docs/quotation` | Explore a supplier quote form. |

### Review a change or restore a version

Open the document's overflow menu and choose History (历史记录). Entries are grouped by month. Consecutive edits by the same bot in one minute can be expanded. Select an entry and use the previous and next controls to inspect changes. Turn off Show changes (显示更改) to read the old content. Return to document (返回文档) preserves your place, filters and unsubmitted inputs.

Choose Restore this version (还原此历史记录) to restore the document body, its local data or both. This adds a history entry. Later versions, current shared data and completed actions remain intact. Review again if someone edited the document while you were confirming. Ask a bot with write access if you lack permission.

An ordinary delivery card opens the latest document. For a fixed report, ask the bot to publish a snapshot and send its card. A Friday report can show 19/20 after Monday's live document reaches 20/20. Publishing a snapshot does not create an external link. External visitors cannot browse team history.

## Reuse one dataset across documents

> Use confirmed revenue and expenses to prepare a monthly report. State the currency, units and business date. Selecting a month on the profit chart should show its transactions. Add a button that asks the finance bot to review that month. Reuse the same data for a separate quarterly summary.

- A bot can promote a local table to a team dataset. Other documents reference its source ID. A correction updates every live document linked to that source.
- For batched progress numbers, each row keeps its final value in the batch. Record individual orders, payments, status changes and confirmations separately.
- Filters and expanded details are local to each viewer. Open documents update after the server confirms changes and retain valid selections.
- A detail-only table with more than 200 rows can load in pages on the team site. Charts, formulas and repeated lists need their complete input. For large transaction logs, keep a chart summary separate from the detail table.

## Collect quotes from suppliers

Ask the procurement bot to list items and quantities, collect supplier name, tax-inclusive price, date and notes, and issue a receipt for each submission. Keep the comparison of suppliers in a separate internal report.

1. Open Share (分享). The default team link requires sign-in. Choose External link (外部链接) to share outside the team.
2. Name the link and restrict it to the item list and quote form. Check visible columns and any fields required by charts. Under Allow visitor submissions (允许访问者提交), enable only the quote action. A link without actions permits reading and local filtering.
3. The default link has no expiration date. Set an expiry, passcode or team login requirement as appropriate. Check the visitor view before sharing.
4. Create a separate link for each supplier. Each link has its own scope, passcode, expiry and revocation state.

An anonymous receipt is tied to the original link and browser storage. Switching browsers, clearing storage or using private browsing may make it unavailable. An anonymous browser identifier cannot prove identity. With sign-in required, receipts follow the link and team member. Team members can see all submissions.

A live link follows updates within its approved scope. New sections, sources, formulas or actions do not automatically expand that scope. **New values in already shared fields and text can become visible externally.** Check captions, free text and receipts before updates. To share fixed content, publish a report first and share that version. Archived reports cannot accept business requests.

## Maintain and recover a document

| Goal | How to do it |
|---|---|
| Assign a maintainer | Open document management from the team library and select a bot. By default, other bots, including newly added bots, can edit too. |
| Restrict changes to test results | In Bot write permissions (Bot 修改权限), restrict writers, columns and operations for the document or dataset. Shared dataset limits apply to every reference. Members retain read access. |
| Publish every Friday | Ask a bot to create a [routine](guide.en.md#routines) bound to this document, verify the data and publish a snapshot. |
| Undo an edit | Specify the task, formula or section and approximate time. Compare later changes before undoing a conflicting edit. |
| Restore last week's layout | Restore the body, layout and interaction rules from history while keeping current data. Name a shared source explicitly if you need to restore it, since other documents may use it. |
| Reuse a design | Start from an existing document or versioned team template. Provide the new parameters, data and owners. Templates omit original business records and running automations. Review changes before upgrading. |
| Replace a deleted bot | Delivered work stays in the library. Choose a new maintainer and check outstanding requests. A new bot with the old name does not inherit them. |
| Remove a document | Move it to the trash. Links stop working and related routines pause. Restoring resumes the schedule without replaying missed runs. Permanent deletion requires the full title. |

## Offline copies and integrations

Choose an export under Share → Team (分享 → 团队内部). **HTML and `.mdoc` copies include the entire document's data, including rows hidden by filters.** Use a scoped external link to share a subset. Distributed files cannot be revoked remotely.

- **HTML** includes a reader with filters, drill-down and replay. Offline copies cannot submit operations to a bot. External images and links depend on their sources.
- **Markdown** exports the selected version with its initial filters, all tabs and all table pages. Metrics keep calculated values. Tasks become checklists, charts become tables and architecture diagrams list nodes, status and connections. Forms and actions are inactive.
- **`.mdoc`** imports as a new document with a new ID. Sharing settings, requests, automation rules and source bindings stay with the original. Reconfigure actions after importing. Code components display fallback content. Archives are limited to 16 MiB.

For developers, the [document package](../packages/doc/README.md), [storage and validation design](architecture/11-minibot-doc.md), [authoring skill](../apps/runner/skills/minibot-doc/SKILL.md) and [tool examples](../apps/runner/skills/minibot/references/doc.md) include implementation details in Chinese.
