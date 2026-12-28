/**
 * 阅读器、资料库和外部链接的契约。团队内入口要求登录，链接访问单独校验。
 * 对外只返回经过投影的快照和该访问者自己的回执。
 */
import { z } from "zod";
import {
  keySchema,
  textSchema,
  valuesSchema,
  snapshotSchema,
  tableQuerySchema,
  type TablePage,
  type DocSnapshot,
  type Change,
  type Delta,
} from "@minibot/doc/schema";
import type { Receipt } from "@minibot/doc";
import { docAccessSchema } from "#runner/doc.ts";

/** 同一个标签页切换编辑位置时复用会话标识。 */
export const presenceSchema = z.strictObject({
  session: keySchema,
  nodeId: keySchema.nullable(),
  paragraph: z.int().positive().optional(),
});
/** 仅把选区和成员提供的参考资料交给 Bot。 */
export const suggestSchema = z.strictObject({
  botId: keySchema,
  selection: textSchema.min(1).max(16000),
  task: z.enum(["改写", "补数据", "缩短"]),
  reference: textSchema.max(8000),
});
/** 新增正文按文档版本定位，已有正文只比较节点版本。 */
export const canvasSchema = z.strictObject({
  nodeId: keySchema.nullable(),
  version: z.int().positive(),
  text: textSchema.min(1).max(100000),
  idempotencyKey: keySchema,
});

const commentText = textSchema.trim().min(1, "请填写批注").max(2000, "批注不能超过 2000 个字符");
const anchorSchema = z.object({
  nodeId: keySchema,
  seq: z.int().positive(),
  quote: textSchema.min(1).max(1000, "选文不能超过 1000 个字符"),
  offset: z.int().nonnegative(),
});
/** 位置按节点渲染后的文本计数，和浏览器 Range 一样使用 UTF-16。 */
export type CommentAnchor = z.infer<typeof anchorSchema>;
const noteFields = { text: commentText, picked: z.array(z.uuid()).max(100).optional() };
/** 选单提供同名候选的优先顺序，实际提及由服务端根据正文和团队名单确认。 */
export const commentSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), anchor: anchorSchema, ...noteFields }),
  z.object({ op: z.literal("reply"), id: z.uuid(), ...noteFields }),
  z.object({ op: z.literal("resolve"), id: z.uuid(), resolved: z.boolean() }),
]);
/** 首条发言与后续回复按写入顺序排列。 */
export type DocComment = {
  id: string;
  anchor: CommentAnchor;
  resolved: boolean;
  messages: {
    id: string;
    author: string;
    memberId: string;
    text: string;
    time: number;
    mentions?: { members: string[]; bots: string[] };
  }[];
};

const num = z.coerce.number().int().positive();
const keys = z.array(keySchema).max(2000);
const visitor = textSchema.regex(/^[\w-]{32,96}$/);
/** 文档库列表按正式交付时间排列，静默更新不影响顺序。 */
export const docsQuerySchema = z.object({
  q: textSchema.max(150).optional(),
  botId: keySchema.optional(),
  trash: z.enum(["1"]).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
  limit: num.max(200).optional(),
});

/** 发布版本和在线读取位置互相独立。 */
export const docReadSchema = z.object({ seq: num.optional(), windows: z.literal("1").optional() });

/** 历史侧栏用开区间向前翻页，持续更新不会挤走旧记录。 */
export const historyQuerySchema = z.strictObject({
  before: num.optional(),
  limit: num.max(100).default(40),
});

/** 时点预览可以选择任意已有提交，外部链接仍只支持明确发布的版本。 */
export const revisionQuerySchema = z.strictObject({ seq: num });

/** 成员确认时要带上最近一次看到的在线序号，不能覆盖并发变更。 */
export const restoreRevisionSchema = z.strictObject({
  seq: z.int().positive(),
  expectedSeq: z.int().positive(),
  idempotencyKey: keySchema,
  scope: z.enum(["structure", "data", "all"]),
});

/** 从指定提交后按升序取增量。 */
export const docSinceSchema = z.object({ since: z.coerce.number().int().nonnegative() });

/** 客户端只需要分页数据的变动提示，数据集名走请求体以支持多个长名称。 */
export const docSyncSchema = docSinceSchema.extend({ windows: keys });

/** 阅读器携带节点和动作版本，服务端重查声明后才会受理。 */
export const intentSchema = z.strictObject({
  nodeId: keySchema,
  rowId: keySchema.optional(),
  version: z.int().positive(),
  request: keySchema,
  inputs: valuesSchema,
  idempotencyKey: keySchema,
  confirmed: z.boolean(),
  seq: z.int().positive(),
});

/** 允许多个独立链接。默认仅允许本地交互，固定发布版本禁止业务动作。 */
export const shareSchema = z.strictObject({
  label: textSchema.trim().min(1).max(100),
  roots: keys.optional(),
  actions: keys.default([]),
  expectedSeq: z.int().positive().optional(),
  columns: z.record(keySchema, keys).optional(),
  seq: z.int().positive().optional(),
  expiresAt: z.int().positive().optional(),
  password: textSchema.min(6).max(128).optional(),
  requireLogin: z.boolean().default(false),
});

/** 访问者密钥由浏览器生成并按链接保管，不通过 URL、查询参数或引用来源传递。 */
export const visitorSchema = z.strictObject({
  visitor,
  password: textSchema.max(128).optional(),
  since: z.int().nonnegative().optional(),
});

/** 管理动作只在正式登录入口提供。永久删除要提供文档名作确认。 */
export const manageSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("restore") }),
  z.strictObject({ op: z.literal("trash") }),
  z.strictObject({ op: z.literal("purge"), title: textSchema.min(1).max(160) }),
  z.strictObject({ op: z.literal("maintainer"), botId: keySchema }),
  z.strictObject({
    op: z.literal("permissions"),
    datasetId: keySchema.optional(),
    access: docAccessSchema,
    expected: textSchema.max(128).optional(),
  }),
]);

/** 团队在管理弹窗按需查看当前权限。保存时携带相同的摘要，避免两个成员互相覆盖。 */
export type WriteScope = {
  datasetId?: string;
  shared: boolean;
  columns: string[];
  access: z.infer<typeof docAccessSchema>;
  etag: string;
};

/** 归档副本导入后重新分配 ID，不恢复宿主权限。 */
export const importDocSchema = z.strictObject({ snapshot: snapshotSchema });

/** 团队资料库条目只含文档身份和交付信息。 */
export type DocSummary = {
  id: string;
  title: string;
  summary: string;
  seq: number;
  botId: string;
  botName: string;
  maintainer: string | null;
  deliveredAt: number | null;
  updatedAt: number;
  trashedAt: number | null;
};

/** 发布序号冻结正文、业务数据及组件声明。 */
export type Publication = { seq: number; summary: string; createdAt: number; botName: string };

/** 右栏只需要提交时间与署名，发布的版本另外提供固定报告链接。 */
export type RevisionInfo = {
  seq: number;
  author: string;
  authorId?: string;
  createdAt: number;
  published?: boolean;
  note?: string;
};

/** 历史记录按提交倒序排列，before 缺省表示没有更早记录。 */
export type DocHistory = { latest: number; items: RevisionInfo[]; before?: number };

/** 返回所选时间的完整状态与该次变化前的值。历史只允许阅读，不能沿用动作或回执。 */
export type DocRevision = {
  snapshot: DocSnapshot;
  inverse?: Delta;
  disabled: string[];
};

/** 新链接创建时才返回随机凭据。 */
export type DocShare = {
  id: string;
  label: string;
  roots: string[];
  actions: string[];
  protected: boolean;
  requireLogin: boolean;
  seq: number | null;
  expiresAt: number | null;
  createdAt: number;
  revokedAt: number | null;
};

/** 完整阅读位置。在线视图可进一步同步，发布视图始终只读。 */
export type DocPage = {
  snapshot: DocSnapshot;
  info: DocSummary;
  publication?: Publication;
  receipts: Receipt[];
  disabled: string[];
};

/** 变更通知只作提示，按游标补拉时回执与内容分别更新。 */
export type DocUpdates = {
  info: DocSummary;
  changes: Change[];
  nextSeq: number;
  more: boolean;
  receipts: Receipt[];
  disabled: string[];
  resetRequired?: boolean;
};

/** 受限链接的正文与回执；游标没变时可省略正文。 */
export type SharedPage = {
  snapshot?: DocSnapshot;
  receipts: Receipt[];
  readonly: boolean;
  allowed: string[];
  disabled: string[];
};

/** 阅读器接口统一在 Api 中登记，Bot 的写作入口不暴露给匿名请求。 */
export type DocApi = {
  "POST /api/docs/:id/presence": {
    body: z.infer<typeof presenceSchema>;
    response: { name: string; nodeId: string; paragraph?: number | undefined }[];
  };
  "POST /api/docs/:id/suggest": { body: z.infer<typeof suggestSchema>; response: { text: string } };
  "POST /api/docs/:id/canvas": { body: z.infer<typeof canvasSchema>; response: { seq: number } };
  "GET /api/docs/:id/comments": { response: DocComment[] };
  "POST /api/docs/:id/comments": { body: z.infer<typeof commentSchema>; response: DocComment };
  "GET /api/docs": { query: z.infer<typeof docsQuerySchema>; response: DocSummary[] };
  "POST /api/docs/import": { body: z.infer<typeof importDocSchema>; response: { id: string } };
  "GET /api/docs/:id": { query: z.infer<typeof docReadSchema>; response: DocPage };
  "GET /api/docs/:id/history": { query: z.input<typeof historyQuerySchema>; response: DocHistory };
  "GET /api/docs/:id/revision": {
    query: z.infer<typeof revisionQuerySchema>;
    response: DocRevision;
  };
  "POST /api/docs/:id/restore": {
    body: z.infer<typeof restoreRevisionSchema>;
    response: { seq: number };
  };
  "GET /api/docs/:id/changes": { query: z.infer<typeof docSinceSchema>; response: DocUpdates };
  "POST /api/docs/:id/sync": { body: z.infer<typeof docSyncSchema>; response: DocUpdates };
  "POST /api/docs/:id/query": { body: z.infer<typeof tableQuerySchema>; response: TablePage };
  "POST /api/docs/:id/request": { body: z.infer<typeof intentSchema>; response: Receipt };
  "POST /api/docs/:id/manage": { body: z.infer<typeof manageSchema>; response: { ok: true } };
  "GET /api/docs/:id/permissions": { response: WriteScope[] };
  "GET /api/docs/:id/shares": { response: DocShare[] };
  "POST /api/docs/:id/shares": {
    body: z.input<typeof shareSchema>;
    response: DocShare & { token: string };
  };
  "DELETE /api/docs/:id/shares/:share": { response: { ok: true } };
  "POST /api/shared/:token": { body: z.infer<typeof visitorSchema>; response: SharedPage };
  "POST /api/shared/:token/request": {
    body: z.infer<typeof visitorSchema> & { intent: z.infer<typeof intentSchema> };
    response: Receipt;
  };
};
