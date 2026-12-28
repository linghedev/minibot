/**
 * 对话：Bot 自己的对话和群聊、每个成员的已读状态（D3），以及群聊设置、删除、标记已读的请求和响应。
 * 对话里的消息在 `messages.ts`。请求体写成 zod schema：server 收到时用它校验，报的就是这里写的中文原因。
 */
import { z } from "zod";
import { textField } from "./fields.ts";

/**
 * 一条对话里当前成员读到哪里（D3）。每个成员各有一份，接口按发请求的成员给。
 * - `readAt`：读到的那条消息的时间；从没读过时没有。
 * - `unread`：这条对话里有没有排在 `readAt` 之后、不是自己发的消息（别人发的、Bot 的回复、例行任务的指令都算；
 *   server 替 Bot 说的提示也算）。旁观群聊没有未读，加入时从当时最新的消息开始。
 */
export type ReadState = { readAt?: number; unread: boolean };

/**
 * 对话：某个 Bot 自己的对话，或成员建的群聊。`lastMessageAt` 是最后一条消息的时间，还没有消息时没有。
 * 未读状态（D3）是发请求的成员自己的。
 */
export type Chat = {
  /** 最后一条消息的摘要，不含工具输出和凭证内容。 */
  preview?: string | undefined;
  waiting?: boolean | undefined;
} & (
  | ({ id: string; kind: "bot"; botId: string; lastMessageAt?: number | undefined } & ReadState)
  | ({
      id: string;
      kind: "group";
      name: string;
      /** 响应省略此字段表示全团队可用。限定名单的 Bot 全被删除时返回空数组，不能唤醒其他 Bot。 */
      memberBotIds?: string[] | undefined;
      /** 限定参与的成员，空数组表示还没人加入。未限定时新账号也自动加入。 */
      memberUserIds?: string[] | undefined;
      /** 仅全员群中有人自行退出时返回。 */
      excludedUserIds?: string[] | undefined;
      /** 由模型判断是否接话，和固定负责人互斥。关闭时省略。 */
      autoReply?: boolean | undefined;
      /** 没有点名或引用某个 Bot 时负责回复的 Bot。 */
      leadBotId?: string | undefined;
      lastMessageAt?: number | undefined;
    } & ReadState)
);

const memberBotIdError = "群成员要填写 Bot 的 id";
const leadBotIdError = "负责人要填写 Bot 的 id";
const participantId = (error: string) =>
  z.string({ error }).refine((id) => id.trim() !== "" && !id.includes("\u0000"), error);

const userIds = z
  .array(participantId("群成员要填写成员的 id"), { error: "群成员要填写成员 id 列表" })
  .refine((ids) => new Set(ids).size === ids.length, "群成员不能重复");

const botIds = z
  .array(participantId(memberBotIdError), { error: "群成员要填写 Bot id 列表" })
  .refine((ids) => new Set(ids).size === ids.length, "群成员里的 Bot 不能重复");

const settings = z.object({
  name: textField("名称", { max: 40 }),
  memberBotIds: botIds.optional(),
  leadBotId: participantId(leadBotIdError).nullable().optional(),
  botScope: z.enum(["all", "selected"], { error: "请选择全部或指定的 Bot" }).optional(),
  autoReply: z.boolean({ error: "请选择是否自动接话" }).optional(),
  memberUserIds: userIds.optional(),
});

function singleReplyMode(body: Pick<z.infer<typeof settings>, "autoReply" | "leadBotId">) {
  return !body.autoReply || body.leadBotId == null;
}

/**
 * 创建群聊。省略人员名单表示全员，指定时自动加入创建人。
 * `selected` 允许只选人，`all` 包含以后新建的 Bot。旧请求没有范围时，空名单表示全部 Bot。
 */
export const createChatBodySchema = settings.refine(
  singleReplyMode,
  "自动接话和固定负责人只能选一种",
);

/** `POST /api/chats` 的请求体，见 `createChatBodySchema`。 */
export type CreateChatBody = z.infer<typeof createChatBodySchema>;

/**
 * 表单合并本次改动时用到的原设置。只核对传入的字段，名单按顺序比较。
 * 两种名单用 `null` 表示全部，空数组表示未选任何人或 Bot。全员群另传退出名单，未退出过传空数组。
 */
export const expectedChatSettingsSchema = z.strictObject(
  {
    name: settings.shape.name.optional(),
    memberBotIds: botIds.nullable().optional(),
    memberUserIds: userIds.nullable().optional(),
    excludedUserIds: userIds.optional(),
    leadBotId: settings.shape.leadBotId,
    autoReply: settings.shape.autoReply,
  },
  { error: "请核对保存群聊时使用的原设置" },
);

/** 修改群聊时可选的原设置，见 `expectedChatSettingsSchema`。 */
export type ExpectedChatSettings = z.infer<typeof expectedChatSettingsSchema>;

/** 只改传入的字段。人员名单传 `null` 时恢复全员，负责人传 `null` 时清除。原设置已变更时拒绝整次修改。 */
export const updateChatBodySchema = settings
  .partial()
  .extend({
    memberUserIds: userIds.nullable().optional(),
    expected: expectedChatSettingsSchema.optional(),
  })
  .refine(singleReplyMode, "自动接话和固定负责人只能选一种");

/** `PATCH /api/chats/:id` 的请求体，见 `updateChatBodySchema`。 */
export type UpdateChatBody = z.infer<typeof updateChatBodySchema>;

/** 自助加入或退出群聊，只能改自己的参与状态。 */
export const chatMembershipBodySchema = z.strictObject(
  {
    joined: z.boolean({ error: "请选择加入还是退出群聊" }),
  },
  { error: "只能修改自己是否加入群聊" },
);

/** `PATCH /api/chats/:id/membership` 的请求体。 */
export type ChatMembershipBody = z.infer<typeof chatMembershipBodySchema>;

/**
 * `GET /api/chats/:id/impact` 的响应：删除这个群聊会一起删掉什么。`messages` 是里面的消息条数；
 * `routines` 是把结果发到这个群聊的例行任务（它们属于各自的 Bot，随群聊一起删掉）。
 */
export type ChatImpact = {
  messages: number;
  routines: { id: string; name: string; botId: string }[];
};

const MESSAGE_ID_ERROR = "messageId 要是这个对话里一条消息的 id";

/**
 * `POST /api/chats/:id/read` 的请求体（D3）：读到了这条消息（打开对话并滚动到底部时，那时最后一条消息的 id）。
 * `messageId` 要是非空的字符串；它是不是这个对话里的消息由 server 查库判断。
 */
export const markReadBodySchema = z.object({
  messageId: z.string({ error: MESSAGE_ID_ERROR }).refine((id) => id !== "", MESSAGE_ID_ERROR),
});

/** `POST /api/chats/:id/read` 的请求体，见 `markReadBodySchema`。 */
export type MarkReadBody = z.infer<typeof markReadBodySchema>;
