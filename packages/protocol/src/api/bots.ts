/**
 * Bot：Bot 本身、头像，和新建、编辑的请求体（D1）。
 * 请求体写成 zod schema：server 收到时用它校验（报的就是这里写的中文原因），网页的表单也用它。
 * 只有看 server 的模型目录、查库才能判断的（模型接入了没有、机器在不在、是否重名）不在这里，由 server 判断。
 */
import { z } from "zod";
import { THINKING_LEVELS, type Thinking } from "#common/thinking.ts";
import { modelRef, textField } from "./fields.ts";

const AVATAR_ERROR = "头像要写成 { shape, color }：shape 是六种形状之一，color 是 1 到 6";

/**
 * Bot 头像：身体形状和颜色（`bot-1` 到 `bot-6` 中的第几个），网页按它画（DESIGN.md「头像」）。
 * 只在新建时选；形状不是六种之一、颜色不是 1 到 6 的整数、不是一个对象时都报同一句原因。没列出的字段去掉。
 */
export const botAvatarSchema = z.object(
  {
    shape: z.enum(["round", "squircle", "pill", "cloud", "gear", "pebble"], {
      error: AVATAR_ERROR,
    }),
    color: z.literal([1, 2, 3, 4, 5, 6], { error: AVATAR_ERROR }),
  },
  { error: AVATAR_ERROR },
);

/** Bot 头像，见 `botAvatarSchema`。 */
export type BotAvatarLook = z.infer<typeof botAvatarSchema>;

/**
 * 团队里的一个 Bot（D1：Bot 先是团队的成员，机器是它的工作环境）。`model` 是 `provider/id`，没有时用团队的默认模型。
 * `machineId` 保留已选机器的关联。只有 `workspace.status` 为 `ready` 时才能执行任务。
 * `memory` 是 Bot 记忆全文（Markdown），主本在 server 上：任务下发时带给 runner，任务结束时有变化就报回来存下（PRD 6.4）。
 * `memoryUpdatedAt` 是最近一次被成员或 Bot 改动的时间，从没改过时没有。
 * `thinking` 是思考强度，新建的 Bot 是 `high`。它实际用的模型不支持思考时，值照旧保留，只是任务里不带。
 */
export type Bot = {
  id: string;
  name: string;
  /** 新建时选的头像。没有时（选这个功能之前建的 Bot）网页按 id 算一个，同一个 id 总是同一个头像。 */
  avatar?: BotAvatarLook;
  machineId?: string | undefined;
  /** `id` 沿用 Bot ID。旧版未安排为 `pending`，需核对旧环境为 `confirm`，等待默认环境为 `unavailable`。 */
  workspace?: { id: string; status: "ready" | "offline" | "pending" | "confirm" | "unavailable" };
  prompt: string;
  model?: string | undefined;
  thinking: Thinking;
  /** 这个 Bot 自己的对话。 */
  chatId: string;
  memory: string;
  memoryUpdatedAt?: number;
  /** 它在任何一个对话里有正在执行的任务（含例行任务）。 */
  running: boolean;
};

// 名称 1～40 个字符，写在一行里，不能有 `@`（群聊里用 `@名称` 指定 Bot）。重名不分大小写，由 server 判断。
const botName = textField("名称", { max: 40 }).refine(
  (name) => !/[@\p{Cc}]/u.test(name),
  "名称要写在一行里，不能有 @",
);

// 职责说明最多 20000 个字符，新建时可以省略。
const botPrompt = textField("职责说明", { min: 0, max: 20_000 });

const WORKSPACE_ERROR = "请指定已授权的工作环境 ID，或刷新页面后重试";
const workspaceRef = z
  .string({ error: WORKSPACE_ERROR })
  .refine((id) => id !== "", WORKSPACE_ERROR);

/**
 * `POST /api/bots` 的请求体（D1）。省略 `prompt` 时创建空的职责说明。`model` 不写就用默认模型。
 * `machineId` 不写时由 server 分配默认工作环境。显式填写时须是已授权的工作环境。
 * `avatar` 是选的头像，不写时网页按 id 算一个。没列出的字段（包括 `thinking`）忽略。
 * 字段按这里的先后检查，报第一个不合格的字段的原因。
 */
export const createBotBodySchema = z.object({
  machineId: workspaceRef.optional(),
  name: botName,
  prompt: botPrompt.optional(),
  model: modelRef.optional(),
  avatar: botAvatarSchema.optional(),
});

/** `POST /api/bots` 的请求体，见 `createBotBodySchema`。 */
export type CreateBotBody = z.infer<typeof createBotBodySchema>;

/**
 * `PATCH /api/bots/:id` 的请求体，只写要改的字段。`model` 写 `null` 表示改回用默认模型。
 * `machineId` 是明确更换工作环境，须是已授权的工作环境。它正在执行任务时不能换，409。
 * `thinking` 只认 `off`、`low`、`medium`、`high`，别的值 400；从它的下一次任务开始生效，正在执行的任务不变。
 * 头像不能改。字段按这里的先后检查，报第一个不合格的字段的原因。
 */
export const updateBotBodySchema = z.object({
  machineId: workspaceRef.optional(),
  name: botName.optional(),
  prompt: botPrompt.optional(),
  memory: z
    .string()
    .max(1000000, "记忆不能超过 100 万字符")
    .refine((value) => !value.includes("\0"), "记忆中含有无效字符")
    .optional(),
  model: modelRef.nullable().optional(),
  thinking: z
    .enum(THINKING_LEVELS, { error: "思考强度只能是 off、low、medium、high 之一" })
    .optional(),
});

/** `PATCH /api/bots/:id` 的请求体，见 `updateBotBodySchema`。 */
export type UpdateBotBody = z.infer<typeof updateBotBodySchema>;
