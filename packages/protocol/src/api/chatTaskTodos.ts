/** 团队待办的草稿与编辑共用字段。执行结果由服务端根据关联任务填写。 */
import { z } from "zod";

const fields = z.object({
  title: z.string().trim().min(1, "请填写事项").max(500, "事项不能超过 500 字"),
  ownerId: z.string().min(1).nullable(),
  due: z.iso.date("截止日期无效").nullable(),
});
/** 每条草稿独立指回产生它的消息，同一批一起保存。 */
export const createChatTaskTodosSchema = z.object({
  items: z
    .array(fields.extend({ messageId: z.string().min(1) }))
    .min(1, "至少保留一条待办")
    .max(50, "一次最多保存 50 条待办"),
});
/** 生成后可逐条修改的内容。 */
export type ChatTaskTodoDraft = z.infer<typeof createChatTaskTodosSchema>["items"][number];
/** 手动填写的结果只接受网页链接。 */
export const editChatTaskTodoSchema = fields.extend({
  status: z.enum(["pending", "doing", "done"]),
  link: z.url({ protocol: /^https?$/, error: "请填写完整的 HTTP 或 HTTPS 链接" }).nullable(),
});
/** 编辑时不改来源和执行记录。 */
export type ChatTaskTodoEdit = z.infer<typeof editChatTaskTodoSchema>;
/** 执行时由服务端查找目标 Bot 的对话。 */
export const executeChatTaskTodoSchema = z.object({ botId: z.string().min(1) });
/** 原对话被删除后仍保留待办和已保存的结果。 */
export type ChatTaskTodo = ChatTaskTodoEdit & {
  id: string;
  messageId: string | null;
  chatId: string | null;
  sourceBotId: string | null;
  botId: string | null;
  replyId: string | null;
  running: boolean;
  result: string | null;
};
/** 登录成员共享的待办接口。 */
export type ChatTaskTodoApi = {
  "GET /api/chat-todos": { response: ChatTaskTodo[] };
  "POST /api/chat-todos": { body: { items: ChatTaskTodoDraft[] }; response: { ok: true } };
  "PATCH /api/chat-todos/:id": { body: ChatTaskTodoEdit; response: { ok: true } };
  "POST /api/chat-todos/:id/execute": {
    body: z.infer<typeof executeChatTaskTodoSchema>;
    response: { ok: true };
  };
};
