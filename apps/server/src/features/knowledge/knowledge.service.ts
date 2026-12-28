/** 组织团队文档、片段和绑定。只在事务完成后通知其他成员刷新列表。 */
import type { KnowledgeBase, KnowledgeInput } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { AppError } from "#core/errors.ts";
import * as repo from "./knowledge.repository.ts";
import { extract } from "./extract.ts";
import { splitText, termsOf } from "./search.ts";

/** 网页管理和任务派发共用的知识库服务。 */
export type KnowledgeService = ReturnType<typeof createKnowledgeService>;

/** 一个服务实例对应一个团队数据库。 */
export function createKnowledgeService({ db, events }: { db: Db; events: Events }) {
  const changed = () => events.publish({ type: "changed", resource: "knowledge" });
  return {
    async list(): Promise<KnowledgeBase[]> {
      const { libraries, documents, links } = await repo.catalog(db);
      return libraries.map((base) => ({
        ...base,
        botIds: links.filter((link) => link.baseId === base.id).map((link) => link.botId),
        documents: documents
          .filter((doc) => doc.baseId === base.id)
          .map(({ id, name, url, count }) => ({ id, name, url, count })),
      }));
    },
    async create(name: string) {
      const row = await repo.create(db, name);
      changed();
      return row;
    },
    async add(baseId: string, input: KnowledgeInput) {
      const { name, text } = await extract(input);
      const clean = text.replaceAll("\0", "").trim();
      if (!clean) throw new AppError("invalid", "没有可提取的文字，请粘贴正文或上传带文字层的 PDF");
      if (clean.length > 1000000)
        throw new AppError("too-large", "文档内容不能超过 1000000 个字符");
      const parts = splitText(clean);
      const row = await db.transaction((tx) =>
        repo.insert(
          tx,
          baseId,
          name.replaceAll("\0", ""),
          input.kind === "url" ? input.url : null,
          parts,
        ),
      );
      changed();
      return row;
    },
    async read(id: string) {
      const parts = await repo.read(db, id);
      if (!parts.length) throw new AppError("not-found", "没有这份文档");
      return parts;
    },
    async remove(id: string) {
      await repo.remove(db, id);
      changed();
    },
    async bind(id: string, botId: string, bound: boolean) {
      await repo.bind(db, id, botId, bound);
      changed();
    },
    async retrieve(botId: string, query: string) {
      const words = termsOf(query).slice(0, 100);
      return words.length ? repo.search(db, botId, words) : [];
    },
  };
}
