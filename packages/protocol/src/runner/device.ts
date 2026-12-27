/**
 * 设备只连专用通道。审批前只核对目标元数据，执行时必须复核同一份操作和本机策略。
 * 所有外部字段都严格校验，错误只传分类。文件经临时授权单独上传，不随工具结果或聊天事件带回。
 */
import { z } from "zod";

/** 单次读取和中转文件的字节上限。 */
export const DEVICE_FILE_MAX = 4 * 1024 * 1024;

/** 截图只在批准的单次操作和当前模型请求之间短时中转。 */
export const COMPUTER_IMAGE_MAX = 2 * 1024 * 1024;

/** 窗口编号只在当前任务和连接内短时有效。 */
export const COMPUTER_WINDOW_MS = 180_000;

/** 帧只可用于一次输入，过期后必须重新截图。 */
export const COMPUTER_FRAME_MS = 60_000;

/** 网页允许以后，设备核对及派发当前操作的最长时间。 */
export const COMPUTER_EXECUTE_MS = 90_000;

/** 单次页面读取最多 45 秒，另留 3 分钟给设备所有者在本机核对摘录。 */
export const DEVICE_BROWSER_EXECUTE_MS = 225_000;

/** 设备只执行白名单中的操作。写入不能隐含删除，磁盘查询只能返回容量数值。 */
export const deviceCapabilitySchema = z.enum([
  "read",
  "create",
  "update",
  "delete",
  "disk",
  "command",
  "computer",
  "browser",
  "git",
  "office",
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
const pixel = z.int().min(0).max(16383);
const dimension = z.int().min(1).max(16384);
const element = z.string().regex(/^[0-9]{1,8}$/);
const point = { x: pixel, y: pixel };
const imageMime = z.enum(["image/png", "image/jpeg"]);
const terminalText = (max: number) =>
  printable.max(max).refine((value) => !/[\p{Zl}\p{Zp}]/u.test(value));

/** 本机白名单和操作都使用准确的 macOS 应用 Bundle ID。 */
const computerAppIdSchema = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/);

/** 配对命令、设备启动和握手共用同一份应用范围，不接收空列表、重复项或通配符。 */
export const computerAppsSchema = z
  .array(computerAppIdSchema)
  .min(1)
  .max(5)
  .refine((items) => new Set(items).size === items.length);

/** 单步操作使用明确窗口。截图必须显式指定交给当前模型，输入只接受单行文字。 */
export const computerActionSchema = z.strictObject({
  action: z.literal("computer"),
  appId: computerAppIdSchema,
  window: terminalText(256),
  step: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("observe") }),
    z.strictObject({
      kind: z.literal("screenshot"),
      windowId: id,
      destination: z.literal("model"),
    }),
    z.strictObject({ kind: z.literal("click"), frameId: id, ...point }),
    z.strictObject({
      kind: z.literal("scroll"),
      frameId: id,
      ...point,
      lines: z
        .int()
        .min(-10)
        .max(10)
        .refine((n) => n !== 0),
    }),
    z.strictObject({
      kind: z.literal("input"),
      frameId: id,
      elementId: element,
      text: terminalText(2000),
    }),
  ]),
});

/** 用户选择的目标和单步参数。窗口和帧编号只在原任务中有效。 */
export type ComputerAction = z.infer<typeof computerActionSchema>;

function publicSite(raw: string) {
  if (
    !/^https:\/\/[^/:%@?#]+(?::\d{1,5})?(?:[/?#]|$)/iu.test(raw) ||
    /[\s\\\p{Cc}\p{Cf}]/u.test(raw)
  )
    return;
  const url = URL.parse(raw);
  if (
    !url ||
    url.username ||
    url.password ||
    url.port === "0" ||
    url.hostname.length > 253 ||
    !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]{0,61}[a-z\d]$/u.test(url.hostname) ||
    /\.(?:alt|arpa|example|internal|invalid|lan|local|localhost|onion|test)$/u.test(url.hostname)
  )
    return;
  return url;
}

/** 本机和网页授权共用精确站点。拒绝凭证、通配符、路径、查询和片段，DNS 地址由设备在连接时核对。 */
export const browserSiteSchema = z
  .string()
  .max(512, "网站地址不能超过 512 个字符")
  .refine(
    (raw) => /^https:\/\/[^/?#]+\/?$/iu.test(raw) && !!publicSite(raw),
    "请填写完整的 HTTPS 公网站点，不含路径、账号或通配符",
  )
  .transform((value) => new URL(value).origin);

/** 设备仅允许本机列出的站点。站点配置按规范化后的地址去重并参与策略版本。 */
export const browserSitesSchema = z
  .array(browserSiteSchema)
  .min(1, "请至少填写一个网站")
  .max(16, "最多允许 16 个网站")
  .refine((sites) => new Set(sites).size === sites.length, "网站不能重复");

const pageUrl = printable
  .refine(
    (raw) => (publicSite(raw)?.href.length ?? Infinity) <= 2048,
    "请填写完整的 HTTPS 网页地址",
  )
  .transform((raw) => new URL(raw).href);

/** 设备专用浏览器本机返回的文字。读取结果另含重定向后的地址，供本机确认。 */
export const deviceBrowserReplySchema = z.union([
  z.strictObject({ message: z.string(), url: pageUrl.optional() }),
  z.strictObject({ error: z.string() }),
]);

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
  computerActionSchema,
  z.strictObject({ action: z.literal("browser"), url: pageUrl }),
  z.strictObject({
    action: z.literal("git"),
    op: z.enum(["status", "log", "branch"]),
    cwd: z.union([z.literal("."), relative]),
  }),
  z.strictObject({
    action: z.literal("office"),
    path: relative.refine((path) => /\.(docx|xlsx|pptx)$/iu.test(path), "请选择 Office 文档"),
  }),
]);

/** 不含身份和输出去向。两者均由服务端根据父任务确定。 */
export type DeviceAction = z.infer<typeof deviceActionSchema>;

/** 由运行时填写稳定工具调用标识。禁止模型指定请求人、授权依据或操作编号。 */
export const deviceArgsSchema = z.union([
  z.strictObject({
    toolCallId: printable.max(512),
    action: z.literal("list"),
    capability: z.literal("computer").optional(),
  }),
  z.strictObject({
    toolCallId: printable.max(512),
    action: z.literal("request"),
    deviceId: id,
    operation: deviceActionSchema,
  }),
]);

/** 设备端配置的能力上限。版本须随实际根目录、身份或权限变化，根目录仅所有者可见。 */
export const devicePolicySchema = z
  .strictObject({
    version: digest,
    root: absolute,
    capabilities: z
      .array(deviceCapabilitySchema)
      .max(deviceCapabilitySchema.options.length)
      .refine((items) => new Set(items).size === items.length),
    computerApps: computerAppsSchema.optional(),
    browserSites: browserSitesSchema.optional(),
  })
  .refine(({ capabilities, browserSites }) => capabilities.includes("browser") === !!browserSites)
  .refine(({ capabilities, computerApps }) => capabilities.includes("computer") === !!computerApps);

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

/** 截图的类型和名称固定，文件名只用于通过已有二进制中转协议传递媒体类型。 */
export const COMPUTER_IMAGE_NAME = {
  "image/png": "screenshot.png",
  "image/jpeg": "screenshot.jpg",
} as const;

/** 给当前模型的帧说明，只有可用坐标范围及本机核对过的输入控件编号。 */
export const computerFrameSchema = z.strictObject({
  frameId: id,
  width: dimension,
  height: dimension,
  inputs: z
    .array(element)
    .max(32)
    .refine((list) => new Set(list).size === list.length),
});

/** 核对截图的媒体类型及尺寸。只接受有完整首尾标记的 PNG 或 JPEG。 */
export function computerImageDimensions(mime: keyof typeof COMPUTER_IMAGE_NAME, data: Uint8Array) {
  if (data.byteLength < 32 || data.byteLength > COMPUTER_IMAGE_MAX) return;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let width = 0;
  let height = 0;
  if (mime === "image/png") {
    if (
      view.getUint32(0) !== 0x89504e47 ||
      view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 ||
      view.getUint32(12) !== 0x49484452 ||
      view.getUint32(view.byteLength - 12) !== 0 ||
      view.getUint32(view.byteLength - 8) !== 0x49454e44
    )
      return;
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else {
    if (view.getUint16(0) !== 0xffd8 || view.getUint16(view.byteLength - 2) !== 0xffd9) return;
    for (let at = 2; at + 8 < view.byteLength;) {
      if (data[at] !== 0xff) return;
      const marker = data[at + 1];
      const size = view.getUint16(at + 2);
      if (size < 2 || at + 2 + size > view.byteLength) return;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (size < 8) return;
        height = view.getUint16(at + 5);
        width = view.getUint16(at + 7);
        break;
      }
      if (marker === 0xda || marker === 0xd9) return;
      at += 2 + size;
    }
  }
  if (width > 0 && height > 0 && width <= 16384 && height <= 16384) return { width, height };
}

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
  z.strictObject({ kind: z.literal("text"), text: z.string().min(1).max(24_000) }),
  z.strictObject({ kind: z.literal("computer-window"), windowId: id }),
  computerFrameSchema.extend({
    kind: z.literal("computer-image"),
    size: z.int().positive().max(COMPUTER_IMAGE_MAX),
    mime: imageMime,
  }),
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
  z.strictObject({ ...prepared, ok: z.literal(true), fingerprint: digest, target: printable }),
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

/** 由 Server 提供并经本机核对的发起人、设备所有者及数据去向。 */
export const computerAccessSchema = z.strictObject({
  ownerId: terminalText(200),
  memberId: terminalText(200),
  memberName: terminalText(96),
  botName: terminalText(200),
  chatName: terminalText(200),
  model: terminalText(200),
});

/** 电脑操作与网页摘录的本机确认框需要显示的来源和接收方。不能由模型提供。 */
export type ComputerAccess = z.infer<typeof computerAccessSchema>;

const operation = {
  operationId: id,
  deviceId: id,
  policyVersion: digest,
  scope: digest,
  expiresAt: time,
  operation: deviceActionSchema,
  browserAccess: computerAccessSchema.optional(),
  computerContext: id.optional(),
  computerAccess: computerAccessSchema.optional(),
};

/** 设备只接收以下指令。执行的截止时间不能超过操作的有效期。 */
export const deviceServerSchema = z
  .discriminatedUnion("type", [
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
    z.strictObject({ type: z.literal("device.computer.close"), computerContext: id }),
    z.strictObject({ type: z.literal("device.query"), operationId: id, scope: digest }),
  ])
  .refine((message) => {
    if (message.type !== "device.prepare" && message.type !== "device.execute") return true;
    if (message.browserAccess && message.browserAccess.memberId !== message.browserAccess.ownerId)
      return false;
    if ((message.operation.action === "browser") !== (message.browserAccess !== undefined))
      return false;
    if (message.operation.action !== "computer")
      return message.computerContext === undefined && message.computerAccess === undefined;
    return (
      message.computerContext !== undefined &&
      message.computerAccess !== undefined &&
      message.computerAccess.ownerId === message.computerAccess.memberId
    );
  });

/** Server 发给已配对设备的消息。scope 是服务端对不可变请求及接收方计算的摘要。 */
export type DeviceServerMessage = z.infer<typeof deviceServerSchema>;
