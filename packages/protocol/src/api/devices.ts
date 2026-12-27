/**
 * 网页的设备接口。团队列表只给出公开信息，私有目录、操作参数和审批版本由服务端校验所有者后返回。
 * 一次批准只能提交原版本和决定。长期授权必须另行创建，不能把一次批准提升为长期权限。
 */
import { z } from "zod";
import {
  browserSiteSchema,
  deviceActionSchema,
  deviceCapabilitySchema,
  type DeviceAction,
  type DeviceCapability,
} from "#runner/device.ts";

const version = z.number().int().positive();
const resource = z.string().min(1).max(200);
const capabilities = z
  .array(deviceCapabilitySchema)
  .max(deviceCapabilitySchema.options.length)
  .refine((list) => new Set(list).size === list.length);

/** 我的设备带管理权限和本机允许的应用。共享只让团队看到设备的公开信息。 */
export type Device = {
  id: string;
  name: string;
  os: string;
  online: boolean;
  shared: boolean;
  paused: boolean;
  /** 本人可请求的能力，不包含其他成员的私有网站与应用配置。 */
  available?: DeviceCapability[];
  owner?: {
    root: string;
    version: number;
    capabilities: DeviceCapability[];
    enabled: DeviceCapability[];
    computerApps?: string[] | undefined;
    browserSites?: string[] | undefined;
  };
};

/** 有效期内仅可在目标设备上确认一次。不得保存在网页持久缓存里。 */
export type DevicePairing = { code: string; expiresAt: number; serverUrl: string };

/** 只能收紧本机能力。更改策略会作废先前的确认和持续授权。 */
export const updateDeviceSchema = z.strictObject({
  version,
  shared: z.boolean(),
  paused: z.boolean(),
  enabled: capabilities,
});

/** 仅所有者可见的请求。target 是设备核对的路径或窗口名，成员、工作环境和模型取自发起任务。 */
export type DeviceRequest = {
  id: string;
  version: string;
  deviceId: string;
  deviceName: string;
  botId: string;
  botName: string;
  chatId: string;
  chatName: string;
  memberId: string;
  memberName: string;
  memberEmail: string;
  machineId: string;
  machineName: string;
  model: string;
  target: string;
  operation: DeviceAction;
  expiresAt: number;
};

/** 仅设备所有者可提交一次决定，禁止透传操作参数。 */
export const deviceDecisionSchema = z.strictObject({
  version: z.string().regex(/^[a-f0-9]{64}$/),
  decision: z.enum(["allow", "deny"]),
});

const directory = z.union([z.literal("."), deviceActionSchema.options[0].shape.path]);
const destination = {
  version,
  botId: resource,
  machineId: resource,
  model: resource,
  chatId: resource,
  expiresAt: z.number().int().positive(),
};

/** 成员只读指定目录，设备所有者可给自己的 Bot 单聊授权网站。例行任务固定文件或磁盘查询。 */
export const deviceGrantSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...destination, kind: z.literal("member"), memberId: resource, directory }),
  z.strictObject({
    ...destination,
    kind: z.literal("browser"),
    memberId: resource,
    site: browserSiteSchema,
  }),
  z.strictObject({
    ...destination,
    kind: z.literal("routine"),
    routineId: resource,
    revision: version,
    via: z.enum(["schedule", "manual", "webhook"]),
    operation: z.union([deviceActionSchema.options[0], deviceActionSchema.options[4]]),
  }),
]);

/** 结果只可交给所列对话中该 Bot 的当前工作环境和模型。 */
export type DeviceGrantBody = z.infer<typeof deviceGrantSchema>;

/** 只有所有者可查完整授权。失效的规则不可再用于执行。 */
export type DeviceGrant = DeviceGrantBody & { id: string; deviceId: string; active: boolean };

/** 共享工作记录只可使用这里的状态，私有目标和结果不能写进去。 */
export type DeviceStatus =
  | "preparing"
  | "waiting"
  | "executing"
  | "succeeded"
  | "denied"
  | "expired"
  | "cancelled"
  | "failed"
  | "unknown";

/** 所有者可查的简要操作记录，避免长期保存路径、命令、输出和凭证。 */
export type DeviceRecord = {
  id: string;
  deviceId: string;
  botId: string;
  memberId?: string;
  routineId?: string;
  via?: "schedule" | "manual" | "webhook";
  action: DeviceCapability;
  basis: "once" | "grant" | "none";
  decidedBy?: string;
  status: DeviceStatus;
  createdAt: number;
  endedAt?: number;
  reason?: string;
};

/** 设备接口的私有响应禁止跨账号共享缓存。 */
export type DeviceApi = {
  "GET /api/devices": { response: Device[] };
  "POST /api/devices/pair": { response: DevicePairing };
  "PATCH /api/devices/:id": { body: z.infer<typeof updateDeviceSchema>; response: Device };
  "DELETE /api/devices/:id": { response: { ok: true } };
  "GET /api/devices/:id/grants": { response: DeviceGrant[] };
  "POST /api/devices/:id/grants": { body: DeviceGrantBody; response: DeviceGrant };
  "DELETE /api/devices/:id/grants/:grantId": { response: { ok: true } };
  "GET /api/devices/:id/records": { response: DeviceRecord[] };
  "GET /api/device-requests": { response: DeviceRequest[] };
  "GET /api/device-requests/:id": { response: DeviceRequest };
  "POST /api/device-requests/:id/decision": {
    body: z.infer<typeof deviceDecisionSchema>;
    response: { ok: true };
  };
};
