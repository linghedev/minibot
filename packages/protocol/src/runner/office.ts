/** Office 工具按文件格式选择固定操作。这里校验模型参数，文件内容由 Runner 在隔离进程里另行检查。 */
import { z } from "zod";

/** 可以读取、创建或编辑的 Office 文件格式。 */
export const officeFormats = ["docx", "xlsx", "pptx"] as const;

/** 各源格式可以转换成 PDF 或对应的 OpenDocument 格式。 */
export const officeConversions = {
  docx: ["pdf", "odt"],
  xlsx: ["pdf", "ods"],
  pptx: ["pdf", "odp"],
} as const;

/** 单次渲染最多返回的 PNG 数量。 */
export const officeMaxImages = 3;

/** 一次创建或编辑按顺序应用的修改数量上限。 */
export const officeMaxChanges = 100;

const format = z.enum(officeFormats);

/** 可编辑的 Office 格式，由工作区文件的扩展名或创建参数指定。 */
export type OfficeFormat = z.infer<typeof format>;

/** 从路径的最后一段提取小写扩展名；没有扩展名时返回空串。 */
export function officeExtension(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

const filePath = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (path) =>
      !/[\p{Cc}\p{Cs}\\]/u.test(path) && !path.startsWith("~") && !path.split("/").includes(".."),
    "请提供工作区内的文件路径",
  );
const fileName = z
  .string()
  .min(1)
  .refine(
    (name) =>
      name.length <= 160 &&
      new TextEncoder().encode(name).length <= 190 &&
      name === name.trim() &&
      !/^\.+$/.test(name) &&
      !name.endsWith(".") &&
      !/[/\\\p{Cc}\p{Cf}\p{Cs}]/u.test(name),
    "成果名称须为单个文件名",
  );
const text = z
  .string()
  .max(4000)
  .refine(
    (value) => !/[\p{Cc}\p{Cs}\ufffe\uffff]/u.test(value.replace(/[\t\n\r]/g, "")),
    "文本中有 Office 文件不支持的字符",
  );
const sheet = z
  .string()
  .min(1)
  .max(31)
  .refine(
    (name) => name.trim().length > 0 && !/[:*?[\]/\\\p{Cc}\p{Cs}\ufffe\uffff]/u.test(name),
    "工作表名称无效",
  );

function coordinate(raw: string) {
  const match = /^([a-z]{1,3})([1-9]\d{0,6})$/i.exec(raw);
  if (!match?.[1]) return undefined;
  let column = 0;
  for (const letter of match[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
  const row = Number(match[2]);
  return column <= 16384 && row <= 1048576 ? { column, row } : undefined;
}

const cell = z
  .string()
  .max(10)
  .refine((value) => !!coordinate(value), "请输入 A1 格式的单元格");
const range = z
  .string()
  .max(21)
  .refine((value) => {
    const [first, last = first, extra] = value.split(":");
    if (!first || !last || extra !== undefined) return false;
    const start = coordinate(first);
    const end = coordinate(last);
    if (!start || !end || end.row < start.row || end.column < start.column) return false;
    return (end.row - start.row + 1) * (end.column - start.column + 1) <= 300;
  }, "请输入最多 300 个单元格的 A1 范围");

/** 单项修改的字段因类型而异。Excel 公式通过 formula 指定，value 中的字符串按原样保存。 */
export const officeChangeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("appendParagraph"), text }),
  z.strictObject({ kind: z.literal("replaceText"), find: text.refine(Boolean), text }),
  z.strictObject({ kind: z.literal("addSheet"), sheet }),
  z
    .strictObject({
      kind: z.literal("setCell"),
      sheet,
      cell,
      value: z.union([text, z.number(), z.boolean(), z.null()]).optional(),
      formula: text
        .refine((value) => value.startsWith("=") && !!value.slice(1).trim() && value.length <= 2048)
        .optional(),
    })
    .refine(
      (change) => (change.value === undefined) !== (change.formula === undefined),
      "请指定 value 或 formula，二选一",
    ),
  z.strictObject({ kind: z.literal("addSlide"), title: text, text: text.optional() }),
  z
    .strictObject({
      kind: z.literal("setSlide"),
      slide: z.int().min(1).max(10000),
      title: text.optional(),
      text: text.optional(),
    })
    .refine(
      (change) => change.title !== undefined || change.text !== undefined,
      "请指定要修改的 title 或 text",
    ),
]);

const changes = z.array(officeChangeSchema).max(officeMaxChanges);
const changeFormats = {
  appendParagraph: "docx",
  replaceText: "docx",
  addSheet: "xlsx",
  setCell: "xlsx",
  addSlide: "pptx",
  setSlide: "pptx",
} as const;

/** 一次 Office 工具调用。页、段落和幻灯片编号均从 1 开始。 */
export const officeArgsSchema = z
  .discriminatedUnion("op", [
    z.strictObject({ op: z.literal("capabilities") }),
    z.strictObject({
      op: z.literal("read"),
      path: filePath,
      offset: z.int().min(1).max(100000).optional(),
      limit: z.int().min(1).max(50).optional(),
      sheet: sheet.optional(),
      range: range.optional(),
      cached: z.boolean().optional(),
    }),
    z.strictObject({
      op: z.literal("create"),
      format,
      name: fileName.optional(),
      changes: changes.optional(),
    }),
    z.strictObject({
      op: z.literal("edit"),
      path: filePath,
      name: fileName.optional(),
      changes: changes.min(1),
    }),
    z.strictObject({
      op: z.literal("convert"),
      path: filePath,
      name: fileName.optional(),
      format: z.enum(["pdf", "odt", "ods", "odp"]),
    }),
    z.strictObject({
      op: z.literal("render"),
      path: filePath,
      pages: z
        .array(z.int().min(1).max(10000))
        .min(1)
        .max(officeMaxImages)
        .refine((pages) => new Set(pages).size === pages.length, "页码不能重复")
        .optional(),
      sheet: sheet.optional(),
      range: range.optional(),
    }),
    z.strictObject({ op: z.literal("recalculate"), path: filePath, name: fileName.optional() }),
  ])
  .superRefine((args, ctx) => {
    if (args.op === "capabilities") return;
    const candidate = args.op === "create" ? args.format : officeExtension(args.path);
    const source = format.safeParse(candidate);
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (!source.success) {
      fail("请输入 DOCX、XLSX 或 PPTX 文件");
      return;
    }
    if (
      (args.op === "create" || args.op === "edit") &&
      args.changes?.some((change) => changeFormats[change.kind] !== source.data)
    )
      fail("修改操作与文件格式不一致");
    if (
      args.op === "convert" &&
      !officeConversions[source.data].some((target) => target === args.format)
    )
      fail("请转换为 PDF 或与原文件对应的 OpenDocument 格式");
    if (args.op === "recalculate" && source.data !== "xlsx") fail("重算需要 XLSX 文件");
    if (args.op === "read") {
      if (source.data === "xlsx" && (args.offset !== undefined || args.limit !== undefined))
        fail("读取 XLSX 时请用 sheet、range 或 cached");
      if (
        source.data !== "xlsx" &&
        (args.sheet !== undefined || args.range !== undefined || args.cached !== undefined)
      )
        fail("读取 DOCX 或 PPTX 时请用 offset 和 limit");
    }
    if (args.op === "render") {
      if (source.data === "xlsx" && (!args.sheet || !args.range || args.pages !== undefined))
        fail("渲染 XLSX 时请同时指定 sheet 和 range");
      if (source.data !== "xlsx" && (args.sheet !== undefined || args.range !== undefined))
        fail("渲染 DOCX 或 PPTX 时请用 pages 指定页码");
    }
    if ("name" in args && args.name) {
      const target = args.op === "convert" ? args.format : source.data;
      const suffix = officeExtension(args.name);
      if (suffix && suffix !== target) fail(`成果名称的扩展名须为 .${target}`);
    }
  });

/** 已通过 Office 工具参数校验的一次调用。 */
export type OfficeArgs = z.infer<typeof officeArgsSchema>;

/** 模型工具使用同一组字段。实际调用再按操作和文件格式校验必填项。 */
export const officeToolParameters = z.toJSONSchema(
  z.strictObject({
    op: z.enum(officeArgsSchema.options.map((option) => option.shape.op.value)),
    path: filePath.describe("工作区文件路径，可使用任务提供的只读附件路径").optional(),
    format: z
      .enum([...officeFormats, "pdf", "odt", "ods", "odp"])
      .describe("create 或 convert 的目标格式")
      .optional(),
    name: fileName.describe("可选成果文件名，所在目录由工具分配").optional(),
    changes: changes.describe("按顺序对新文件或编辑副本应用的修改").optional(),
    offset: z
      .int()
      .min(1)
      .max(100000)
      .describe("读取 DOCX 段落或 PPTX 幻灯片的起始编号，从 1 开始")
      .optional(),
    limit: z.int().min(1).max(50).describe("最多读取的段落或幻灯片，默认 20").optional(),
    sheet: sheet.describe("XLSX 工作表的准确名称").optional(),
    range: range.describe("XLSX 的 A1 范围，最多 300 个单元格").optional(),
    cached: z.boolean().describe("读取 XLSX 已保存的公式结果").optional(),
    pages: z
      .array(z.int().min(1).max(10000))
      .min(1)
      .max(officeMaxImages)
      .describe("要渲染的页码或幻灯片编号，默认第 1 页")
      .optional(),
  }),
  { target: "draft-7", io: "input" },
);
