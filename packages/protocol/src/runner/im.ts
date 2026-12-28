/** 主动发送只接受 server 返回的目标编号和本次任务的成果。 */
import { z } from "zod";
import { imTextSchema } from "#common/im.ts";

/** 一次调用只能指定一个已确认的会话，不接受平台地址。 */
export const imArgsSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("send"),
    target: z.uuid(),
    text: imTextSchema,
    fileId: z.uuid().optional(),
  }),
  z.strictObject({
    action: z.literal("draft"),
    target: z.uuid(),
    text: imTextSchema,
    toolCallId: z
      .string()
      .min(1)
      .max(256)
      .refine((s) => !!s.trim() && !s.includes("\0")),
  }),
]);
