/** 批注按创建时间排列。同一文档的写操作先由服务层锁定文档行。 */
import { and, eq } from "drizzle-orm";
import type { DocComment } from "@minibot/protocol/api";
import type { Executor } from "#core/db/client.ts";
import { users, bots, docComments as table } from "#core/db/schema/index.ts";

const fields = {
  id: table.id,
  anchor: table.anchor,
  resolved: table.resolved,
  messages: table.messages,
};

/** 所有读写都限定到当前文档，避免串用其他文档的批注编号。 */
export const commentRepo = {
  async candidates(db: Executor) {
    const members = await db.select({ id: users.id, name: users.name }).from(users);
    const agents = await db.select({ id: bots.id, name: bots.name }).from(bots);
    return [
      ...members.map((m) => ({ ...m, kind: "members" as const })),
      ...agents.map((b) => ({ ...b, kind: "bots" as const })),
    ];
  },
  list(db: Executor, docId: string) {
    return db
      .select(fields)
      .from(table)
      .where(eq(table.docId, docId))
      .orderBy(table.createdAt, table.id);
  },
  async get(db: Executor, docId: string, id: string) {
    const [row] = await db
      .select(fields)
      .from(table)
      .where(and(eq(table.docId, docId), eq(table.id, id)));
    return row;
  },
  async save(db: Executor, docId: string, thread: DocComment) {
    const { messages, resolved } = thread;
    await db
      .insert(table)
      .values({ docId, ...thread })
      .onConflictDoUpdate({
        target: table.id,
        set: { messages, resolved },
        setWhere: eq(table.docId, docId),
      });
  },
};
