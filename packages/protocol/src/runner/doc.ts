/**
 * Bot 的文档工具。每个操作各自校验，宿主从运行中的任务解析调用者身份。
 * 写作语法、结构和数据沿用独立文档包的定义。
 */
import { z } from "zod";
import {
  componentSchema,
  docInputSchema,
  keySchema,
  patchSchema,
  progressSchema,
  querySchema,
  textSchema,
  valuesSchema,
} from "@minibot/doc/schema";

const docId = keySchema;
const name = keySchema;
const version = componentSchema.shape.version;
const seq = z.int().positive();
const page = {
  limit: z.int().min(1).max(100).default(30),
  offset: z.int().nonnegative().default(0),
};
const selection = {
  nodeId: keySchema.optional(),
  datasetId: keySchema.optional(),
  rowId: keySchema.optional(),
};
const historyTarget = {
  ...selection,
  section: z.enum(["formulas", "actions", "initial", "components", "rules"]).optional(),
  key: keySchema.optional(),
};
const kind = z.enum(["component", "template"]);
const keys = z.array(keySchema).max(100);
const settings = {
  title: textSchema.trim().min(1).max(160),
  values: valuesSchema.optional(),
  roles: z.record(keySchema, keySchema).optional(),
  sources: z.record(keySchema, keySchema).optional(),
};

/** 省略列表时同团队所有 Bot 均可修改。列表为空时只允许人类解除限制。 */
export const docAccessSchema = z.strictObject({
  writers: keys.optional(),
  fields: z.record(keySchema, keys).optional(),
  insert: z.boolean().optional(),
  update: z.boolean().optional(),
  remove: z.boolean().optional(),
});

/** 显式限制某个数据集或文档的写入；数据字段限制按 Bot ID 设置。 */
export type DocAccess = z.infer<typeof docAccessSchema>;

/** 创建、定位、读取、变更、交付、历史、回执与团队资产。 */
export const docArgsSchema = z
  .discriminatedUnion("op", [
    z.strictObject({
      op: z.literal("create"),
      document: docInputSchema,
      idempotencyKey: keySchema.optional(),
    }),
    z.strictObject({
      op: z.literal("search"),
      q: textSchema.max(150).optional(),
      maintainer: keySchema.optional(),
      dataset: keySchema.optional(),
      trash: z.boolean().optional(),
      ...page,
    }),
    z.strictObject({
      op: z.literal("outline"),
      docId,
      parent: keySchema.optional(),
      depth: z.int().min(1).max(32).default(3),
      ...page,
    }),
    z.strictObject({
      op: z.literal("read"),
      docId,
      ...selection,
      fields: keys.optional(),
      section: z
        .enum(["actions", "rules", "formulas", "components", "initial", "permissions"])
        .optional(),
      key: keySchema.optional(),
    }),
    z.strictObject({ op: z.literal("query"), docId, query: querySchema }),
    z.strictObject({
      op: z.literal("changes"),
      docId,
      since: z.int().nonnegative(),
      ...historyTarget,
      limit: page.limit,
    }),
    z.strictObject({ op: z.literal("history"), docId, ...historyTarget, ...page }),
    z.strictObject({ op: z.literal("progress"), docId, ...progressSchema.shape }),
    z.strictObject({ op: z.literal("patch"), docId, ...patchSchema.shape }),
    z.strictObject({
      op: z.literal("undo"),
      docId,
      seq,
      ...historyTarget,
      idempotencyKey: keySchema,
    }),
    z.strictObject({
      op: z.literal("restoreVersion"),
      docId,
      seq,
      expectedSeq: seq,
      scope: z.enum(["data", "structure", "all"]),
      datasetId: keySchema.optional(),
      rowIds: z.array(keySchema).min(1).max(500).optional(),
      idempotencyKey: keySchema,
    }),
    z.strictObject({
      op: z.literal("publish"),
      docId,
      seq,
      summary: textSchema.trim().max(1000).optional(),
    }),
    z.strictObject({
      op: z.literal("deliver"),
      docId,
      summary: textSchema.trim().max(1000).optional(),
    }),
    z.strictObject({
      op: z.literal("export"),
      docId: docId.optional(),
      document: docInputSchema.optional(),
      format: z.enum(["mdoc", "md"]).optional(),
      fileName: textSchema.trim().min(1).max(240).optional(),
      // 由 runner 填写，文件卡片要和发起导出的那次工具调用对应。
      toolCallId: z.string().trim().min(1).max(200),
    }),
    z.strictObject({ op: z.literal("maintainer"), docId, botId: keySchema }),
    z.strictObject({ op: z.literal("trash"), docId }),
    z.strictObject({ op: z.literal("restore"), docId }),
    z.strictObject({
      op: z.literal("bindRoutine"),
      docId,
      routineId: keySchema,
      detach: z.boolean().optional(),
    }),
    z.strictObject({ op: z.literal("promote"), docId, datasetId: keySchema, name }),
    z.strictObject({ op: z.literal("datasets"), q: textSchema.max(150).optional(), ...page }),
    z.strictObject({
      op: z.literal("bind"),
      docId,
      datasetId: keySchema,
      source: keySchema,
      expectedSeq: seq,
    }),
    z.strictObject({
      op: z.literal("permissions"),
      docId,
      datasetId: keySchema.optional(),
      access: docAccessSchema,
    }),
    z.strictObject({
      op: z.literal("requests"),
      docId,
      nodeId: keySchema.optional(),
      requestId: keySchema.optional(),
      ...page,
    }),
    z.strictObject({
      op: z.literal("receipt"),
      docId,
      requestId: keySchema,
      status: z.enum(["running", "succeeded", "failed", "cancelled"]),
      message: textSchema.trim().min(1).max(1000),
    }),
    z.strictObject({
      op: z.literal("catalog"),
      kind: kind.optional(),
      name: name.optional(),
      version: version.optional(),
      ...page,
    }),
    z.strictObject({
      op: z.literal("registerComponent"),
      name,
      component: componentSchema,
      notes: textSchema.max(512).optional(),
    }),
    z.strictObject({
      op: z.literal("install"),
      docId,
      name,
      version,
      as: name.optional(),
      expectedSeq: seq,
      preview: z.boolean().optional(),
    }),
    z.strictObject({ op: z.literal("disable"), kind, name, version, disabled: z.boolean() }),
    z.strictObject({
      op: z.literal("registerTemplate"),
      docId,
      name,
      version,
      notes: textSchema.max(512).optional(),
      parameters: keys.optional(),
    }),
    z.strictObject({
      op: z.literal("instantiate"),
      name: name.optional(),
      version: version.optional(),
      docId: docId.optional(),
      ...settings,
    }),
    z.strictObject({
      op: z.literal("upgrade"),
      docId,
      name,
      from: version,
      version,
      expectedSeq: seq,
      select: z.array(textSchema.max(200)).max(1000).optional(),
      preview: z.boolean().default(true),
    }),
    z.strictObject({ op: z.literal("check"), document: docInputSchema }),
  ])
  .superRefine((args, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (args.op === "export") {
      if (!!args.docId === !!args.document) fail("导出时请提供 docId 或 document，二选一");
      const ext = args.fileName?.match(/\.(mdoc|md)$/i)?.[1]?.toLowerCase();
      if (args.format && ext && args.format !== ext) fail("导出格式和文件名的扩展名不一致");
    }
    if (
      args.op === "read" ||
      args.op === "undo" ||
      args.op === "changes" ||
      args.op === "history"
    ) {
      if ([args.nodeId, args.datasetId, args.section].filter(Boolean).length > 1)
        fail("请指定一种读取或撤销目标");
      if (args.rowId && !args.datasetId) fail("指定 rowId 时需要 datasetId");
      if (args.key && !args.section) fail("指定 key 时需要 section");
    }
    if (args.op === "restoreVersion") {
      if (args.datasetId && args.scope !== "data") fail("恢复指定数据集请使用 data 范围");
      if (args.rowIds && !args.datasetId) fail("恢复记录需要指定 datasetId");
    }
  });

/** 每次工具调用只做一种操作。 */
export type DocArgs = z.infer<typeof docArgsSchema>;
