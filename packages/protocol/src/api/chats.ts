/**
 * 对话：Bot 自己的对话和群聊、每个成员的已读状态（D3），以及建群聊、删群聊、标记已读的请求和响应。
 * 对话里的消息在 `messages.ts`。请求体写成 zod schema：server 收到时用它校验，报的就是这里写的中文原因。
 */
import { z } from "zod";
import { textField } from "./fields.ts";

/**
 * 一条对话里当前成员读到哪里（D3）。每个成员各有一份，接口按发请求的成员给。
 * - `readAt`：读到的那条消息的时间；从没读过时没有。
 * - `unread`：这条对话里有没有排在 `readAt` 之后、不是自己发的消息（别人发的、Bot 的回复、例行任务的指令都算；
 *   server 替 Bot 说的提示也算）。从没读过的对话，有任何不是自己发的消息就算未读。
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
  | ({ id: string; kind: "group"; name: string; lastMessageAt?: number | undefined } & ReadState)
);

/**
 * `POST /api/chats` 的请求体：建一个群聊。名称 1～40 个字符，去掉首尾空白；可以重名，群聊用 id 区分。没列出的字段去掉。
 */
export const createChatBodySchema = z.object({ name: textField("名称", { max: 40 }) });

/** `POST /api/chats` 的请求体，见 `createChatBodySchema`。 */
export type CreateChatBody = z.infer<typeof createChatBodySchema>;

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
