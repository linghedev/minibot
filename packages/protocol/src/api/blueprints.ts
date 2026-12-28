/** 可跨团队传递的模板。负责人按模板内唯一的名称引用，技能随文件一起迁移。 */
import { z } from "zod";
import { skillBundleSchema } from "#runner/http.ts";
import { createBotBodySchema, updateBotBodySchema } from "./bots.ts";
import { createChatBodySchema } from "./chats.ts";

const routine = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^\p{Cc}]+$/u),
    instruction: z.string().trim().max(20000),
    cron: z.string().min(1).optional(),
    at: z.iso.datetime().optional(),
    timezone: z.string().optional(),
    webhook: z.boolean().default(false),
    enabled: z.boolean().default(true),
    target: z.enum(["group", "bot"]).default("bot"),
  })
  .refine(
    (r) => !(r.cron && r.at) && Boolean(r.cron || r.at || r.webhook),
    "请指定一种定时方式或开启 webhook",
  );

const role = createBotBodySchema.omit({ machineId: true }).extend({
  prompt: createBotBodySchema.shape.prompt.default(""),
  thinking: updateBotBodySchema.shape.thinking.default("high"),
  skills: z.array(z.object({ name: z.string(), bundle: skillBundleSchema })).default([]),
  routines: z.array(routine).default([]),
});

/** 单个 Bot 不建群。群模板即使只有一人也保留群和负责人。 */
export const blueprintSchema = z
  .object({
    version: z.literal(1, { error: "仅支持版本 1 的 Blueprint JSON" }),
    name: createChatBodySchema.shape.name,
    description: z.string().default(""),
    kind: z.enum(["bot", "team"]),
    lead: role.shape.name.optional(),
    bots: z.array(role).min(1, "模板至少包含一个 Bot"),
  })
  .refine(
    (b) => new Set(b.bots.map((r) => r.name.toLowerCase())).size === b.bots.length,
    "模板中的 Bot 不能重名",
  )
  .refine((b) => !b.lead || b.bots.some((r) => r.name === b.lead), "负责人必须是模板成员")
  .refine(
    (b) =>
      b.kind === "team" ||
      (b.bots.length === 1 &&
        !b.lead &&
        b.bots.every((r) => r.routines.every((t) => t.target === "bot"))),
    "单个 Bot 模板不能包含群设置或多个成员",
  );

/** 实例化时才附加项目背景，复用同一份模板可创建多个项目。 */
export const instantiateSchema = z.object({
  blueprint: blueprintSchema,
  context: z.string().trim().max(4000).optional(),
});
/** 可直接下载为 JSON 的模板。 */
export type Blueprint = z.infer<typeof blueprintSchema>;
/** 预览会列出需要改用团队默认模型的角色。 */
export type BlueprintPreview = {
  blueprint: Blueprint;
  warnings: string[];
  schedules: Record<string, string>;
};
/** 创建成功后按模板顺序返回新成员，团队另返回群聊。 */
export type BlueprintResult = { botIds: string[]; groupId?: string };
/** 预览和创建分别校验同一份输入，预览无需写入数据库。 */
export type BlueprintApi = {
  "GET /api/blueprints": { response: Blueprint[] };
  "GET /api/blueprints/bots/:id": { response: Blueprint };
  "GET /api/blueprints/chats/:id": { response: Blueprint };
  "POST /api/blueprints/preview": { body: Blueprint; response: BlueprintPreview };
  "POST /api/blueprints/instantiate": {
    body: z.infer<typeof instantiateSchema>;
    response: BlueprintResult;
  };
};
