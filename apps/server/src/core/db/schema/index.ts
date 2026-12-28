/**
 * 数据表的定义（PRD 6.5 节），Drizzle 的写法，一组相关的表一个文件，这里汇总成一个包含全部表的对象：
 * `core/db/client.ts` 交给 Drizzle，drizzle-kit 按它生成迁移 SQL（`pnpm --filter @minibot/server db:generate`，
 * 生成到 `apps/server/drizzle/`）。改了表之后要重新生成并一起提交。代码里引用表也从这里取。
 *
 * 几个统一的做法：
 * - 主键是文本。server 生成的用 `randomUUID()`；`machines.id` 是 runner 首次运行时自己生成的；`runs.id` 就是任务 id。
 *   不用 `uuid` 类型：地址里带来的 id 格式不对时，查询只是查不到，不会让数据库报错。
 * - 时间都是 `timestamptz`，读出来是 `Date`；接口里用毫秒时间戳。
 * - 取值只有固定几种的列用文本加 `check`，不用 PostgreSQL 的枚举类型，以后加一种取值只需要改约束。
 * - 删除时的处理：机器被移除时上面的 Bot 不删，`bots.machine_id` 置空（D1）；删除 Bot 时级联删除它自己的对话、
 *   任务、例行任务、技能和连接。对话删除时里面的消息和任务一起删。成果归团队，保留原署名。
 * - 文件（成果、附件）的内容存在磁盘上，表里只有元数据，没人引用的文件随后清掉，见本目录 `files.ts` 开头的说明。
 * - 技能和连接的归属：`owner_bot_id` 为空是团队共享的，有值是那个 Bot 自己的。
 * - 机器是否在线不落库，以 hub 里有没有它的连接为准。
 */
export * from "./account.ts";
export * from "./machines.ts";
export * from "./bots.ts";
export * from "./chats.ts";
export * from "./routines.ts";
export * from "./settings.ts";
export * from "./files.ts";
export * from "./skills.ts";
export * from "./connections.ts";
export * from "./docs.ts";
export * from "./devices.ts";
export * from "./im.ts";
export * from "./knowledge.ts";
export * from "./calendar.ts";
export * from "./bookmarks.ts";
export * from "./glossary.ts";
export * from "./announcements.ts";
export * from "./goals.ts";
export * from "./team-skills.ts";
export * from "./approvals.ts";
export * from "./decisions.ts";
export * from "./projects.ts";
export * from "./handoffs.ts";
export * from "./tables.ts";
export * from "./tags.ts";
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
export * from "./canned-replies.ts";
export * from "./saved.ts";
export * from "./chatTaskTodos.ts";
export * from "./kanbanTodos.ts";
export * from "./todos.ts";
