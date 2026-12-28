/**
 * 应用管理接口。运行环境由部署者登记，账号只选择标识。版本、权限和生产数据分开保存，
 * 因此把默认环境改为云端不会把已有的代码或数据传出去。
 */
import { z } from "zod";
import { appIdentity, appBackend } from "#common/app-fields.ts";

const access = z.enum(["private", "team", "members", "public"]);
const identity = z.string().min(1).max(128);

/** 访问外部服务只允许具体的 HTTPS 源。实际发请求时还要检查地址解析结果和跳转。 */
export const appPermissionsSchema = z.strictObject({
  ai: z.boolean(),
  bots: z.array(identity).max(30),
  notify: z.boolean(),
  origins: z
    .array(
      z
        .string()
        .trim()
        .max(256)
        .refine((value) => {
          const url = URL.parse(value);
          return (
            url?.protocol === "https:" &&
            !url.username &&
            !url.password &&
            !url.port &&
            (value === url.origin || value === url.origin + "/")
          );
        }, "请填写 HTTPS 站点，如 https://api.example.com")
        .transform((value) => new URL(value).origin),
    )
    .max(20),
});

/** 只有创建者能授权，草稿预览不继承这些权限。 */
export type AppPermissions = z.infer<typeof appPermissionsSchema>;

/** 修改访问范围时可同时修改成员清单，不允许借修改资料更换执行器。 */
export const updateAppBodySchema = z
  .strictObject({
    name: appIdentity.name.optional(),
    description: appIdentity.description,
    access: access.optional(),
    memberIds: z.array(identity).max(200).optional(),
    enabled: z.boolean().optional(),
    permissions: appPermissionsSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "请指定要修改的字段");

/** 只提交需要调整的字段。 */
export type UpdateAppBody = z.infer<typeof updateAppBodySchema>;

/** 缺省发布当前草稿或退到上一份已发布的代码。也可指定版本，避免发布意外更新的草稿。 */
export const appVersionBodySchema = z.strictObject({ version: z.int().positive().optional() });

/** 只修改发起成员的侧栏，重复提交相同值不改变顺序。 */
export const appPinBodySchema = z.strictObject({ pinned: z.boolean() });

/** 侧栏只需要正式入口的标识和当前名称，不携带应用设置和草稿。 */
export type AppPin = Pick<HostedApp, "id" | "name">;

/** 团队设置只影响后续创建的应用。 */
export const appHostingBodySchema = z.strictObject({ defaultBackend: appBackend });

/** 变更执行位置前重新核对用户确认的环境和两个版本，避免把新的草稿交给未经确认的环境。 */
export const appRuntimeBodySchema = z.strictObject({
  from: appBackend,
  to: appBackend,
  activeVersion: z.int().positive().nullable(),
  previewVersion: z.int().positive().nullable(),
});

/** 变更代码执行位置不转移业务数据库和文件。 */
export type AppRuntimeBody = z.infer<typeof appRuntimeBodySchema>;

/** 全局公开的运行环境信息，不包含网关地址和凭证。 */
export type AppHosting = {
  defaultBackend: string;
  backends: { id: string; name: string; available: boolean }[];
  domain?: string;
};

/** 只有应用管理者可见未发布版本、日志、成员和绑定授权详情。 */
export type HostedApp = {
  id: string;
  name: string;
  slug: string;
  description: string;
  backend: string;
  /** 省略时存储与执行使用同一环境。 */
  storageBackend?: string;
  botId?: string;
  access: z.infer<typeof access>;
  memberIds: string[];
  permissions: AppPermissions;
  enabled: boolean;
  canManage: boolean;
  activeVersion?: number;
  previewVersion?: number;
  url?: string;
  previewUrl?: string;
  createdAt: number;
  updatedAt: number;
  versions: {
    version: number;
    createdAt: number;
    publishedAt?: number;
    summary: string;
    tools: string[];
  }[];
  logs: { at: number; message: string }[];
};

/** 只包含当前成员可以使用或管理的应用。 */
export type AppsOverview = { apps: HostedApp[]; settings: AppHosting };

/** 打开和调用应用的 HTML 及自定义响应由应用网关处理。 */
export type AppsApi = {
  "GET /api/apps": { response: AppsOverview };
  "GET /api/apps/pins": { response: AppPin[] };
  "PATCH /api/apps/:id/pin": { body: z.infer<typeof appPinBodySchema>; response: { ok: true } };
  "PATCH /api/apps/hosting": { body: z.infer<typeof appHostingBodySchema>; response: AppHosting };
  "GET /api/apps/:id": { response: HostedApp };
  "GET /api/apps/:id/frame": { query: z.output<typeof appFrameSchema>; response: { html: string } };
  "POST /api/apps/:id/request": AppCall;
  "POST /api/apps/:id/preview/request": AppCall;
  "PATCH /api/apps/:id": { body: UpdateAppBody; response: HostedApp };
  "PATCH /api/apps/:id/runtime": { body: AppRuntimeBody; response: HostedApp };
  "DELETE /api/apps/:id": { response: { ok: true } };
  "POST /api/apps/:id/publish": { body: z.infer<typeof appVersionBodySchema>; response: HostedApp };
  "POST /api/apps/:id/rollback": {
    body: z.infer<typeof appVersionBodySchema>;
    response: HostedApp;
  };
};

/** 对话里的试用窗口固定到打开时的内容，不允许沿用过期页面请求新代码。 */
export const appFrameSchema = z.strictObject({
  mode: z.enum(["preview", "live"]),
  version: z.coerce.number().int().positive(),
});

/** 页面选择器只描述标签和位置，不读取或上传控件值。 */
export const appSelectionSchema = z.strictObject({
  selector: z
    .string()
    .max(300)
    .regex(
      /^[a-z][a-z0-9-]{0,31}:nth-of-type\([1-9]\d{0,5}\)(?: > [a-z][a-z0-9-]{0,31}:nth-of-type\([1-9]\d{0,5}\)){0,4}$/,
    ),
  label: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u),
});

/** 仅供成员核对和描述修改位置，不在主站页面上执行选择器。 */
export type AppSelection = z.infer<typeof appSelectionSchema>;

/** 附在成员消息上的修改对象只提供上下文。工具调用仍按任务发起人检查权限。 */
export const appTargetSchema = z.union([
  z.literal("new"),
  z.strictObject({
    id: z.uuid(),
    selection: appSelectionSchema.optional(),
  }),
]);

/** 元素信息仅在成员明确选择并发送后进入对话。 */
export type AppTarget = z.infer<typeof appTargetSchema>;

/** 隔离页面使用的请求信封。没有提供宿主地址、登录信息或工具路由的字段。 */
export const appRequestSchema = z.strictObject({
  version: z.int().positive(),
  request: z.strictObject({
    method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]),
    path: z
      .string()
      .max(4096)
      .regex(/^\/api\/[^\\\s#]*$/),
    headers: z
      .record(
        z.string().regex(/^[a-zA-Z0-9-]{1,64}$/),
        z
          .string()
          .max(1024)
          .regex(/^[\x20-\x7e]*$/),
      )
      .refine((h) => Object.keys(h).length <= 32),
    body: z.base64().max(699052).nullable(),
  }),
});

type AppCall = {
  body: z.infer<typeof appRequestSchema>;
  response: { status: number; headers: Record<string, string>; body: string | null };
};
