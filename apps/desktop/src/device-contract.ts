/** 设备表单、本机槽位与私有进程通道共用字段。目录只能由主进程选择。 */
import { browserSitesSchema, computerAppsSchema, deviceCapabilitySchema } from "@minibot/protocol";
import { z } from "zod";
import { normalizeOrigin, parseHttpsUrl } from "./team.ts";

/** 设备用户和路径只用于本机确认。持久记录不保存会话 Cookie、配对码或凭证。 */
const deviceSettingsSchema = z
  .strictObject({
    name: z.string().regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,96}$/u),
    capabilities: z.array(deviceCapabilitySchema).min(1).max(deviceCapabilitySchema.options.length),
    computerApps: computerAppsSchema.optional(),
    browserSites: browserSitesSchema.optional(),
  })
  .refine(
    (settings) =>
      new Set(settings.capabilities).size === settings.capabilities.length &&
      settings.capabilities.includes("computer") === Boolean(settings.computerApps) &&
      settings.capabilities.includes("browser") === Boolean(settings.browserSites),
  );

/** 已选择的授权范围。配对和重连都使用同一份设置。 */
export type DeviceSettings = z.infer<typeof deviceSettingsSchema>;

/** 共享只在首次配对时由成员选择。之后以团队设备页为准，重连时不恢复旧选择。 */
export const devicePairFormSchema = deviceSettingsSchema.safeExtend({
  shared: z.boolean().default(false),
});

/** 槽位与档案 ID 均在桌面主进程生成。未完成配对的记录默认暂停。 */
export const deviceRecordSchema = z.strictObject({
  settings: deviceSettingsSchema,
  root: z
    .string()
    .regex(/^\/[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u)
    .max(2048),
  profileId: z.uuidv4(),
  deviceId: z.uuidv4(),
  slotId: z.uuidv4(),
  origin: z.string().refine((value) => normalizeOrigin(value) === value),
  ownerId: z.uuid(),
  ownerName: z.string().regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,128}$/u),
  policyVersion: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  disabledComponents: z
    .array(z.enum(["browser", "computer", "office"]))
    .max(3)
    .optional(),
  status: z.enum(["pending", "enabled", "paused", "revoking"]),
});

/** 本机所有授权数据与设备标识。Runner 在启用前重新核对身份和策略版本。 */
export type DeviceRecord = z.infer<typeof deviceRecordSchema>;

/** 只接受与桌面内置功能对应的固定消息，进程不会接到任意命令。 */
export const workerRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("connect"),
    device: deviceRecordSchema,
    pairCode: z.base64url().length(43).optional(),
  }),
  z.strictObject({
    kind: z.literal("component"),
    name: z.enum(["computer", "browser", "office"]),
    action: z.enum(["status", "install", "enable", "disable", "permissions"]),
  }),
  z.strictObject({
    kind: z.literal("browser"),
    device: deviceRecordSchema,
    site: z.string().max(2048),
    action: z.enum(["login", "clear"]),
  }),
]);

/** 只通过应用私有端口发送；配对码不会进入进程列表。 */
export type WorkerRequest = z.infer<typeof workerRequestSchema>;

const label = z.string().regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,512}$/u);

/** 摘录及接收方信息只在私有确认窗口显示，不写入本机记录。 */
export const browserReviewSchema = z.strictObject({
  url: z
    .string()
    .max(4096)
    .refine((url) => Boolean(parseHttpsUrl(url))),
  text: z.string().max(24_000),
  botName: label,
  chatName: label,
  memberName: label,
  model: label,
  operationId: z.uuid(),
});

/** 确认显示服务器核对过的动作及其实际输出。 */
export type BrowserReview = z.infer<typeof browserReviewSchema>;

/** 回执仅确认本次进程产生的随机请求 ID，不包含正文。 */
export const workerDecisionSchema = z.strictObject({
  kind: z.literal("decision"),
  requestId: z.uuidv4(),
  approved: z.boolean(),
});

/** 子进程回报离散状态和本机生成的提示，不回传凭证。 */
export const workerReplySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ready") }),
  z.strictObject({ kind: z.literal("review"), requestId: z.uuidv4(), review: browserReviewSchema }),
  z.strictObject({ kind: z.literal("review.cancel"), requestId: z.uuidv4() }),
  z.strictObject({ kind: z.literal("browser.save"), requestId: z.uuidv4() }),
  z.strictObject({
    kind: z.literal("confirm"),
    ownerId: z.uuid(),
    ownerName: deviceRecordSchema.shape.ownerName,
    policyVersion: deviceRecordSchema.shape.policyVersion.unwrap(),
  }),
  z.strictObject({
    kind: z.literal("done"),
    result: z.enum([
      "offline",
      "stopped",
      "revoked",
      "auth",
      "upgrade",
      "invalid",
      "declined",
      "unpaired",
      "changed",
      "cleanup",
      "ok",
      "error",
    ]),
    message: z.string().max(4096).optional(),
  }),
]);

/** 不含私有凭证，可用于主进程管理对话框。 */
export type WorkerReply = z.infer<typeof workerReplySchema>;
