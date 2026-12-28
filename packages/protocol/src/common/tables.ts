/** 数据表按列名交换值，空字符串表示清空。网页和 Bot 共用行写入格式。 */
import { z } from "zod";
const name = z
  .string()
  .trim()
  .min(1, "请填写名称")
  .max(80, "名称最多 80 个字符")
  .refine(
    (s) => !Object.hasOwn(Object.prototype, s) && s !== "prototype" && !/[\r\n\0]/.test(s),
    "请换一个名称",
  );
const column = z
  .object({
    name,
    type: z.enum(["text", "number", "select", "date", "member", "link"]),
    options: z.array(name).default([]),
  })
  .refine(
    (c) =>
      c.type !== "select" || (c.options.length > 0 && new Set(c.options).size === c.options.length),
    "请填写单选项，选项不能重复",
  );
/** 表内的列名唯一，追加列时也沿用同一规则。 */
export const tableDefinitionSchema = z.object({
  name,
  columns: z
    .array(column)
    .min(1, "至少需要一列")
    .max(50, "最多 50 列")
    .refine((cs) => new Set(cs.map((c) => c.name)).size === cs.length, "列名不能重复"),
});
/** 已有记录的列名保持不变。 */
export type TableDefinition = z.infer<typeof tableDefinitionSchema>;
const cells = z
  .record(
    name,
    z
      .string()
      .max(10000, "单元格最多 10000 字")
      .refine((s) => !s.includes("\0"), "内容含有空字符"),
  )
  .refine((v) => Object.keys(v).length > 0, "请填写记录");
const add = z.object({
  action: z.literal("add"),
  table: name,
  rows: z.array(cells).min(1, "没有记录").max(1000, "每次最多导入 1000 行"),
});
const update = z.object({
  action: z.literal("update"),
  table: name,
  id: z.int().positive().max(2147483647),
  cells,
});
/** 网页可以建表、追加列、批量新增或按固定行号局部更新。 */
export const tableChangeSchema = z.discriminatedUnion("action", [
  tableDefinitionSchema.extend({ action: z.literal("create") }),
  z.object({ action: z.literal("column"), table: name, column }),
  add,
  update,
]);
/** 一次写入整体提交或回滚。 */
export type TableChange = z.infer<typeof tableChangeSchema>;
/** Bot 先枚举表，再按表名查找记录。 */
export const tableArgsSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({ action: z.literal("read"), table: name, query: z.string().optional() }),
  add,
  update,
]);
/** 行号在排序、分组后保持不变。 */
export type TableRecord = {
  id: number;
  cells: Record<string, string>;
  updatedBy: string;
  updatedAt: number;
};
/** 小团队页面一次取回记录，在浏览器中切换视图。 */
export type SharedTable = TableDefinition & { rows: TableRecord[] };
