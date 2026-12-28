/** 组装团队资料和原文定位信息。标签改动提交后通知所有在线成员。 */
import type { TagLibrary, TagChange } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { fileRef } from "#features/files/files.presenter.ts";
import { readIndex, writeTag } from "./tags.repository.ts";

/** 列表包含尚未添加标签的内容。 */
export function createTagsService(db: Db, events: Events) {
  return {
    async list(): Promise<TagLibrary> {
      const { labels, chats, docs, entries, assignments } = await db.transaction(readIndex, {
        isolationLevel: "repeatable read",
        accessMode: "read only",
      });
      const ids = new Map<string, string[]>();
      for (const link of assignments) {
        const key =
          link.chat !== null
            ? "chat:" + link.chat
            : link.doc !== null
              ? "doc:" + link.doc
              : "file:" + link.file;
        const list = ids.get(key) ?? [];
        list.push(link.tagId);
        ids.set(key, list);
      }
      const channels = new Map(chats.map((chat) => [chat.id, chat]));
      return {
        tags: labels,
        items: [
          ...chats.map(({ id, title, botId }) => ({
            kind: "chat" as const,
            id,
            title,
            ...(botId && { botId }),
            tagIds: ids.get("chat:" + id) ?? [],
          })),
          ...docs.map((doc) => ({
            ...doc,
            kind: "doc" as const,
            tagIds: ids.get("doc:" + doc.id) ?? [],
          })),
          ...entries.map(({ file, delivery, source, chatId, messageId }) => {
            const chat = chatId ? channels.get(chatId) : undefined;
            const author = source ?? chat?.title;
            return {
              kind: "file" as const,
              id: file.id,
              title: file.name,
              file: fileRef(file),
              delivery: delivery !== null,
              tagIds: ids.get("file:" + file.id) ?? [],
              ...(author && { source: author }),
              ...(chat &&
                messageId && {
                  origin: { chatId: chat.id, messageId, ...(chat.botId && { botId: chat.botId }) },
                }),
            };
          }),
        ],
      };
    },
    async change(body: TagChange) {
      await db.transaction((tx) => writeTag(tx, body));
      events.publish({ type: "changed", resource: "tags" });
    },
  };
}
