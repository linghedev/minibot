/**
 * 设备只连专用通道。审批前只核对目标元数据，执行时必须复核同一份操作和本机策略。
 * 所有外部字段都严格校验，错误只传分类。文件经临时授权单独上传，不随工具结果或聊天事件带回。
 */
import { z } from "zod";

/** 单次读取和中转文件的字节上限。 */
export const DEVICE_FILE_MAX = 4 * 1024 * 1024;

/** 设备只执行白名单中的操作。写入不能隐含删除，磁盘查询只能返回容量数值。 */
export const deviceCapabilitySchema = z.enum([
  "read",
  "create",
  "update",
  "delete",
  "disk",
  "command",
]);

/** 本机授权和服务端收紧策略共用的能力集合。 */
export type DeviceCapability = z.infer<typeof deviceCapabilitySchema>;

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const secret = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);
const id = z.uuid();
const printable = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const relative = printable.refine(
  (value) =>
    value
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== ".." && part.trim() === part) &&
    !value.includes("\\") &&
    !value.includes(":"),
);
const absolute = printable.startsWith("/");
const fileText = z.string().max(65536);
const time = z.number().int().positive();
const name = printable.max(96);

/** 只接受根目录下的规范相对路径，点号仅能表示命令的工作根目录。 */
export const deviceActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("read"), path: relative }),
  z.strictObject({ action: z.literal("create"), path: relative, text: fileText }),
  z.strictObject({ action: z.literal("update"), path: relative, text: fileText }),
  z.strictObject({ action: z.literal("delete"), path: relative }),
  z.strictObject({ action: z.literal("disk") }),
  z.strictObject({
    action: z.literal("command"),
    command: printable.max(256),
    args: z.array(printable.max(512)).max(32),
    cwd: z.union([z.literal("."), relative]),
  }),
]);

/** 不含身份和输出去向。两者均由服务端根据父任务确定。 */
export type DeviceAction = z.infer<typeof deviceActionSchema>;

/** 逐项匹配程序和参数。设备与服务端使用同一份表，执行时只使用这里返回的固定参数。 */
export function deviceCommand(operation: Extract<DeviceAction, { action: "command" }>) {
  const { command, args } = operation;
  if ((command === "true" || command === "/usr/bin/true") && !args.length)
    return ["/usr/bin/true"] as const;
  if (
    (command === "uname" || command === "/usr/bin/uname") &&
    args.length === 1 &&
    args[0] === "-m"
  )
    return ["/usr/bin/uname", "-m"] as const;
  if (
    (command === "df" || command === "/bin/df") &&
    args.length === 2 &&
    args[0] === "-h" &&
    args[1] === "."
  )
    return ["/bin/df", "-h", "."] as const;
}

/** 只允许本机裁剪后的数值、架构或空结果。不能把其他输出放在命令回执里。 */
export function validCommandOutput(
  operation: Extract<DeviceAction, { action: "command" }>,
  text: string,
) {
  switch (deviceCommand(operation)?.[0]) {
    case "/usr/bin/true":
      return text === "";
    case "/usr/bin/uname":
      return /^(arm64|x86_64|i386)$/.test(text);
    case "/bin/df":
      return /^总计 [0-9.]{1,12}[BKMGTPE]i?，已用 [0-9.]{1,12}[BKMGTPE]i?，可用 [0-9.]{1,12}[BKMGTPE]i?，使用率 [0-9]{1,3}%$/.test(
        text,
      );
    default:
      return false;
  }
}

/** 由运行时填写稳定工具调用标识。禁止模型指定请求人、授权依据或操作编号。 */
export const deviceArgsSchema = z.union([
  z.strictObject({ toolCallId: printable.max(512), action: z.literal("list") }),
  z.strictObject({
    toolCallId: printable.max(512),
    action: z.literal("request"),
    deviceId: id,
    operation: deviceActionSchema,
  }),
]);

/** 设备端配置的能力上限。版本须随实际根目录、身份或权限变化，根目录仅所有者可见。 */
export const devicePolicySchema = z.strictObject({
  version: digest,
  root: absolute,
  capabilities: z
    .array(deviceCapabilitySchema)
    .max(6)
    .refine((items) => new Set(items).size === items.length),
});

/** 设备声明的本机策略，不可通过网页扩大。 */
export type DevicePolicy = z.infer<typeof devicePolicySchema>;

const errorCode = z.enum([
  "denied",
  "changed",
  "unavailable",
  "limit",
  "expired",
  "cancelled",
  "invalid",
  "failed",
]);
/** 设备发送或从本地回执中恢复的最小结果。禁止附带未声明字段。 */
export const deviceOutcomeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ok") }),
  z.strictObject({ kind: z.literal("file"), size: z.number().int().min(0).max(DEVICE_FILE_MAX) }),
  z.strictObject({
    kind: z.literal("disk"),
    available: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal("command"), text: z.string().max(32768) }),
  z.strictObject({ kind: z.literal("error"), code: errorCode }),
  z.strictObject({ kind: z.literal("unknown") }),
]);

/** 未能核实副作用时必须使用 unknown。不能用空成功替代尚未收到的回执。 */
export type DeviceOutcome = z.infer<typeof deviceOutcomeSchema>;

const hello = {
  type: z.literal("device.hello"),
  protocol: z.number().int(),
  deviceId: id,
  name,
  os: name,
  policy: devicePolicySchema,
};
const prepared = { type: z.literal("device.prepared"), operationId: id };

/** 只在设备连接上解析，配对码和重连凭证互斥。 */
export const deviceClientSchema = z.union([
  z.strictObject({ type: z.literal("device.pair"), protocol: z.number().int(), code: secret }),
  z.strictObject({ ...hello, code: secret }),
  z.strictObject({ ...hello, credential: secret }),
  z.strictObject({ ...prepared, ok: z.literal(true), fingerprint: digest, target: absolute }),
  z.strictObject({ ...prepared, ok: z.literal(false), code: errorCode }),
  z.strictObject({
    type: z.literal("device.result"),
    operationId: id,
    outcome: deviceOutcomeSchema,
  }),
  z.strictObject({ type: z.literal("device.revoke") }),
]);

/** 设备发给 Server 的消息。身份由当前已鉴权的连接决定。 */
export type DeviceClientMessage = z.infer<typeof deviceClientSchema>;

const operation = {
  operationId: id,
  deviceId: id,
  policyVersion: digest,
  scope: digest,
  expiresAt: time,
  operation: deviceActionSchema,
};

/** 设备只接收以下指令。执行的截止时间不能超过操作的有效期。 */
export const deviceServerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("device.owner"), ownerName: name, ownerId: printable }),
  z.strictObject({
    type: z.literal("device.welcome"),
    deviceId: id,
    ownerName: name,
    ownerId: printable,
    credential: secret.optional(),
  }),
  z.strictObject({
    type: z.literal("device.reject"),
    reason: z.enum(["auth", "upgrade", "revoked", "busy", "invalid"]),
  }),
  z.strictObject({ type: z.literal("device.prepare"), ...operation }),
  z.strictObject({
    type: z.literal("device.execute"),
    ...operation,
    fingerprint: digest,
    deadline: time,
    uploadToken: secret.optional(),
  }),
  z.strictObject({ type: z.literal("device.cancel"), operationId: id }),
  z.strictObject({ type: z.literal("device.query"), operationId: id, scope: digest }),
]);

/** Server 发给已配对设备的消息。scope 是服务端对不可变请求及接收方计算的摘要。 */
export type DeviceServerMessage = z.infer<typeof deviceServerSchema>;
