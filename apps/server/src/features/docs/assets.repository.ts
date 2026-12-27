/**
 * 注册表按种类、名称和精确版本寻址。正文与组件源码只在显式读取一个版本时返回。
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { docAssets as a } from "#core/db/schema/index.ts";

type Kind = (typeof a.$inferSelect)["kind"];
const match = (kind: Kind, name: string, version: string) =>
  and(eq(a.kind, kind), eq(a.name, name), eq(a.version, version));

/** 发布一个版本后不能覆盖；停用与恢复都保留该版本。 */
export const assetRepo = {
  async register(db: Executor, asset: typeof a.$inferInsert) {
    return (
      await db.insert(a).values(asset).onConflictDoNothing().returning({ digest: a.digest })
    )[0];
  },
  async setDisabled(db: Executor, kind: Kind, name: string, version: string, disabled: boolean) {
    return (
      await db
        .update(a)
        .set({ disabled })
        .where(match(kind, name, version))
        .returning({ name: a.name })
    )[0];
  },
  async find(db: Executor, kind: Kind, name: string, version: string) {
    return (
      await db
        .select()
        .from(a)
        .where(match(kind, name, version))
    )[0];
  },
  async disabled(db: Executor, digests: string[]) {
    if (!digests.length) return [];
    return (
      await db
        .select({ digest: a.digest })
        .from(a)
        .where(and(eq(a.disabled, true), eq(a.kind, "component"), inArray(a.digest, digests)))
    ).map((row) => row.digest);
  },
  async catalog(
    db: Executor,
    filter: { kind?: Kind | undefined; name?: string | undefined; limit: number; offset: number },
  ) {
    return db
      .select({
        kind: a.kind,
        name: a.name,
        version: a.version,
        botName: a.botName,
        notes: a.notes,
        parameters: a.parameters,
        disabled: a.disabled,
        digest: a.digest,
        createdAt: a.createdAt,
      })
      .from(a)
      .where(
        and(
          filter.kind ? eq(a.kind, filter.kind) : undefined,
          filter.name ? eq(a.name, filter.name) : undefined,
        ),
      )
      .orderBy(desc(a.createdAt))
      .limit(filter.limit)
      .offset(filter.offset);
  },
};
