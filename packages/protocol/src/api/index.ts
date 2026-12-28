/**
 * 包入口 `@minibot/protocol/api`：网页 ↔ server 的接口约定，包括资源类型、每个 HTTP 接口的请求和响应、`/ws` 上的推送事件。
 * 0.2 的七条功能（D1 ～ D7，见 PRD 6.1 节）用到的类型、接口和事件也都在这里，各自的注释标了是哪一条。
 * server 和 web 都从这里引用，不各写一份。
 *
 * 一类资源一个文件；HTTP 接口的路径和全部接口通用的约定在 `endpoints.ts`，`/ws` 上的消息在 `ws.ts`。
 * 要校验的请求体和查询参数在各领域的文件里写成 zod schema，类型由 schema 推出，server 的 routes 校验和网页的表单共用同一份；
 * 哪些接口有 schema，见 `docs/architecture.md` 第 6 节。`fields.ts` 是这些 schema 共用的写法，只在本包里用，不从这里导出。
 */
export * from "./projects.ts";
export * from "./account.ts";
export * from "./bots.ts";
export * from "./chats.ts";
export * from "./connections.ts";
export * from "./endpoints.ts";
export * from "./files.ts";
export * from "./machines.ts";
export type { PiCatalog } from "#common/pi.ts";
export * from "./messages.ts";
export * from "./providers.ts";
export * from "./routines.ts";
export * from "./settings.ts";
export * from "./web-tools.ts";
export * from "./skills.ts";
export * from "./bookmarks.ts";
export * from "./team-memory.ts";
export * from "./ws.ts";
export * from "./docs.ts";
export * from "./devices.ts";
export { MAX_TASK_DEVICES, type TaskDeviceTarget } from "#common/device-selection.ts";
export * from "./im.ts";
export * from "./im-platforms.ts";
export * from "./knowledge.ts";
export * from "./calendar.ts";
export * from "./glossary.ts";
export * from "./announcements.ts";
export * from "./goals.ts";
export * from "./polls.ts";
export * from "./roles.ts";
export * from "./team-skills.ts";
export * from "./approvals.ts";
export * from "./decisions.ts";
export * from "./handoffs.ts";
export * from "#common/tables.ts";
export * from "./tags.ts";
export * from "./workflows.ts";
export * from "./blueprints.ts";
export * from "./drafts.ts";
export * from "./intake.ts";
export * from "./blockers.ts";
export * from "./bugs.ts";
export * from "./incidents.ts";
export * from "./milestones.ts";
export * from "./oncall.ts";
export * from "./release-checks.ts";
export * from "./releases.ts";
export * from "./requests.ts";
export * from "./sprints.ts";
export * from "./retros.ts";
export * from "./snippets.ts";
export * from "./standups.ts";
export * from "./nudges.ts";
export * from "./agendas.ts";
export * from "./meetings.ts";
export * from "./time-logs.ts";
export * from "./weekly.ts";
export * from "./search.ts";
export * from "./canned-replies.ts";
export * from "./saved.ts";
export * from "./chatTaskTodos.ts";
export * from "./kanbanTodos.ts";
export * from "./todos.ts";
