/** 项目清单只发用于展示和跳转的字段。 */
import type { ProjectItem } from "@minibot/protocol/api";
import type { notes, resources } from "./projects.repository.ts";
/** 保留同类资源的查询顺序。 */
export function presentItems(
  { chats, docs, artifacts }: Awaited<ReturnType<typeof resources>>,
  records: Awaited<ReturnType<typeof notes>> = [],
): ProjectItem[] {
  return [
    ...chats.map((row) => ({ ...row, kind: "chat" as const })),
    ...docs.map((row) => ({ ...row, kind: "doc" as const })),
    ...artifacts.map((row) => ({ ...row, kind: "file" as const })),
    ...records.map(({ id, title, kind, done, createdAt }) => ({
      id,
      title,
      kind,
      done,
      createdAt: createdAt.getTime(),
    })),
  ];
}
