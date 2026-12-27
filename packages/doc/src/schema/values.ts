/**
 * 文档、记录和组件共用的基本值。输入的键还会用于对象索引和路径查找，保留原型上的名字。
 * 记录只能有一层标量，关联用稳定 id，避免一次补丁带入无界的对象树。
 */
import { z } from "zod";

/** 给数据库和渲染器的字符串都不允许出现空字符。 */
export const textSchema = z.string().refine((value) => !value.includes("\0"), "文字中不能有空字符");

/** 文档内的标识符支持中文，点号留给字段访问。 */
export const keySchema = z
  .string()
  .regex(/^[\p{L}\p{N}_-]{1,96}$/u, "标识符只能用字母、数字、下划线和短横线")
  .refine((key) => !(key in Object.prototype) && key !== "prototype", "不能使用保留名称");

/** 记录的保存值，空值与不存在的字段不同。 */
export const scalarSchema = z.union([textSchema.max(64_000), z.number(), z.boolean(), z.null()]);

/** 组件数据、字段值和请求参数允许的类型。 */
export type Scalar = z.infer<typeof scalarSchema>;

/** 可提交的字段表。 */
export const valuesSchema = z.record(keySchema, scalarSchema);

/** 记录的字段或一次提交的数据。 */
export type Values = z.infer<typeof valuesSchema>;

/** 版本从 1 开始，0 只用作新增对象的前置条件。 */
export const versionSchema = z.int().positive();

/** 行记录。行 id 存在上层的键上。 */
export const rowSchema = z.strictObject({ version: versionSchema, values: valuesSchema });

/** 列的类型，金额宜使用整数最小货币单位。 */
export const columnsSchema = z.record(
  keySchema.refine((field) => field !== "_id", "_id 是保留的行标识"),
  z.enum(["text", "number", "boolean", "date"]),
);

/** 列名和类型。 */
export type Columns = z.infer<typeof columnsSchema>;

/** 单条记录，写入只比较这一条的版本。 */
export type DocRow = z.infer<typeof rowSchema>;

/** 写作输入。共享数据集通过 source 引用，按名称绑定到节点，避免把宿主的 id 写进正文。 */
export const inputDatasetSchema = z.strictObject({
  columns: columnsSchema.optional(),
  source: keySchema.optional(),
  rows: z.record(keySchema, valuesSchema).default({}),
});

/** 快照里的数据集。window 是服务端分页数据最后一次变动的位置，此时快照不含明细。 */
export const datasetSchema = z.strictObject({
  columns: columnsSchema,
  source: keySchema.optional(),
  rows: z.record(keySchema, rowSchema),
  total: z.int().nonnegative().optional(),
  window: versionSchema.optional(),
});

/** 读取窗口里的数据集。 */
export type Dataset = z.infer<typeof datasetSchema>;

/** 表格和聚合共用查询条件。 */
export const querySchema = z.strictObject({
  dataset: keySchema,
  columns: z.array(keySchema).max(100).optional(),
  where: valuesSchema.optional(),
  search: textSchema.max(150).optional(),
  sort: keySchema.optional(),
  descending: z.boolean().optional(),
  offset: z.int().nonnegative().optional(),
  limit: z.int().min(1).max(500).optional(),
  group: keySchema.optional(),
  aggregate: z.enum(["sum", "avg", "count", "min", "max"]).optional(),
  field: keySchema.optional(),
  join: z
    .strictObject({ dataset: keySchema, on: keySchema, field: keySchema, as: keySchema })
    .optional(),
});

/** 关联用本表的 on 列匹配另一表的行 id。 */
export type DataQuery = z.infer<typeof querySchema>;

/** 在线阅读器只按表头读取一页；需要关联和聚合时由 Bot 显式调用数据集查询。 */
export const tableQuerySchema = querySchema.omit({
  join: true,
  group: true,
  aggregate: true,
  field: true,
});

/** 宿主用相同条件查询整张表并返回一页。 */
export type TableQuery = z.infer<typeof tableQuerySchema>;

/** 读取位置用于确认查询和当前文档属于同一个版本。 */
export type TablePage = {
  seq: number;
  total: number;
  rows: { id: string; version: number; values: Values }[];
};
