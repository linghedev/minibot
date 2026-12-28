/** 群聊投票的请求校验和结果。选项发布后固定，用从零开始的序号投票。 */
import { z } from "zod";
import { textField } from "./fields.ts";

const line = (label: string, max: number) =>
  textField(label, { max }).refine((s) => !/[\r\n\0]/.test(s), "请用一行文字填写");

/** 截止时间由客户端按本地时间换算为毫秒，留空传 null。 */
export const createPollSchema = z.object({
  question: line("问题", 160),
  options: z
    .array(line("选项", 80))
    .min(2, "至少填写两个选项")
    .max(20, "最多填写 20 个选项")
    .refine((a) => new Set(a).size === a.length, "选项不能重复"),
  multiple: z.boolean(),
  anonymous: z.boolean(),
  deadline: z
    .int()
    .max(8640000000000000)
    .refine((t) => t > Date.now(), "截止时间应晚于现在")
    .nullable(),
});
/** 发起后问题和选项不可修改。 */
export type CreatePoll = z.infer<typeof createPollSchema>;
/** 改票提交完整选择，结束和写回只接受投票编号。 */
export const pollActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("vote"),
    id: z.uuid(),
    choices: z
      .array(z.int().nonnegative())
      .min(1, "请至少选择一项")
      .max(20)
      .refine((a) => new Set(a).size === a.length, "不能重复选择"),
  }),
  z.object({ kind: z.literal("close"), id: z.uuid() }),
  z.object({ kind: z.literal("publish"), id: z.uuid() }),
]);
/** 所有操作都限定在当前群聊。 */
export type PollAction = z.infer<typeof pollActionSchema>;
/** 匿名时不发名单。多选时每项的比例以参与人数为分母。 */
export type Poll = Omit<CreatePoll, "options"> & {
  id: string;
  creator: string;
  mine: boolean;
  closed: boolean;
  published: boolean;
  participants: number;
  choices: number[];
  options: { label: string; count: number; percent: number; voters?: string[] }[];
};
