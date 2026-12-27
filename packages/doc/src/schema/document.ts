/**
 * 可移植的文档格式。节点和数据分开，结构引用、动作和组件版本由编译器检查。
 * schema 不依赖 React、模型工具或任何宿主的存储实现。
 */
import { z } from "zod";
import {
  datasetSchema,
  inputDatasetSchema,
  keySchema,
  textSchema,
  valuesSchema,
  versionSchema,
} from "./values.ts";

/** .mdoc 归档的完整字节上限。超过上限时宿主无需下载或解包预览。 */
export const DOC_ARCHIVE_MAX_BYTES = 16 * 1024 * 1024;

/** 写作时可以使用的基础组件。 */
export const primitives = [
  "Section",
  "Grid",
  "Tabs",
  "Value",
  "Table",
  "Repeat",
  "Chart",
  "FlowGraph",
  "Field",
  "Form",
  "Action",
] as const;

/** 每个节点只存自己的属性、插槽和版本。Markdown 作为可寻址的静态节点。 */
export const nodeSchema = z.strictObject({
  type: keySchema,
  version: versionSchema,
  props: z.record(
    z
      .string()
      .regex(/^[a-zA-Z][\w:-]{0,80}$/)
      .refine((key) => !(key in Object.prototype)),
    textSchema.max(100_000),
  ),
  slots: z.record(keySchema, z.array(keySchema).max(2000)),
});

/** 插槽里的 id 属于同一份文档，移动时保持不变。 */
export type DocNode = z.infer<typeof nodeSchema>;

/** 表单字段的提交约束也在宿主执行，防止绕开阅读器直接提交。 */
export const inputFieldSchema = z.strictObject({
  type: z.enum(["text", "number", "boolean", "date", "select", "textarea"]),
  label: textSchema.max(128).optional(),
  required: z.boolean().optional(),
  options: z.array(textSchema.max(256)).max(256).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});

/** 写作 Bot 定义业务意图和反馈。目标由宿主解析，身份和请求 id 均不从模板读取。 */
export const actionSchema = z.strictObject({
  label: textSchema.min(1).max(128),
  target: keySchema.default("maintainer"),
  disabled: z.boolean().optional(),
  once: z.enum(["actor", "document"]).optional(),
  intent: textSchema.min(1).max(4000),
  inputs: z.record(keySchema, inputFieldSchema).default({}),
  when: textSchema.min(1).max(1000).optional(),
  confirm: textSchema.max(500).optional(),
  feedback: z
    .partialRecord(z.enum(["waiting", "running", "succeeded", "failed"]), textSchema.max(300))
    .optional(),
});

/** 用于投递到宿主的动作定义。 */
export type DocAction = z.infer<typeof actionSchema>;

/** 条件由假变真时执行一次。再次变假才能重新触发。 */
export const ruleSchema = z.strictObject({
  when: textSchema.min(1).max(1000),
  action: keySchema,
  enabled: z.boolean().default(true),
  cooldown: z.int().min(0).max(31_536_000).default(60),
});

/** 内联锁定的组件版本。组合使用受限标签，代码只能交给宿主启用的隔离运行时。 */
export const componentSchema = z
  .strictObject({
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    sdk: z.literal(1).default(1),
    description: textSchema.max(512),
    inputs: z.array(keySchema).max(40).default([]),
    columns: z.array(keySchema).max(80).default([]),
    slots: z.array(keySchema).max(16).default([]),
    events: z.array(keySchema).max(16).default([]),
    source: textSchema.min(1).max(48_000).optional(),
    code: textSchema.min(1).max(32_000).optional(),
    fallback: textSchema.min(1).max(1000),
    example: valuesSchema.optional(),
  })
  .refine((c) => Boolean(c.source) !== Boolean(c.code), "组件要提供 source 或 code，二选一");

/** 一个已锁定版本的组件。 */
export type ComponentSpec = z.infer<typeof componentSchema>;

const header = {
  title: textSchema.trim().min(1).max(160),
  summary: textSchema.max(2000).default(""),
  formulas: z.record(keySchema, textSchema.min(1).max(2000)).default({}),
  actions: z.record(keySchema, actionSchema).default({}),
  rules: z.record(keySchema, ruleSchema).default({}),
  components: z.record(keySchema, componentSchema).default({}),
  initial: valuesSchema.default({}),
};

/** 受限标签和初始数据，也用于结构的重新编译。 */
export const docInputSchema = z.strictObject({
  ...header,
  source: textSchema.min(1).max(300_000),
  datasets: z.record(keySchema, inputDatasetSchema).default({}),
});

/** 允许省略默认值的写作格式。 */
export type DocInput = z.input<typeof docInputSchema>;

/** 清单不含正文与记录，适于单独存储。 */
export const manifestSchema = z.strictObject({
  ...header,
  formatVersion: z.literal(1),
  roots: z.array(keySchema).max(2000),
});

/** 当前格式的清单，组件定义内嵌并锁定。 */
export type Manifest = z.infer<typeof manifestSchema>;

/** 固定提交位置的文档。只读快照仍可展开、筛选和钻取。 */
export const snapshotSchema = manifestSchema.extend({
  docId: keySchema,
  seq: z.int().nonnegative(),
  nodes: z.record(keySchema, nodeSchema),
  datasets: z.record(keySchema, datasetSchema),
});

/** 可在独立应用中加载，宿主操作需要单独接入。 */
export type DocSnapshot = z.infer<typeof snapshotSchema>;
