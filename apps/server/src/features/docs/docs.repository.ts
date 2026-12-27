/**
 * 团队文档的结构、归属、发布和增量日志。只有显式打开、发布及结构恢复时组装快照。
 * 普通记录写入按目标行锁定，文档锁用于给提交分配连续序号。
 */
import { and, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { windowable, type Delta, type DocSnapshot } from "@minibot/doc";
import { byBytes, type Executor } from "#core/db/client.ts";
import {
  bots,
  documents,
  docNodes,
  docCommits,
  docPublications,
  docRoutines,
  docBindings,
  docDatasets,
  routines,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";
import { dataRepo } from "./data.repository.ts";

/** 文档主记录不含正文与数据。 */
export type DocumentRecord = typeof documents.$inferSelect;

/** 每次提交保存当时的署名。 */
export type Author = { botId: string; botName: string };

type Filter = {
  q?: string | undefined;
  botId?: string | undefined;
  maintainer?: string | undefined;
  dataset?: string | undefined;
  trash?: boolean | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
};
type Target = {
  nodeId?: string | undefined;
  datasetId?: string | undefined;
  rowId?: string | undefined;
  section?: string | undefined;
  key?: string | undefined;
};
const d = documents,
  n = docNodes,
  c = docCommits,
  p = docPublications;

async function get(db: Executor, id: string, lock = false) {
  const query = db.select().from(d).where(eq(d.id, id));
  const [doc] = await (lock ? query.for("update") : query);
  if (!doc) throw new AppError("not-found", "找不到这份文档");
  return doc;
}
async function nodes(db: Executor, id: string) {
  const list = await db.select({ nodeId: n.nodeId, node: n.node }).from(n).where(eq(n.docId, id));
  return Object.fromEntries(list.map((item) => [item.nodeId, item.node]));
}
async function storeNodes(db: Executor, id: string, delta: Delta["nodes"]) {
  const remove = Object.keys(delta).filter((key) => !delta[key]);
  if (remove.length) await db.delete(n).where(and(eq(n.docId, id), inArray(n.nodeId, remove)));
  const rows = Object.entries(delta).flatMap(([nodeId, node]) =>
    node ? [{ docId: id, nodeId, node }] : [],
  );
  if (rows.length)
    await db
      .insert(n)
      .values(rows)
      .onConflictDoUpdate({ target: [n.docId, n.nodeId], set: { node: sql`excluded.node` } });
}

/** 文档访问只返回调用所需的记录。服务层负责权限及事务。 */
export const docRepo = {
  get,
  nodes,
  storeNodes,
  async unassign(db: Executor, id: string) {
    return db
      .update(d)
      .set({ maintainer: null })
      .where(eq(d.maintainer, id))
      .returning({ id: d.id, seq: d.seq });
  },
  async author(db: Executor, id: string) {
    const [bot] = await db
      .select({ botId: bots.id, botName: bots.name })
      .from(bots)
      .where(eq(bots.id, id));
    return bot;
  },
  async lockAll(db: Executor, ids: string[]) {
    return db.select().from(d).where(inArray(d.id, ids)).orderBy(byBytes(d.id)).for("update");
  },
  async findCreation(db: Executor, key: string) {
    return (await db.select().from(d).where(eq(d.creationKey, key)))[0];
  },
  async insert(db: Executor, row: typeof d.$inferInsert) {
    const [created] = await db.insert(d).values(row).onConflictDoNothing().returning();
    return created;
  },
  async update(db: Executor, id: string, fields: Partial<typeof d.$inferInsert>) {
    const [row] = await db.update(d).set(fields).where(eq(d.id, id)).returning();
    return row!;
  },
  async purge(db: Executor, id: string) {
    await db.delete(docBindings).where(eq(docBindings.docId, id));
    await db.delete(d).where(eq(d.id, id));
  },
  async search(db: Executor, filter: Filter, library: boolean) {
    const { q, maintainer, dataset, botId, trash, limit = 100, offset = 0 } = filter;
    const term = q?.trim().toLowerCase();
    const matches = term
      ? or(
          sql`strpos(lower(${d.manifest}->>'title'),${term})>0`,
          sql`strpos(lower(${d.manifest}->>'summary'),${term})>0`,
          sql`strpos(lower(${d.botName}),${term})>0`,
          sql`exists(select 1 from ${bots} where ${bots.id}=${d.maintainer} and strpos(lower(${bots.name}),${term})>0)`,
          sql`exists(select 1 from ${n} where ${n.docId}=${d.id} and strpos(lower((${n.node}->'props')::text),${term})>0)`,
          sql`exists(select 1 from ${docBindings} where ${docBindings.docId}=${d.id} and strpos(lower(${docBindings.alias}),${term})>0)`,
        )
      : undefined;
    return db
      .select({
        id: d.id,
        title: sql<string>`${d.manifest}->>'title'`,
        summary: sql<string>`${d.manifest}->>'summary'`,
        seq: d.seq,
        botId: d.botId,
        botName: d.botName,
        maintainer: d.maintainer,
        updatedAt: d.updatedAt,
        trashedAt: d.trashedAt,
        deliveredAt: d.deliveredAt,
      })
      .from(d)
      .where(
        and(
          trash ? isNotNull(d.trashedAt) : isNull(d.trashedAt),
          library && !trash ? isNotNull(d.deliveredAt) : undefined,
          botId ? eq(d.botId, botId) : undefined,
          maintainer ? eq(d.maintainer, maintainer) : undefined,
          dataset
            ? sql`exists(select 1 from ${docBindings} join ${docDatasets} on ${docBindings.source}=${docDatasets.id} where ${docBindings.docId}=${d.id} and (${docBindings.alias}=${dataset} or ${docBindings.source}=${dataset} or ${docDatasets.name}=${dataset}))`
            : undefined,
          matches,
        ),
      )
      .orderBy(desc(trash ? d.trashedAt : library ? d.deliveredAt : d.updatedAt), byBytes(d.id))
      .limit(limit)
      .offset(offset);
  },
  async snapshot(
    db: Executor,
    record: DocumentRecord,
    seq?: number,
    mode: "complete" | "windows" | "structure" = "complete",
  ): Promise<DocSnapshot> {
    if (seq !== undefined) {
      const [frozen] = await db
        .select({ snapshot: p.snapshot })
        .from(p)
        .where(and(eq(p.docId, record.id), eq(p.seq, seq)));
      if (!frozen) throw new AppError("not-found", "找不到这个发布版本");
      return frozen.snapshot;
    }
    const sources = await dataRepo.bindings(db, record.id);
    const doc: DocSnapshot = {
      ...record.manifest,
      docId: record.id,
      seq: record.seq,
      nodes: await nodes(db, record.id),
      datasets: Object.fromEntries(
        sources.map(({ alias, data }) => [alias, dataRepo.definition(data)]),
      ),
    };
    if (mode === "structure") return doc;
    const windows = mode === "windows" ? windowable(doc) : undefined;
    for (const { alias, data } of sources)
      doc.datasets[alias] = await dataRepo.read(
        db,
        data,
        undefined,
        windows?.has(alias) ? record.seq : undefined,
      );
    return doc;
  },
  async node(db: Executor, id: string, key: string) {
    const [row] = await db
      .select({ node: n.node })
      .from(n)
      .where(and(eq(n.docId, id), eq(n.nodeId, key)));
    return row?.node;
  },
  async outline(db: Executor, id: string) {
    return db
      .select({
        id: n.nodeId,
        type: sql<string>`${n.node}->>'type'`,
        version: sql<number>`(${n.node}->>'version')::int`,
        slots: sql<Record<string, string[]>>`${n.node}->'slots'`,
        title: sql<
          string | null
        >`coalesce(${n.node}->'props'->>'title',${n.node}->'props'->>'label')`,
      })
      .from(n)
      .where(eq(n.docId, id));
  },
  async save(db: Executor, commit: typeof c.$inferInsert) {
    const { docId, delta, seq } = commit;
    // JSONB 不保留键的原始顺序，单独记下新增记录和变更定义时的列序。
    for (const change of [delta, commit.inverse]) {
      for (const [key, data] of Object.entries(change.datasets ?? {})) {
        if (data) (change.columnOrder ??= {})[key] = Object.keys(data.columns);
      }
    }
    for (const [key, rows] of Object.entries(delta.rows)) {
      const added = Object.keys(rows).filter((id) => rows[id] && !commit.inverse.rows[key]?.[id]);
      if (added.length > 1) (delta.insertOrder ??= {})[key] = added;
    }
    await storeNodes(db, docId, delta.nodes);
    await db
      .update(d)
      .set({ seq, updatedAt: new Date(), ...(delta.manifest && { manifest: delta.manifest }) })
      .where(eq(d.id, docId));
    await db.insert(c).values(commit);
  },
  async byKey(db: Executor, id: string, key: string) {
    return (
      await db
        .select()
        .from(c)
        .where(and(eq(c.docId, id), eq(c.key, key)))
    )[0];
  },
  async bySeq(db: Executor, id: string, seq: number) {
    return (
      await db
        .select()
        .from(c)
        .where(and(eq(c.docId, id), eq(c.seq, seq)))
    )[0];
  },
  async log(
    db: Executor,
    id: string,
    since: number,
    limit: number,
    history = false,
    offset = 0,
    target: Target = {},
    windows: string[] = [],
  ) {
    const { nodeId, datasetId, rowId, section, key } = target;
    const field = (value: typeof c.delta | typeof c.inverse) =>
      key
        ? sql`${value}->'manifest'->(${section}::text)->(${key}::text)`
        : sql`${value}->'manifest'->(${section}::text)`;
    const delta = windows.length
      ? sql<Delta>`jsonb_set(case when ${c.delta} ? 'insertOrder'
         then jsonb_set(${c.delta},'{insertOrder}',(${c.delta}->'insertOrder') - ${sql.param(windows)}::text[])
         else ${c.delta} end,'{rows}',coalesce((
      select jsonb_object_agg(k,case when k=any(${sql.param(windows)}::text[]) then '{}'::jsonb else ${c.delta}->'rows'->k end)
      from jsonb_object_keys(${c.delta}->'rows') as r(k)
    ),'{}'::jsonb))`
      : c.delta;
    return db
      .select({
        seq: c.seq,
        delta,
        botId: c.botId,
        botName: c.botName,
        createdAt: c.createdAt,
      })
      .from(c)
      .where(
        and(
          eq(c.docId, id),
          gt(c.seq, since),
          section ? sql`${field(c.delta)} is distinct from ${field(c.inverse)}` : undefined,
          nodeId ? sql`(${c.delta}->'nodes') ? ${nodeId}` : undefined,
          datasetId
            ? rowId
              ? sql`(${c.delta}->'rows'->(${datasetId}::text)) ? ${rowId}`
              : sql`(${c.delta}->'rows') ? ${datasetId}`
            : undefined,
        ),
      )
      .orderBy(history ? desc(c.seq) : c.seq)
      .limit(limit)
      .offset(offset);
  },
  async publications(db: Executor, id: string, seq?: number) {
    return db
      .select({ seq: p.seq, botName: p.botName, summary: p.summary, createdAt: p.createdAt })
      .from(p)
      .where(and(eq(p.docId, id), seq === undefined ? undefined : eq(p.seq, seq)))
      .orderBy(desc(p.seq));
  },
  async publish(db: Executor, doc: DocSnapshot, author: Author, summary: string) {
    await db
      .insert(p)
      .values({ docId: doc.docId, seq: doc.seq, snapshot: doc, ...author, summary })
      .onConflictDoNothing();
  },
  async routine(db: Executor, routineId: string) {
    const [row] = await db
      .select({
        docId: docRoutines.docId,
        found: d.id,
        trashedAt: d.trashedAt,
        title: sql<string>`${d.manifest}->>'title'`,
      })
      .from(docRoutines)
      .leftJoin(d, eq(docRoutines.docId, d.id))
      .where(eq(docRoutines.routineId, routineId));
    return row;
  },
  async bindRoutine(db: Executor, docId: string, routineId: string, botId: string, detach = false) {
    const [routine] = await db
      .select({ id: routines.id })
      .from(routines)
      .where(and(eq(routines.id, routineId), eq(routines.botId, botId)))
      .for("update");
    if (!routine) throw new AppError("not-found", "找不到当前 Bot 的例行任务");
    const [before] = await db
      .select({ id: docRoutines.docId })
      .from(docRoutines)
      .where(eq(docRoutines.routineId, routineId));
    if (detach ? before?.id !== docId : before?.id === docId) return false;
    if (detach)
      await db
        .delete(docRoutines)
        .where(and(eq(docRoutines.docId, docId), eq(docRoutines.routineId, routineId)));
    else
      await db
        .insert(docRoutines)
        .values({ docId, routineId })
        .onConflictDoUpdate({ target: docRoutines.routineId, set: { docId } });
    // 绑定关系决定派发时追加的指令和维护目标，必须在同一事务内使原设备授权失效。
    await db
      .update(routines)
      .set({ revision: sql`${routines.revision}+1` })
      .where(eq(routines.id, routineId));
    return true;
  },
};
