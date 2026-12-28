/**
 * 对话：Bot 自己的对话和群聊、每个成员的已读状态（D3），以及群聊设置、删除、标记已读的请求和响应。
 * 对话里的消息在 `messages.ts`。请求体写成 zod schema：server 收到时用它校验，报的就是这里写的中文原因。
 */
import type { MessageReference } from "./messages.ts";
import { z } from "zod";
import { textField } from "./fields.ts";

/**
 * 一条对话里当前成员读到哪里（D3）。每个成员各有一份，接口按发请求的成员给。
 * - `readAt`：读到的那条消息的时间；从没读过时没有。
 * - `unread`：这条对话里有没有排在 `readAt` 之后、不是自己发的消息（别人发的、Bot 的回复、例行任务的指令都算；
 *   server 替 Bot 说的提示也算）。从没读过的对话，有任何不是自己发的消息就算未读。
 * - 有未读时带条数，未读里有其他成员 @ 自己时带 mentioned。
 */
export type ReadState = {
  readAt?: number;
  unread: boolean;
  unreadCount?: number;
  mentioned?: boolean;
};

/** 当前成员在整个对话里的未读消息，按消息显示顺序定位。没有未读时省略首条编号。 */
export type UnreadSummary = { count: number; firstId?: string };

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
      /** 正文没有点名时负责回复的 Bot。 */
      leadBotId?: string | undefined;
      lastMessageAt?: number | undefined;
    } & ReadState)
);

const memberBotIdError = "群成员要填写 Bot 的 id";
const leadBotIdError = "负责人要填写 Bot 的 id";
const botId = (error: string) =>
  z.string({ error }).refine((id) => id.trim() !== "" && !id.includes("\u0000"), error);

/**
 * `POST /api/chats` 的请求体：建一个群聊。名称 1～40 个字符，去掉首尾空白；可以重名，群聊用 id 区分。没列出的字段去掉。
 * 群成员为空或省略时允许全团队的 Bot；负责人为空或省略时没有默认负责人。
 */
export const createChatBodySchema = z.object({
  projectId: z.string().uuid("请选择项目").optional(),
  name: textField("名称", { max: 40 }),
  memberBotIds: z
    .array(botId(memberBotIdError), { error: "群成员要填写 Bot id 列表" })
    .refine((ids) => new Set(ids).size === ids.length, "群成员里的 Bot 不能重复")
    .optional(),
  leadBotId: botId(leadBotIdError).nullable().optional(),
});

/** `POST /api/chats` 的请求体，见 `createChatBodySchema`。 */
export type CreateChatBody = z.infer<typeof createChatBodySchema>;

/** `PATCH /api/chats/:id` 的请求体：只改传入的字段。成员传空列表时开放给全团队，负责人传 `null` 时清除。 */
export const updateChatBodySchema = createChatBodySchema.omit({ projectId: true }).partial();

/** `PATCH /api/chats/:id` 的请求体，见 `updateChatBodySchema`。 */
export type UpdateChatBody = z.infer<typeof updateChatBodySchema>;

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

/** 网页只上报实际进入视口的消息，读者由登录会话确定。 */
export const receiptBodySchema = z.object({
  messageIds: z.array(z.string().min(1).max(128)).min(1).max(100),
});

/** 一批可见消息。 */
export type ReceiptBody = z.infer<typeof receiptBodySchema>;

/** 仅原发送者收到读者名单，其他成员只收到人数。无记录的消息省略。 */
export type MessageReceipt = { messageId: string; count: number; readerIds?: string[] };

/** 分支只出现在原消息下。原文按引用规则截取，最近回复不含工作记录。 */
export type Branch = {
  id: string;
  name: string;
  root: MessageReference;
  resolved: boolean;
  preview?: string;
  lastMessageAt?: number;
};

/** 标题由成员指定，原文由服务端读取。 */
export const openBranchSchema = markReadBodySchema.extend({
  name: textField("分支名称", { max: 40 }),
});
/** 已解决的分支可以重新打开。 */
export const resolveBranchSchema = z.object({ resolved: z.boolean() });
/** 创建分支所需的原消息和名称。 */
export type OpenBranch = z.infer<typeof openBranchSchema>;
/** 修改分支状态的请求。 */
export type ResolveBranch = z.infer<typeof resolveBranchSchema>;

/** 毫秒时间戳。成员身份只从登录会话读取。 */
export const reminderBodySchema = z.object({
  dueAt: z
    .number("请选择提醒时间")
    .int()
    .max(253402300799999, "提醒时间超出范围")
    .refine((value) => value > Date.now(), "请选择未来的时间"),
});

/** 设置和改期使用相同的请求体。 */
export type ReminderBody = z.infer<typeof reminderBodySchema>;

/** 用服务端返回的当前时间判断是否到期，避免设备时钟偏差。 */
export type ReminderList = {
  now: number;
  items: {
    messageId: string;
    chatId: string;
    botId: string | null;
    preview: string;
    dueAt: number;
  }[];
};
