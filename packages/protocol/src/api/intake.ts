/** 发布后题目和顺序固定。答案按题序保存，每题一组字符串，只有多选可以有多项。 */
import { z } from "zod";

const question = z
  .object({
    label: z.string().trim().min(1, "请填写问题").max(200, "问题最多 200 字"),
    kind: z.enum(["text", "long", "single", "multiple", "date"]),
    options: z
      .array(z.string().trim().min(1, "请填写选项").max(100, "选项最多 100 字"))
      .max(30, "每题最多 30 个选项"),
  })
  .refine(
    (q) =>
      q.kind === "single" || q.kind === "multiple"
        ? q.options.length >= 2 && new Set(q.options).size === q.options.length
        : q.options.length === 0,
    "选择题至少需要两个不同的选项，选项不能重复",
  );

/** 不允许空表单，题目均为必填。 */
export const intakeSchema = z.object({
  title: z.string().trim().min(1, "请填写表单标题").max(100, "标题最多 100 字"),
  questions: z.array(question).min(1, "请添加问题").max(30, "最多添加 30 个问题"),
});
/** 创建和填写时共用的题目定义。 */
export type Intake = z.infer<typeof intakeSchema>;
/** 公开链接只返回题目和收集状态。 */
export type IntakeForm = Intake & { id: string; closed: boolean };
/** 先检查请求体，再根据发布时的题目检查每项答案。 */
export const submissionSchema = z.object({
  answers: z.array(z.array(z.string().trim().max(4000, "回答最多 4000 字")).max(30)).max(30),
});
/** 仅团队成员能查看原始回答。 */
export type IntakeResults = IntakeForm & {
  entries: (z.infer<typeof submissionSchema> & { id: string; createdAt: number })[];
};
/** 网页和服务端都用这份规则校验，防止重复选项影响计数。 */
export function answersSchema(form: Intake) {
  return submissionSchema.superRefine(({ answers }, ctx) => {
    if (answers.length !== form.questions.length)
      return ctx.addIssue({ code: "custom", message: "回答数量与问题不符" });
    form.questions.forEach(({ kind, options, label }, i) => {
      const values = answers[i]!;
      const value = values[0];
      if (
        !value ||
        values.length !== new Set(values).size ||
        (kind !== "multiple" && values.length !== 1) ||
        (options.length > 0 && values.some((v) => !options.includes(v))) ||
        (kind === "date" && !z.iso.date().safeParse(value).success) ||
        (kind === "text" && (value.length > 300 || /[\r\n]/.test(value)))
      )
        ctx.addIssue({
          code: "custom",
          message:
            kind === "text"
              ? "请填写「" + label + "」（单行，最多 300 字）"
              : "请正确填写「" + label + "」",
        });
    });
  });
}
/** 管理接口需要登录，填写链接不要求登录。 */
export type IntakeApi = {
  "GET /api/intake": {
    response: (Pick<IntakeForm, "id" | "title" | "closed"> & { count: number })[];
  };
  "POST /api/intake": { body: Intake; response: IntakeForm };
  "GET /api/intake/:id": { response: IntakeResults };
  "POST /api/intake/:id/close": { response: { ok: true } };
  "GET /api/fill/:id": { response: IntakeForm };
  "POST /api/fill/:id": { body: z.infer<typeof submissionSchema>; response: { ok: true } };
};
