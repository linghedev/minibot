/**
 * Bot 的应用项目只传文件内容，不接受宿主路径或构建命令。工具入口没有成员、授权、可见范围参数，
 * 由 server 取正在执行的任务来源并核对操作权限。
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
const files = z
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
const project = { files, tools: tools.optional(), summary: z.string().trim().max(200).optional() };

/** 版本的完整源码，既可从工作环境提交，也可在没有文件工具的环境由模型直接生成。 */
export type AppProject = { files: z.infer<typeof files>; tools: string[]; summary: string };

/** deploy 只能发布指定的预览版本；试用版本的数据库、文件和外部权限与正式环境隔离。 */
export const appArgsSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("create"),
    ...appIdentity,
    ...project,
    files: files.optional(),
  }),
  z.strictObject({
    action: z.literal("read"),
    id,
    version: version.optional(),
    path: path.optional(),
  }),
  z.strictObject({ action: z.literal("preview"), id, ...project, baseVersion: version }),
  z.strictObject({ action: z.literal("deploy"), id, version }),
  z.strictObject({ action: z.literal("rollback"), id, version }),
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

/** 只在用户操作触发的任务内，按当前成员身份执行。 */
export type AppArgs = z.infer<typeof appArgsSchema>;
