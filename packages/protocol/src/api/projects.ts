/** 项目空间的成员列表、团队资源归属和项目记录。 */
import { z } from "zod";
import { textField } from "./fields.ts";

const id = z.string().uuid("请选择有效的项目或内容");
const resource = z.enum(["chat", "doc", "file"]);
const note = z.enum(["todo", "decision"]);

/** 颜色对应网页的六个头像色。 */
export const newProjectSchema = z.object({
  name: textField("项目名称", { max: 40 }),
  color: z.int().min(1).max(6),
});
/** 移动时必须带上原归属，避免覆盖其他成员刚做的调整。 */
export const projectChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("archive"), archived: z.boolean() }),
  z.object({ action: z.literal("invite"), userId: id }),
  z.object({ action: z.literal("note"), kind: note, title: textField("内容", { max: 500 }) }),
  z.object({ action: z.literal("done"), id, done: z.boolean() }),
  z.object({ action: z.literal("add"), kind: resource, id }),
  z.object({ action: z.literal("move"), kind: z.union([resource, note]), id, to: id.nullable() }),
]);
/** 新建项目的输入。 */
export type NewProject = z.infer<typeof newProjectSchema>;
/** 单次修改项目的输入。 */
export type ProjectChange = z.infer<typeof projectChangeSchema>;
/** 仅列出当前成员参加的项目。 */
export type Project = NewProject & { id: string; archived: boolean };
/** 对话按有没有 Bot 编号区分单聊和群聊。 */
export type ProjectItem = { id: string; title: string } & (
  | { kind: "chat"; botId: string | null; running: boolean }
  | { kind: "doc"; summary: string }
  | { kind: "file"; fileId: string; note: string | null }
  | { kind: "todo" | "decision"; done: boolean; createdAt: number }
);
/** 可添加的内容只含尚未归入项目的团队资源。 */
export type ProjectDetail = { members: string[]; items: ProjectItem[]; available: ProjectItem[] };
