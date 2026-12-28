/**
 * 聊天软件接入的网页契约。凭证只在提交时出现，网页只能用内部编号选取已确认的目标。
 */
import { z } from "zod";
import { imTextSchema } from "#common/im.ts";
import { channelKeys, channelGuide, platformName } from "./im-platforms.ts";

const secret = z
  .string()
  .trim()
  .min(1, "请填写凭证")
  .max(1024)
  .regex(/^[^\s\p{Cc}]+$/u, "凭证不能包含空格或控制字符");
/** 只接受本平台列出的整组凭证，地址、脚本和进程选项由服务器配置。 */
export const imCredentialsSchema = z.discriminatedUnion("platform", [
  z
    .strictObject({
      platform: z.enum(channelKeys),
      fields: z.record(z.string(), secret).optional(),
    })
    .superRefine(({ platform, fields }, ctx) => {
      if (!fields) return;
      const expected = channelGuide(platform).fields;
      if (!expected || Object.keys(fields).some((k) => !Object.hasOwn(expected, k))) {
        ctx.addIssue({ code: "custom", message: "平台凭证字段无效" });
        return;
      }
      for (const [key, title] of Object.entries(expected))
        if (!fields[key]) ctx.addIssue({ code: "custom", message: "请填写 " + title });
    }),
  z.strictObject({
    platform: z.literal("feishu"),
    lark: z.boolean().optional(),
    appId: secret.regex(/^cli_[a-zA-Z0-9_-]+$/, "App ID 应以 cli_ 开头"),
    secret,
  }),
  z.strictObject({
    platform: z.literal("telegram"),
    secret: secret.regex(/^\d+:[\w-]+$/, "请填写 BotFather 提供的完整令牌"),
  }),
]);
/** 只提交到登录后的接口。 */
export type ImCredentials = z.infer<typeof imCredentialsSchema>;
/** 增加平台时同步登记适配器和接入步骤。 */
export type ImPlatform = ImCredentials["platform"];
/** 供网页和模型共用的来源快照。 */
export type ImSource = {
  placeId: string;
  platform: ImPlatform;
  group: boolean;
  name: string;
  topic?: string;
};
/** 群名和话题仅用于显示，不参与寻址。 */
export function imLabel(source: ImSource): string {
  const name = source.platform === "feishu" ? "飞书" : platformName(source.platform);
  return (
    name +
    (/[a-z0-9]$/i.test(name) ? " " : "") +
    (source.group
      ? "群「" + source.name + "」" + (source.topic ? " · " + source.topic : "")
      : "私聊")
  );
}
/** 应用状态按当前登录成员返回绑定信息，断线与解除绑定分开。 */
export type ImApp = {
  id: string;
  botId: string;
  platform: ImPlatform;
  name: string;
  url?: string;
  state: "connecting" | "ready" | "error" | "off";
  error?: string;
  bound: boolean;
  lastReceived?: number;
  places: (ImSource & { approved: boolean })[];
};
/** 一次性私聊验证码，过期后不可兑换。 */
export type ImCode = { code: string; expiresAt: number };
/** 仅这些平台提供扫码授权。 */
export const scanPlatformSchema = z.enum(["feishu", "weixin", "wecom", "dingtalk"]);
/** 扫码前先检查用户选中的平台。 */
export type ScanPlatform = z.infer<typeof scanPlatformSchema>;
/** 输入验证码仅在当前扫码会话等待确认时有效。 */
export const imPinSchema = z.strictObject({
  pin: z.string().regex(/^\d{4,10}$/, "请填写手机显示的数字验证码"),
});
/** 扫码只向发起人返回授权链接，轮询凭据留在服务端。 */
export type ImScan = { id: string; url: string; expiresAt: number; interval: number };
/** 保存每个分片的实际外发内容，旧任务的记录在重试后仍可查询。 */
export type ImReceipt = {
  id: string;
  /** 由成员确认的外发只在原草稿上展示回执，不能从通用补发入口再次投递。 */
  draftId?: string;
  place: ImSource;
  messageId?: string;
  runId?: string;
  text: string;
  state: "queued" | "sending" | "sent" | "retry" | "failed" | "unknown" | "cancelled";
  reason?: string;
  time: number;
  file?: string;
  kind: "reply" | "status" | "explicit" | "progress";
};
/** 群内收件和发件分别列出，不从合并后的网页回复倒推群里的消息。 */
export type ImHistory = {
  id: string;
  time: number;
  messageId?: string;
  sender: string;
  text: string;
  source: ImSource;
  receipt?: ImReceipt;
};
/** 只能在已确认的群里启动任务。 */
export const imApprovalSchema = z.strictObject({ approved: z.boolean() });
/** 直接回复引用的原消息，确认后保留这次操作的唯一编号。 */
export const imReplySchema = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1, "请填写回复内容")
    .max(3000, "回复最多 3000 个字")
    .refine((s) => !s.includes("\0"), "消息含无效字符"),
  requestId: z.uuid(),
});
const revision = z.int().positive();
/** 修改和决定都要带上打开时的版本。确认只核对所见目标，不能携带新正文或改动收件方。 */
export const imDraftDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("edit"), revision, text: imTextSchema }),
  z.strictObject({ action: z.literal("cancel"), revision }),
  z.strictObject({ action: z.literal("confirm"), revision, expectedTarget: z.uuid() }),
]);
/** 只接受登录成员从草稿卡提交的操作。 */
export type ImDraftDecision = z.infer<typeof imDraftDecisionSchema>;
/** 账号和目标名称固定在起草时。确认后以原投递回执表示发送进度，平台未确认时仍保留正文。 */
export type ImDraft = {
  id: string;
  target: string;
  platform: ImPlatform;
  account: string;
  name: string;
  text: string;
  revision: number;
  state: "pending" | "cancelled" | "expired" | "confirmed";
  /** 群聊旁观者先加入才能操作。 */
  participant: boolean;
  decidedBy?: string;
  decidedAt?: number;
  receipt?: ImReceipt;
};
/** 每个接口都要求登录。 */
export type ImApi = {
  "GET /api/im": { response: ImApp[] };
  "POST /api/im/bots/:id": { body: ImCredentials; response: ImApp };
  "POST /api/im/bots/:id/scan": { body: { platform: ScanPlatform }; response: ImScan };
  "POST /api/im/scan/:id": { response: { app?: ImApp; needsPin?: boolean } };
  "POST /api/im/scan/:id/verify": { body: z.infer<typeof imPinSchema>; response: { ok: true } };
  "DELETE /api/im/scan/:id": { response: { ok: true } };
  "DELETE /api/im/apps/:id": { response: { ok: true } };
  "POST /api/im/apps/:id/code": { response: ImCode };
  "DELETE /api/im/apps/:id/binding": { response: { ok: true } };
  "PUT /api/im/places/:id": { body: z.infer<typeof imApprovalSchema>; response: { ok: true } };
  "GET /api/im/bots/:id/receipts": { response: ImReceipt[] };
  "GET /api/im/drafts/:id": { response: ImDraft };
  "POST /api/im/drafts/:id": { body: ImDraftDecision; response: ImDraft };
  "GET /api/im/places/:id/history": { response: ImHistory[] };
  "POST /api/im/messages/:id/reply": {
    body: z.infer<typeof imReplySchema>;
    response: { ok: true };
  };
  "POST /api/im/deliveries/:id/retry": { response: { ok: true } };
};
