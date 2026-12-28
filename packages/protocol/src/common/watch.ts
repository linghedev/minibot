/**
 * 对话读取和例行检查共用业务资源编号。只允许固定的资源和条件，地址、凭证和通知目标都由服务端决定。
 */
import { z } from "zod";

const isIdentifier = (value: string) => !/\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{12,}/iu.test(value);
const github = {
  owner: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/)
    .refine(isIdentifier),
  repo: z
    .string()
    .regex(/^(?!\.{1,2}$)[\w.-]{1,100}$/)
    .refine(isIdentifier),
  number: z.int().positive(),
};
const resourceId = z
  .string()
  .regex(/^[\w-]{1,128}$/)
  .refine(isIdentifier);

/** 飞书多维表格的 baseId 取自 /base/ 后的编号。指定记录时直接读该记录，日历省略编号时列出可见日历。 */
export const businessSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("github_pr"), ...github }),
  z.strictObject({ kind: z.literal("github_checks"), ...github }),
  z.strictObject({ kind: z.literal("github_issue"), ...github }),
  z
    .strictObject({
      kind: z.literal("feishu_table"),
      baseId: resourceId,
      tableId: resourceId,
      viewId: resourceId.optional(),
      recordId: resourceId.optional(),
    })
    .refine((s) => !s.recordId || !s.viewId, "只能选择一个视图或一条记录"),
  z.strictObject({ kind: z.literal("feishu_doc"), documentId: resourceId }),
  z
    .strictObject({
      kind: z.literal("feishu_calendar"),
      calendarId: z
        .string()
        .regex(/^(?!\.{1,2}$)[\w.@-]{1,256}$/)
        .refine(isIdentifier)
        .optional(),
      from: z.iso.datetime({ offset: true }).optional(),
      until: z.iso.datetime({ offset: true }).optional(),
    })
    .refine((s) => {
      if (!s.from && !s.until) return true;
      if (!s.calendarId || !s.from || !s.until) return false;
      const duration = Date.parse(s.until) - Date.parse(s.from);
      return duration > 0 && duration <= 31 * 86_400_000;
    }, "指定日历后可以传入起止时间，范围不能超过 31 天"),
]);

/** 业务来源的编号，不接受任意 URL。 */
export type BusinessSource = z.infer<typeof businessSourceSchema>;

/** 由任务所属 Bot 读取一个来源。 */
export const sourceReadArgsSchema = z.strictObject({ source: businessSourceSchema });

const label = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine(
    (s) =>
      isIdentifier(s) &&
      !/\p{Cc}|\/\/|[?&][\w.-]{1,64}=|Bearer\s|(?:password|secret|token|authorization|credential|(?:api|private|access)[ _-]?key|密码|凭证|密钥|私钥|令牌)\s*[=:：]/iu.test(
        s,
      ),
    "只填写字段名或要匹配的文字，请去掉链接和凭证",
  );

/**
 * 条件只作用于源数据中的字段名或全文，不执行表达式。count 表示条目总数，drop 按首次成功读到的正数计算降幅，
 * percent 为 10 即下降一成。added 按条目编号判断新增。
 */
export const watchRuleSchema = z
  .strictObject({
    source: businessSourceSchema,
    condition: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("changed"), field: label.optional() }),
      z.strictObject({ kind: z.literal("added") }),
      z.strictObject({ kind: z.literal("contains"), field: label.optional(), text: label }),
      z.strictObject({ kind: z.literal("equals"), field: label, value: label }),
      z.strictObject({ kind: z.literal("gte"), field: label, value: z.number() }),
      z.strictObject({ kind: z.literal("lte"), field: label, value: z.number() }),
      z.strictObject({
        kind: z.literal("drop"),
        field: label,
        percent: z.number().positive().max(100),
      }),
    ]),
  })
  .refine(({ source, condition }) => {
    if (condition.kind !== "added") return true;
    return (
      source.kind === "github_checks" ||
      source.kind === "feishu_calendar" ||
      (source.kind === "feishu_table" && !source.recordId)
    );
  }, "监控新增需要多维表格、日历或检查列表");

/** 首次成功检查仅建立基准，后续检查按条件决定是否通知。 */
export type WatchRule = z.infer<typeof watchRuleSchema>;

/** 两个工具共用精简的来源说明，避免每次请求重复发送各分支的正则和日期校验。必填组合由 businessSourceSchema 判断。 */
export const businessSourceParameter = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: {
    kind: { type: "string", enum: businessSourceSchema.options.map((s) => s.shape.kind.value) },
    owner: { type: "string" },
    repo: { type: "string" },
    number: { type: "integer", minimum: 1 },
    baseId: { type: "string" },
    tableId: { type: "string" },
    viewId: { type: "string" },
    recordId: { type: "string" },
    documentId: { type: "string" },
    calendarId: { type: "string" },
    from: { type: "string" },
    until: { type: "string" },
  },
};
