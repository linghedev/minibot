/** 团队外发确认。版本号对应操作记录条数，成员只能处理自己看过的版本。 */
import { z } from "zod";
import { textField } from "./fields.ts";
import type { ImReceipt } from "./im.ts";

/** 开启的类别在外发前等待成员确认。 */
export const draftPolicySchema = z.strictObject({
  reply: z.boolean(),
  notice: z.boolean(),
  document: z.boolean(),
});
/** 每个 Bot 独立保存。 */
export type DraftPolicy = z.infer<typeof draftPolicySchema>;
/** 编辑与通过都提交完整正文，避免发出尚未保存的旧稿。 */
export const draftActionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.enum(["edit", "approve"]),
    version: z.int().positive(),
    text: textField("正文", { max: 200000 }).refine((s) => !s.includes("\0"), "正文含无效字符"),
  }),
  z.strictObject({
    action: z.literal("return"),
    version: z.int().positive(),
    note: textField("修改意见", { max: 500 }),
  }),
  z.strictObject({ action: z.literal("discard"), version: z.int().positive() }),
]);
/** 退回时要求先保存正文。 */
export type DraftAction = z.infer<typeof draftActionSchema>;
/** 记录当时的署名和内容，改名后仍保留。 */
export type DraftEvent = {
  actor: string;
  actorId: string;
  at: number;
  action: string;
  text?: string;
};
/** 网页只拿展示字段，不接触外部地址和平台账号。 */
export type OutboundDraft = {
  id: string;
  botId: string;
  botName: string;
  chatId: string;
  chatName: string | null;
  target: string;
  kind: keyof DraftPolicy;
  text: string;
  state: "pending" | "rewriting" | "approved" | "discarded";
  history: DraftEvent[];
  docId?: string;
  files: string[];
  receipts: { state: ImReceipt["state"]; reason: string | null }[];
};
/** 草稿箱和逐个 Bot 的确认偏好。 */
export type DraftInbox = {
  items: OutboundDraft[];
  bots: { id: string; name: string; policy: DraftPolicy }[];
};
/** 仅登录成员可操作。 */
export type DraftApi = {
  "GET /api/drafts": { response: DraftInbox };
  "PUT /api/drafts/policy/:id": { body: DraftPolicy; response: { ok: true } };
  "POST /api/drafts/:id": { body: DraftAction; response: { ok: true } };
};
