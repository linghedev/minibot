/**
 * 文件的表：存在 server 上的文件的元数据，以及引用文件的成果（D2）和消息附件（D7）。
 * 文件的内容存在 `<数据目录>/files/` 下，表里只有元数据（存取经 `features/files/files.service.ts`）。
 * 没有被成果或消息附件引用的文件由 `sweepOrphans` 清掉（连同磁盘上的内容）。
 */
import { projects } from "./projects.ts";
import { index, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { users } from "./account.ts";
import { channels, messages, runs } from "./chats.ts";
import { createdAt, id } from "./columns.ts";

/**
 * 存在 server 上的文件的元数据（成果、附件共用，D2、D7）。内容在 `<数据目录>/files/<id 的前两个字符>/<id>`，存取都经 `features/files/files.service.ts`。
 * `name` 是原来的文件名（只用于显示和下载时的文件名，不拼进磁盘路径）；`mime` 是内容类型；`size` 是字节数（上限 20 MB，`integer` 够用）。
 * `uploaded_by` 是上传附件的成员，成果是空的。没有被 `deliverables` 或 `message_attachments` 引用的文件会被 `sweepOrphans` 删掉。
 */
export const files = pgTable("files", {
  id: id(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  uploadedBy: text("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/**
 * 成果（D2）归团队。和消息的作者一样，`bot_id` 不设外键，删除 Bot 后仍保留交付者的 id 和交付时的名称。
 * 对话、消息、任务被删时只把相应的列置空。单独删除成果时删文件，这行随之删除。
 */
export const deliverables = pgTable(
  "deliverables",
  {
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    id: id(),
    fileId: text("file_id")
      .notNull()
      .unique()
      .references(() => files.id, { onDelete: "cascade" }),
    botId: text("bot_id").notNull(),
    botName: text("bot_name").notNull(),
    channelId: text("channel_id").references(() => channels.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    runId: text("run_id").references(() => runs.id, { onDelete: "set null" }),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("deliverables_bot_time_idx").on(t.botId, t.createdAt),
    index("deliverables_time_idx").on(t.createdAt),
  ],
);

/** 消息的附件（D7）：一条消息最多 10 个，`position` 是显示的顺序（从 0 起）。一个文件只能属于一条消息。随消息删除。 */
export const messageAttachments = pgTable(
  "message_attachments",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    fileId: text("file_id")
      .notNull()
      .unique()
      .references(() => files.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.position] })],
);

/** 产物按稳定分组键归入团队项目，历史版本共用一条归档记录。 */
export const artifactProjects = pgTable("artifact_projects", {
  key: text("key").primaryKey(),
  project: text("project").notNull(),
});
