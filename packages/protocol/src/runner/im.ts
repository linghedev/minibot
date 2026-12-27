/** 主动发送只接受 server 返回的目标编号和本次任务的成果。 */
import { z } from "zod";

/** 一次调用只能指定一个已确认的会话，不接受平台地址。 */
export const imArgsSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("send"),
    target: z.uuid(),
    text: z
      .string()
      .trim()
      .min(1)
      .max(1900)
      .refine((t) => !t.includes("\0")),
    fileId: z.uuid().optional(),
  }),
]);
