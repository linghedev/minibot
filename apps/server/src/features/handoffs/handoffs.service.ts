/** 成员确认后才写入快照。旧版本不能覆盖别人刚发布的内容。 */
import { randomUUID } from "node:crypto";
import type { Handoff, PublishHandoff } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { appendVersion, latestVersions, listHandoffs } from "./handoffs.repository.ts";

const conflict = () => new AppError("conflict", "已有新版本，请复制你的修改，刷新页面后再更新");

function present({
  content,
  createdAt,
  ...row
}: Awaited<ReturnType<typeof latestVersions>>[number]): Handoff {
  return { ...content, ...row, createdAt: createdAt.getTime() };
}

/** 每次更新使用同一编号，保留所有已发布版本。 */
export function createHandoffsService(db: Db) {
  return {
    async list() {
      return (await listHandoffs(db)).map((row) => ({
        ...row,
        createdAt: row.createdAt.getTime(),
      }));
    },
    async read(id: string) {
      const rows = await latestVersions(db, id);
      if (!rows.length) throw new AppError("not-found", "找不到这份交接包");
      return rows.map(present);
    },
    async publish({ base, ...content }: PublishHandoff, publisher: string) {
      const id = base?.id ?? randomUUID();
      if (base && (await latestVersions(db, id))[0]?.version !== base.version) throw conflict();
      const [row] = await appendVersion(db, {
        id,
        version: (base?.version ?? 0) + 1,
        content,
        publisher,
      });
      if (!row) throw conflict();
      return present(row);
    },
  };
}
