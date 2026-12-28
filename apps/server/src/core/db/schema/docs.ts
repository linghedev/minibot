/**
 * 团队文档和版本。Bot 只作为署名或可更换的维护者，删除 Bot 不级联删除文档。
 * 每次变更写受影响的对象和一行提交日志，完整快照只在创建文档和显式发布时保存。
 */
import { projects } from "./projects.ts";
import {
  boolean,
  index,
  integer,
  json,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type {
  ComponentSpec,
  Delta,
  DocAction,
  DocNode,
  DocSnapshot,
  Manifest,
  Values,
  Columns,
} from "@minibot/doc/schema";
import type { DocComment } from "@minibot/protocol/api";
import type { Receipt } from "@minibot/doc";
import type { DocAccess } from "@minibot/protocol";
import { id, createdAt, time } from "./columns.ts";
import { routines } from "./routines.ts";

const author = () => ({ botId: text("bot_id").notNull(), botName: text("bot_name").notNull() });
const access = () => jsonb("access").$type<DocAccess>().notNull().default({});
const updated = () => time("updated_at").notNull().defaultNow();

/** 正式交付时间和后台更新时间分离，文档被放入回收站时保留所有关联。 */
export const documents = pgTable(
  "documents",
  {
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    id: id(),
    ...author(),
    maintainer: text("maintainer"),
    manifest: jsonb("manifest").$type<Manifest>().notNull(),
    seq: integer("seq").notNull(),
    access: access(),
    createdAt: createdAt(),
    updatedAt: updated(),
    deliveredAt: time("delivered_at"),
    trashedAt: time("trashed_at"),
    creationKey: text("creation_key").unique(),
    creationHash: text("creation_hash"),
  },
  (t) => [index("documents_listing_idx").on(t.trashedAt, t.deliveredAt)],
);
const docRef = () =>
  text("doc_id")
    .notNull()
    .references(() => documents.id, { onDelete: "cascade" });

/** 批注独立于发布快照和版本恢复，彻底删除文档时一起移除。 */
export const docComments = pgTable(
  "doc_comments",
  {
    docId: docRef(),
    id: id(),
    anchor: jsonb("anchor").$type<DocComment["anchor"]>().notNull(),
    resolved: boolean("resolved").notNull().default(false),
    messages: jsonb("messages").$type<DocComment["messages"]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("doc_comments_document_idx").on(t.docId, t.createdAt)],
);

/** 从首次保存的内容向前应用增量。与文档清单分开，单行读写不加载这份快照。 */
export const docOrigins = pgTable("doc_origins", {
  docId: docRef().primaryKey(),
  ...author(),
  snapshot: json("snapshot").$type<DocSnapshot>().notNull(),
});

/** 局部读取正文只需文档 ID 和节点 ID。 */
export const docNodes = pgTable(
  "doc_nodes",
  {
    docId: docRef(),
    nodeId: text("node_id").notNull(),
    node: jsonb("node").$type<DocNode>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.docId, t.nodeId] })],
);

/** 私有数据集随文档彻底删除。提升为共享数据集后 owner 为空，原引用仍然有效。 */
export const docDatasets = pgTable(
  "doc_datasets",
  {
    id: id(),
    name: text("name").notNull(),
    owner: text("owner").references(() => documents.id, { onDelete: "cascade" }),
    columns: json("columns").$type<Columns>().notNull(),
    access: access(),
    createdAt: createdAt(),
    updatedAt: updated(),
  },
  (t) => [index("doc_datasets_owner_idx").on(t.owner)],
);

/** 一份文档只能以一个别名绑定同一个源，确保共享变更只传播一次。 */
export const docBindings = pgTable(
  "doc_bindings",
  {
    docId: docRef(),
    alias: text("alias").notNull(),
    source: text("source")
      .notNull()
      .references(() => docDatasets.id, { onDelete: "restrict" }),
  },
  (t) => [
    primaryKey({ columns: [t.docId, t.alias] }),
    uniqueIndex("doc_binding_idx").on(t.source, t.docId),
  ],
);

/** 用顺序号稳定分页。删除后保留版本号，重插同一 ID 时不能重用旧版本。 */
export const docRows = pgTable(
  "doc_rows",
  {
    source: text("source")
      .notNull()
      .references(() => docDatasets.id, { onDelete: "cascade" }),
    rowId: text("row_id").notNull(),
    position: serial("position").notNull(),
    version: integer("version").notNull(),
    values: jsonb("values").$type<Values>(),
  },
  (t) => [
    primaryKey({ columns: [t.source, t.rowId] }),
    index("doc_rows_page_idx").on(t.source, t.position),
  ],
);

/** 同一文档的提交序号严格递增。幂等键包含已认证操作者，相同键只能对应同一份请求摘要。 */
export const docCommits = pgTable(
  "doc_commits",
  {
    docId: docRef(),
    seq: integer("seq").notNull(),
    ...author(),
    key: text("key").notNull(),
    digest: text("digest").notNull(),
    delta: jsonb("delta").$type<Delta>().notNull(),
    inverse: jsonb("inverse").$type<Delta>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.docId, t.seq] }),
    uniqueIndex("doc_commit_key_idx").on(t.docId, t.key),
  ],
);

/** 冻结发布时的内容、组件、实际数据，不受后续变更影响。 */
export const docPublications = pgTable(
  "doc_publications",
  {
    docId: docRef(),
    seq: integer("seq").notNull(),
    ...author(),
    summary: text("summary").notNull(),
    // JSONB 会按键长重排行 ID，冻结后仍要保持原表和折线图的业务顺序。
    snapshot: json("snapshot").$type<DocSnapshot>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.docId, t.seq] })],
);

/** 例行任务绑定保留原文档 ID。彻底删除后也不能让旧任务恢复运行。 */
export const docRoutines = pgTable(
  "doc_routines",
  {
    routineId: text("routine_id")
      .primaryKey()
      .references(() => routines.id, { onDelete: "cascade" }),
    docId: text("doc_id").notNull(),
  },
  (t) => [index("doc_routines_doc_idx").on(t.docId)],
);

/** 组件和模板的版本不可覆盖，停用只改变可用状态。 */
export const docAssets = pgTable(
  "doc_assets",
  {
    kind: text("kind", { enum: ["component", "template"] }).notNull(),
    name: text("name").notNull(),
    version: text("version").notNull(),
    ...author(),
    notes: text("notes").notNull(),
    parameters: jsonb("parameters").$type<string[]>().notNull(),
    digest: text("digest").notNull(),
    component: jsonb("component").$type<ComponentSpec>(),
    template: jsonb("template").$type<DocSnapshot>(),
    disabled: boolean("disabled").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.name, t.version] })],
);

/** 只保存链接凭据的摘要。首次授权的结构与列投影限定在线访问的最大范围。 */
export const docShares = pgTable(
  "doc_shares",
  {
    id: id(),
    docId: docRef(),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label").notNull(),
    passwordHash: text("password_hash"),
    requireLogin: boolean("require_login").notNull(),
    seq: integer("seq"),
    scope: jsonb("scope")
      .$type<{
        roots: string[];
        nodes: string[];
        actions: Record<string, string>;
        columns: Record<string, string[]>;
        sources: Record<string, string>;
        structure: string;
      }>()
      .notNull(),
    createdAt: createdAt(),
    expiresAt: time("expires_at"),
    revokedAt: time("revoked_at"),
  },
  (t) => [index("doc_shares_doc_idx").on(t.docId)],
);

/** 同一访问者同一请求只能受理一次。输入、身份和执行详情不发给其他访问者。 */
export const docRequests = pgTable(
  "doc_requests",
  {
    id: id(),
    docId: docRef(),
    nodeId: text("node_id").notNull(),
    rowId: text("row_id"),
    bindingHash: text("binding_hash"),
    version: integer("version").notNull(),
    actionId: text("action_id").notNull(),
    definition: jsonb("definition").$type<DocAction>().notNull(),
    inputs: jsonb("inputs").$type<Values>().notNull(),
    actor: text("actor").notNull(),
    key: text("key").notNull(),
    digest: text("digest").notNull(),
    target: text("target"),
    shareId: text("share_id").references(() => docShares.id, { onDelete: "cascade" }),
    runId: text("run_id"),
    status: text("status").$type<Receipt["status"]>().notNull(),
    message: text("message").notNull(),
    createdAt: createdAt(),
    updatedAt: updated(),
  },
  (t) => [
    uniqueIndex("doc_request_key_idx").on(t.docId, t.actor, t.key),
    index("doc_requests_status_idx").on(t.docId, t.status),
    index("doc_requests_run_idx").on(t.runId),
  ],
);

/** 记录上次条件和触发时间，重启后仍能识别首次满足条件。 */
export const docRules = pgTable(
  "doc_rules",
  {
    docId: docRef(),
    name: text("name").notNull(),
    matched: boolean("matched").notNull(),
    lastAt: time("last_at"),
  },
  (t) => [primaryKey({ columns: [t.docId, t.name] })],
);
