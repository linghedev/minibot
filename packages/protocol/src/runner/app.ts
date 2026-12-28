/**
 * 只有获准的 Bot 任务能提交项目。来源成员和工作环境由 server 核对，
 * 不接收宿主路径、构建命令或平台授权。版本号仅用于按需读取或做并发检查。
 */
import { z } from "zod";
import { appIdentity } from "#common/app-fields.ts";

const id = z.uuid();
const version = z.int().positive();
const path = z
  .string()
  .max(160)
  .regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/, "请使用项目内的相对文件名");
const tool = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/, "工具名只能包含字母、数字、下划线、连字符");
/** 创建和增量更新都校验完整项目的总大小，防止分多次提交绕过限制。 */
export const appFilesSchema = z
  .array(
    z.strictObject({
      path,
      content: z
        .string()
        .max(256 * 1024)
        .refine((s) => !s.includes("\0"), "文件内容不能含空字符"),
    }),
  )
  .min(1)
  .max(80)
  .refine((fs) => new Set(fs.map((f) => f.path)).size === fs.length, "文件名不能重复")
  .refine(
    (fs) => fs.reduce((sum, f) => sum + f.content.length, 0) <= 512 * 1024,
    "项目源码超过了大小限制",
  );
const tools = z
  .array(tool)
  .max(30)
  .refine((ts) => new Set(ts).size === ts.length, "工具名不能重复");
const project = {
  tools: tools.optional(),
  summary: z.string().trim().max(200).optional(),
  publish: z.boolean().optional(),
};
const edit = {
  ...project,
  id,
  baseVersion: version.optional(),
};

/** 保存时总是完整源码，读取时可以只取指定的文件。 */
export type AppProject = {
  files: z.infer<typeof appFilesSchema>;
  tools: string[];
  summary: string;
};

/** 创建时由 Server 补全缺省地址，传给存储层的标识一定非空。 */
export type AppIdentity = z.infer<z.ZodObject<typeof appIdentity>>;

/** 默认修改当前草稿，没有草稿时以正在使用的源码为准。测试请求只进入隔离的预览实例。 */
export const appArgsSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({ action: z.literal("environments") }),
  z.strictObject({
    action: z.literal("create"),
    ...appIdentity,
    slug: appIdentity.slug.optional(),
    ...project,
    files: appFilesSchema,
  }),
  z.strictObject({
    action: z.literal("read"),
    id,
    version: version.optional(),
    path: path.optional(),
  }),
  z
    .strictObject({
      action: z.literal("edit"),
      ...edit,
      files: appFilesSchema.optional(),
      remove: z.array(path).min(1).max(80).optional(),
      changes: z
        .array(
          z.strictObject({
            path,
            before: z.string().min(1).max(65536),
            after: z.string().max(65536),
          }),
        )
        .min(1)
        .max(80)
        .optional(),
    })
    .refine(
      (args) => args.files || args.remove || args.changes || args.tools,
      "请提供修改的文件、替换内容或工具清单",
    ),
  z.strictObject({ action: z.literal("preview"), ...edit, files: appFilesSchema }),
  z.strictObject({
    action: z.literal("test"),
    id,
    path: z
      .string()
      .max(4096)
      .regex(/^\/api\/[^\\\s#]*$/, "只能测试应用内的 /api/ 路径"),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional(),
    input: z.json().optional(),
  }),
  z.strictObject({ action: z.literal("deploy"), id, version: version.optional() }),
  z.strictObject({ action: z.literal("history"), id }),
  z.strictObject({ action: z.literal("rollback"), id, version: version.optional() }),
  z
    .strictObject({
      action: z.literal("update"),
      id,
      name: appIdentity.name.optional(),
      description: appIdentity.description,
      access: z.enum(["private", "team", "public"]).optional(),
      enabled: z.boolean().optional(),
    })
    .refine(
      (args) =>
        args.name !== undefined ||
        args.description !== undefined ||
        args.enabled !== undefined ||
        args.access !== undefined,
      "请指定要修改的应用资料或访问范围",
    ),
  z.strictObject({ action: z.literal("logs"), id }),
  z.strictObject({
    action: z.literal("invoke"),
    id,
    tool,
    input: z.json().optional(),
    preview: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal("delete"), id }),
]);

/** 只在成员发起的任务内，按该成员的权限执行。 */
export type AppArgs = z.infer<typeof appArgsSchema>;
