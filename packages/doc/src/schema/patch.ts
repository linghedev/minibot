/**
 * 文档变更的公共契约。每次只提交有限个明确操作，禁止任意 JSON 路径写入。
 * 服务端在同一事务内记录反向变更，撤销也是一次有版本前提的写入。
 */
import { z } from "zod";
import { manifestSchema, nodeSchema } from "./document.ts";
import {
  datasetSchema,
  keySchema,
  rowSchema,
  textSchema,
  valuesSchema,
  versionSchema,
} from "./values.ts";

const rowTarget = { datasetId: keySchema, rowId: keySchema };
const nodeTarget = { nodeId: keySchema, expectedVersion: versionSchema };
const place = {
  parent: keySchema.optional(),
  slot: keySchema.default("default"),
  before: keySchema.optional(),
};

/** 数据操作只比较目标行版本，修改树结构时还需核对文档位置。 */
export const operationSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("updateRow"),
    ...rowTarget,
    expectedVersion: versionSchema,
    set: valuesSchema,
  }),
  z.strictObject({ op: z.literal("insertRow"), ...rowTarget, set: valuesSchema }),
  z.strictObject({ op: z.literal("deleteRow"), ...rowTarget, expectedVersion: versionSchema }),
  z.strictObject({
    op: z.literal("updateNode"),
    ...nodeTarget,
    set: nodeSchema.shape.props,
    unset: z.array(z.string().max(100)).optional(),
  }),
  z.strictObject({ op: z.literal("insert"), ...place, source: textSchema.min(1).max(100_000) }),
  z.strictObject({ op: z.literal("move"), ...nodeTarget, ...place }),
  z.strictObject({
    op: z.literal("replace"),
    ...nodeTarget,
    source: textSchema.min(1).max(100_000),
  }),
  z.strictObject({ op: z.literal("remove"), ...nodeTarget }),
  z.strictObject({
    op: z.literal("dataset"),
    datasetId: keySchema,
    definition: datasetSchema.pick({ columns: true, source: true }).nullable(),
  }),
  z.strictObject({
    op: z.literal("declare"),
    set: z.strictObject({
      formulas: z
        .record(keySchema, manifestSchema.shape.formulas.unwrap().valueType.nullable())
        .optional(),
      actions: z
        .record(keySchema, manifestSchema.shape.actions.unwrap().valueType.nullable())
        .optional(),
      components: z
        .record(keySchema, manifestSchema.shape.components.unwrap().valueType.nullable())
        .optional(),
      rules: z
        .record(keySchema, manifestSchema.shape.rules.unwrap().valueType.nullable())
        .optional(),
      initial: valuesSchema.optional(),
    }),
  }),
  z.strictObject({
    op: z.literal("configure"),
    set: z.strictObject({
      title: manifestSchema.shape.title.optional(),
      summary: manifestSchema.shape.summary.unwrap().optional(),
      actions: manifestSchema.shape.actions.unwrap().optional(),
      components: manifestSchema.shape.components.unwrap().optional(),
      formulas: manifestSchema.shape.formulas.unwrap().optional(),
      rules: manifestSchema.shape.rules.unwrap().optional(),
      initial: manifestSchema.shape.initial.unwrap().optional(),
    }),
  }),
]);

/** 由编译器校验目标、依赖和最终结果。 */
export type Operation = z.infer<typeof operationSchema>;

/** 同一调用方重复提交相同的键返回原回执，不重复改动数据。 */
export const patchSchema = z.strictObject({
  idempotencyKey: textSchema.trim().min(1).max(160),
  expectedSeq: z.int().nonnegative().optional(),
  ops: z.array(operationSchema).min(1).max(500),
});

/** 补丁中的版本是对应对象的当前版本。 */
export type DocPatch = z.infer<typeof patchSchema>;

/** 增量只传受影响的对象，null 表示删除。 */
export const deltaSchema = z.strictObject({
  manifest: manifestSchema.optional(),
  insertOrder: z.record(keySchema, z.array(keySchema)).optional(),
  columnOrder: z.record(keySchema, z.array(keySchema)).optional(),
  datasets: z
    .record(keySchema, datasetSchema.pick({ columns: true, source: true }).nullable())
    .optional(),
  nodes: z.record(keySchema, nodeSchema.nullable()).default({}),
  rows: z.record(keySchema, z.record(keySchema, rowSchema.nullable())).default({}),
});

/** 文档内的一组变化，既能作为回放数据也能记录撤销前的旧值。 */
export type Delta = z.infer<typeof deltaSchema>;

/** 宿主已经确认的一次提交。 */
export type Change = { seq: number; delta: Delta };

/** 按同一采样窗口传入有序的数值进度，最多一次更新 500 条不同记录。 */
export const progressSchema = z.strictObject({
  idempotencyKey: patchSchema.shape.idempotencyKey,
  datasetId: keySchema,
  field: keySchema,
  samples: z
    .array(z.strictObject({ rowId: keySchema, expectedVersion: versionSchema, value: z.number() }))
    .min(1)
    .max(10_000),
});

/** 每项只允许一个数值，需保留的过程事件走普通的记录操作。 */
export type Progress = z.infer<typeof progressSchema>;
