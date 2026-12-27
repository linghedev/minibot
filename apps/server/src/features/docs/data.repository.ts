/**
 * 数据集拥有独立身份。写前按源 ID 排序加锁，再锁引用它的文档，避免两个方向同时写入时互相等待。
 * 查询和更新走记录表，删除行保留版本以免相同 ID 被重用时旧请求生效。
 */
import { and, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Columns, DataQuery, Dataset, DocRow, Values } from "@minibot/doc";
import { byBytes, type Executor } from "#core/db/client.ts";
import { docBindings, docDatasets, docRows } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

const b = docBindings,
  d = docDatasets,
  r = docRows;

/** 绑定信息按文档内别名组织，只有团队源可通过外部 ID 新建引用。 */
export type Binding = { alias: string; data: typeof d.$inferSelect };

async function bindings(db: Executor, docId: string, aliases?: string[]) {
  return db
    .select({ alias: b.alias, data: d })
    .from(b)
    .innerJoin(d, eq(d.id, b.source))
    .where(and(eq(b.docId, docId), aliases ? inArray(b.alias, aliases) : undefined));
}

async function records(db: Executor, source: string, ids?: string[]) {
  return db
    .select({ rowId: r.rowId, version: r.version, values: r.values })
    .from(r)
    .where(and(eq(r.source, source), ids ? inArray(r.rowId, ids) : isNotNull(r.values)))
    .orderBy(r.position);
}

function definition(data: Binding["data"]): Dataset {
  return { columns: data.columns, rows: {}, ...(data.owner === null && { source: data.id }) };
}

async function read(
  db: Executor,
  data: Binding["data"],
  ids?: string[],
  window?: number,
): Promise<Dataset> {
  if (window !== undefined) {
    const [overflow] = await db
      .select({ id: r.rowId })
      .from(r)
      .where(and(eq(r.source, data.id), isNotNull(r.values)))
      .limit(1)
      .offset(200);
    if (overflow) return { ...definition(data), window };
  }
  const rows: Dataset["rows"] = {};
  for (const row of await records(db, data.id, ids))
    if (row.values) rows[row.rowId] = { values: row.values, version: row.version };
  return { ...definition(data), rows };
}

async function store(db: Executor, source: string, rows: Record<string, DocRow | null>) {
  const entries = Object.entries(rows);
  for (let start = 0; start < entries.length; start += 500) {
    const batch = entries.slice(start, start + 500).map(([rowId, row]) => ({
      source,
      rowId,
      version: row?.version ?? 1,
      values: row?.values ?? null,
    }));
    await db
      .insert(r)
      .values(batch)
      .onConflictDoUpdate({
        target: [r.source, r.rowId],
        set: {
          version: sql`case when excluded.values is null then ${r.version}+1 else excluded.version end`,
          values: sql`excluded.values`,
          position: sql`case when ${r.values} is null then excluded.position else ${r.position} end`,
        },
      });
  }
}

async function attach(db: Executor, docId: string, alias: string, source: string) {
  await db.insert(b).values({ docId, alias, source });
}

/** 一次查询只取相关数据集、记录或聚合窗口。 */
export const dataRepo = {
  bindings,
  async identities(db: Executor, id: string) {
    return Object.fromEntries((await bindings(db, id)).map(({ alias, data }) => [alias, data.id]));
  },
  definition,
  read,
  store,
  records,
  attach,
  async lock(db: Executor, ids: string[]) {
    if (!ids.length) return [];
    return db.select().from(d).where(inArray(d.id, ids)).orderBy(byBytes(d.id)).for("update");
  },
  async links(db: Executor, sources: string[]) {
    if (!sources.length) return [];
    return db.select().from(b).where(inArray(b.source, sources));
  },
  async create(db: Executor, docId: string, alias: string, data: Dataset) {
    let source = data.source;
    if (!source) {
      const [result] = await db
        .insert(d)
        .values({ name: alias, columns: data.columns, owner: docId })
        .returning({ id: d.id });
      source = result!.id;
      await store(db, source, data.rows);
    }
    await attach(db, docId, alias, source);
    return source;
  },
  async remove(db: Executor, docId: string, alias: string, source: string) {
    await db.delete(b).where(and(eq(b.docId, docId), eq(b.alias, alias)));
    await db.delete(d).where(and(eq(d.owner, docId), eq(d.id, source)));
  },
  async update(db: Executor, id: string, set: Partial<typeof d.$inferInsert>) {
    await db
      .update(d)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(d.id, id));
  },
  async search(db: Executor, q: string | undefined, limit: number, offset: number) {
    return db
      .select({ id: d.id, name: d.name, columns: d.columns, updatedAt: d.updatedAt })
      .from(d)
      .where(
        and(isNull(d.owner), q ? sql`strpos(lower(${d.name}),${q.toLowerCase()})>0` : undefined),
      )
      .orderBy(byBytes(d.name), byBytes(d.id))
      .limit(limit)
      .offset(offset);
  },
  async query(db: Executor, binding: Binding, query: DataQuery, other?: Binding) {
    const { columns, where, join, field, group, sort, aggregate, offset = 0, limit = 50 } = query;
    const shape: Columns = { ...binding.data.columns };
    if (join) {
      if (
        !other?.data.columns[join.field] ||
        !shape[join.on] ||
        shape[join.as] ||
        join.as === "_id"
      )
        throw new AppError("invalid", "关联列无效");
      shape[join.as] = other.data.columns[join.field]!;
    }
    const requested = columns ?? Object.keys(shape);
    for (const key of [...requested, ...Object.keys(where ?? {}), field, group, sort])
      if (key && !shape[key] && key !== "_id") throw new AppError("invalid", `数据集没有列 ${key}`);
    function col(key: string): SQL {
      if (key === "_id") return sql`to_jsonb(${r.rowId})`;
      if (join && key === join.as)
        return sql`(select linked.values->(${join.field}::text) from doc_rows linked where linked.source=${other!.data.id} and linked.row_id=${r.values}->>(${join.on}::text))`;
      return sql`${r.values}->(${key}::text)`;
    }
    const filters = Object.entries(where ?? {}).map(
      ([key, value]) => sql`coalesce(${col(key)},'null'::jsonb)=${JSON.stringify(value)}::jsonb`,
    );
    const match = query.search
      ? or(
          ...requested.map(
            (key) => sql`strpos(lower(${col(key)} #>> '{}'),lower(${query.search}::text))>0`,
          ),
        )
      : undefined;
    const cond = and(eq(r.source, binding.data.id), isNotNull(r.values), ...filters, match);
    if (aggregate) {
      if (aggregate !== "count" && (!field || shape[field] !== "number"))
        throw new AppError("invalid", "数值汇总需要数字列");
      const value =
        aggregate === "count"
          ? sql<number>`count(*)::int`
          : sql<number | null>`${sql.raw(aggregate)}((${col(field!)} #>> '{}')::numeric)::float8`;
      const key = group ? col(group) : sql`null::jsonb`;
      const stmt = db
        .select({ key, value, total: sql<number>`count(*) over()::int` })
        .from(r)
        .where(cond);
      const result = await (group ? stmt.groupBy(sql`1`).orderBy(sql`1`) : stmt)
        .limit(limit)
        .offset(offset);
      return {
        total: result[0]?.total ?? 0,
        groups: result.map((item) => ({
          key: item.key,
          value: aggregate === "sum" ? (item.value ?? 0) : item.value,
        })),
      };
    }
    const order = sort ? sql`${col(sort)} ${query.descending ? sql`desc` : sql`asc`}` : r.position;
    const fields = requested.map((key) => sql`${key}::text,${col(key)}`);
    // PostgreSQL 单个函数最多接受 100 个参数，每一列占两个。
    const fragments: SQL[] = [];
    for (let index = 0; index < fields.length; index += 50)
      fragments.push(sql`jsonb_build_object(${sql.join(fields.slice(index, index + 50), sql`,`)})`);
    const projection =
      columns || join
        ? fragments.length
          ? sql<Values>`${sql.join(fragments, sql` || `)}`
          : sql<Values>`'{}'::jsonb`
        : sql<Values>`${r.values}`;
    const [count] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(r)
      .where(cond);
    const total = count!.total;
    const rows = await db
      .select({ id: r.rowId, version: r.version, values: projection })
      .from(r)
      .where(cond)
      .orderBy(order, r.position)
      .limit(limit)
      .offset(offset);
    return { rows, total, ...(offset + limit < total && { next: offset + limit }) };
  },
};
