/**
 * 加锁、检查前提、应用写集并给共享数据的每个订阅文档各记一次提交。
 * 写入、回执和反向变更同事务持久化。只有成功提交后才向在线阅读器发提示。
 */
import { randomUUID } from "node:crypto";
import {
  applyDelta,
  compileDoc,
  diffDocs,
  DOC_ARCHIVE_MAX_BYTES,
  isRowOp,
  loadSnapshot,
  manifestOf,
  planPatch,
  planRows,
  type Dataset,
  type Delta,
  type DocSnapshot,
  type DocInput,
} from "@minibot/doc";
import type { ApiBody } from "@minibot/protocol/api";
import type { DocArgs } from "@minibot/protocol";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { docRepo, type DocumentRecord, type Author } from "./docs.repository.ts";
import { historyRepo } from "./history.repository.ts";
import { undoDelta, publishedDelta, checkDefinitions } from "./versions.ts";
import { dataRepo, type Binding } from "./data.repository.ts";
import { describe, describeDraft, patchReceipt } from "./docs.presenter.ts";
import {
  active,
  bound,
  canWrite,
  canManageData,
  canEditRows,
  digest,
  validate,
} from "./validation.ts";

type Patch =
  | (ApiBody<"POST /api/docs/:id/canvas"> & { op: "canvas"; docId: string })
  | Extract<DocArgs, { op: "patch" | "undo" | "bind" | "promote" }>
  | (Extract<DocArgs, { op: "restoreVersion" }> & { localOnly?: true });
type ExternalPlan = {
  op: "asset";
  docId: string;
  expectedSeq: number;
  idempotencyKey: string;
  delta: Delta;
};
type Change = { id: string; seq: number };
type Plan = { delta: Delta; inverse: Delta };

async function restorePlan(
  tx: Executor,
  doc: DocSnapshot,
  args: Extract<Patch, { op: "undo" | "restoreVersion" }> | ExternalPlan,
) {
  let delta: Delta;
  if (args.op === "asset") delta = args.delta;
  else if (args.op === "undo") {
    const original = await docRepo.bySeq(tx, doc.docId, args.seq);
    if (!original) throw new AppError("not-found", "没有该提交");
    delta = undoDelta(doc, original.delta, original.inverse, args);
  } else {
    const record = await docRepo.get(tx, doc.docId);
    const published = await historyRepo.snapshot(tx, record, args.seq);
    delta = publishedDelta(doc, published, args);
  }
  checkDefinitions(doc, delta);
  const next = validate(() => loadSnapshot(applyDelta(doc, delta)));
  return { delta, inverse: diffDocs(next, doc) };
}

/** 新建文档时解析共享数据集。不存在或属于某份文档私有的数据不能直接引用。 */
export async function sharedSources(db: Executor, ids: string[]) {
  const result: Record<string, Dataset> = {};
  if (!ids.length) return result;
  if (new Set(ids).size !== ids.length)
    throw new AppError("invalid", "同一份文档只能绑定同一个数据源一次");
  for (const data of await dataRepo.lock(db, ids)) {
    if (data.owner !== null) continue;
    result[data.id] = await dataRepo.read(db, data);
  }
  if (Object.keys(result).length !== ids.length)
    throw new AppError("not-found", "找不到共享数据集");
  return result;
}

/** 在事务内固定共享数据的内容。导出独立文件时只编译，不登记新文档或触发规则。 */
export async function prepareDraft(tx: Executor, input: DocInput | DocSnapshot, docId: string) {
  const ids = Object.values(input.datasets ?? {}).flatMap((v) => (v.source ? [v.source] : []));
  const sources = await sharedSources(tx, ids);
  const doc =
    "source" in input
      ? validate(() => compileDoc(input, docId, sources))
      : validate(() => loadSnapshot({ ...input, docId, seq: 1 }));
  for (const node of Object.values(doc.nodes)) node.version = 1;
  for (const [name, data] of Object.entries(doc.datasets)) {
    if (data.source) doc.datasets[name] = sources[data.source]!;
    else for (const item of Object.values(data.rows)) item.version = 1;
  }
  return doc;
}

async function makePlan(
  tx: Executor,
  row: DocumentRecord,
  args: Patch | ExternalPlan,
  bindings: Binding[],
  botId: string,
) {
  if ("expectedSeq" in args && args.expectedSeq !== undefined && args.expectedSeq !== row.seq)
    throw new AppError("conflict", `文档当前版本 ${row.seq}，请核对结构变化`);
  if (args.op === "canvas") {
    const doc = await docRepo.snapshot(tx, row, undefined, "structure");
    const { nodeId, version, text, idempotencyKey } = args;
    if (nodeId && doc.nodes[nodeId]?.type !== "Markdown")
      throw new AppError("conflict", "正文已移除或改为其他组件");
    const plan = validate(() =>
      planPatch(
        doc,
        nodeId
          ? {
              idempotencyKey,
              ops: [{ op: "updateNode", nodeId, expectedVersion: version, set: { text } }],
            }
          : {
              idempotencyKey,
              expectedSeq: version,
              ops: [{ op: "insert", slot: "default", source: text }],
            },
      ),
    );
    if (Object.values(plan.delta.nodes).some((node) => node?.type !== "Markdown"))
      throw new AppError("invalid", "只能插入 Markdown 正文");
    return { delta: plan.delta, inverse: plan.inverse };
  }
  if (args.op === "patch" && args.ops.every(isRowOp)) {
    const datasets: Record<string, Dataset> = {};
    for (const { alias, data } of bindings) {
      const ids = args.ops
        .filter(isRowOp)
        .filter((op) => op.datasetId === alias)
        .map((op) => op.rowId);
      if (ids.length) datasets[alias] = await dataRepo.read(tx, data, ids);
    }
    return validate(() => planRows(datasets, args.ops));
  }
  const structure =
    args.op === "patch" && args.ops.every((op) => !isRowOp(op) && op.op !== "dataset");
  const doc = await docRepo.snapshot(tx, row, undefined, structure ? "structure" : "complete");
  if (args.op === "patch") {
    const { idempotencyKey, expectedSeq, ops } = args;
    return validate(() => planPatch(doc, { idempotencyKey, expectedSeq, ops }));
  }
  if (args.op === "bind" || args.op === "promote") {
    const alias = args.datasetId,
      existing = bindings.find((item) => item.alias === alias);
    const next = { ...doc, datasets: { ...doc.datasets } };
    if (args.op === "promote") {
      if (!existing || !existing.data.owner) throw new AppError("invalid", "请指定一个本地数据集");
      canManageData(existing.data.access, botId);
      await dataRepo.update(tx, existing.data.id, { owner: null, name: args.name });
      next.datasets[alias] = { ...doc.datasets[alias]!, source: existing.data.id };
    } else {
      if (existing || bindings.some((item) => item.data.id === args.source))
        throw new AppError("conflict", "数据集已绑定，请使用新的别名或数据源");
      const shared = await sharedSources(tx, [args.source]);
      next.datasets[alias] = shared[args.source]!;
      await dataRepo.attach(tx, row.id, alias, args.source);
    }
    validate(() => loadSnapshot(next));
    return { delta: diffDocs(doc, next), inverse: diffDocs(next, doc) };
  }
  return restorePlan(tx, doc, args);
}

async function persistData(
  tx: Executor,
  docId: string,
  author: Author,
  plan: Plan,
  bindings: Binding[],
) {
  const { delta, inverse } = plan;
  const byName = new Map(bindings.map((item) => [item.alias, item.data]));
  for (const [name, definition] of Object.entries(delta.datasets ?? {})) {
    const current = byName.get(name);
    if (current) canManageData(current.access, author.botId);
    if (!definition) {
      if (!current || current.owner !== docId)
        throw new AppError("invalid", "不能从此处删除共享数据源");
      await dataRepo.remove(tx, docId, name, current.id);
    } else if (current) {
      await dataRepo.update(tx, current.id, { columns: definition.columns });
    } else await dataRepo.create(tx, docId, name, { ...definition, rows: {} });
  }
  const propagated = new Map<string, Plan>();
  for (const [name, rows] of Object.entries(delta.rows)) {
    const data = byName.get(name) ?? (await dataRepo.bindings(tx, docId, [name]))[0]?.data;
    if (!data) throw new AppError("not-found", "缺少目标数据集");
    const old = inverse.rows[name] ?? {};
    canEditRows(data.access, author.botId, rows, old);
    const created = Object.keys(rows).filter((id) => !old[id] && rows[id]);
    if (created.length)
      for (const slot of await dataRepo.records(tx, data.id, created)) {
        if (slot.values) throw new AppError("conflict", "记录已存在");
        rows[slot.rowId]!.version = slot.version + 1;
      }
    await dataRepo.store(tx, data.id, rows);
    if (data.owner === null) {
      for (const link of await dataRepo.links(tx, [data.id])) {
        if (link.docId === docId) continue;
        const next: Plan = propagated.get(link.docId) ?? {
          delta: { nodes: {}, rows: {} },
          inverse: { nodes: {}, rows: {} },
        };
        next.delta.rows[link.alias] = rows;
        next.inverse.rows[link.alias] = old;
        propagated.set(link.docId, next);
      }
    }
  }
  return propagated;
}

/** 规则状态和等待中的动作按相同的提交位置核对。真正的投递只能在提交后调用。 */
export type ChangeHooks = {
  evaluate: (
    tx: Executor,
    record: DocumentRecord,
    fromRun?: string,
    plan?: Plan,
    restoring?: boolean,
  ) => Promise<void>;
  wake: (id: string) => Promise<void>;
};

/** 文档写入入口。结构与数据可一同提交，单行操作不会加载整棵树。 */
export function createChangesService(db: Db, events: Events, hooks: ChangeHooks) {
  async function notify(changes: Change[], restoring = false) {
    for (const { id, seq } of changes) {
      events.publish({ type: "doc.changed", docId: id, seq });
      if (restoring) continue;
      try {
        await hooks.wake(id);
      } catch (error) {
        // 数据已经提交。下一次变更或重启可继续领取尚未派发的请求，其他引用同一数据的文档仍需通知。
        console.error("文档提交后检查待处理请求失败", id, error);
      }
    }
  }
  async function check(input: DocInput) {
    return db.transaction(async (tx) => {
      const draft = await prepareDraft(tx, input, randomUUID());
      bound(draft);
      return { valid: true, saved: false, ...describeDraft(draft) };
    });
  }
  async function create(
    author: Author,
    input: DocInput | DocSnapshot,
    key?: string,
    delivered = false,
  ) {
    const creationKey = key ? digest([author.botId, key]) : null;
    const creationHash = key ? digest(input) : null;
    const result = await db.transaction(async (tx) => {
      const docId = randomUUID();
      const doc = await prepareDraft(tx, input, docId);
      // 资料库导入与 .mdoc 的体积上限一致，在线工具仍按单次写入限制处理。
      bound(doc, delivered ? DOC_ARCHIVE_MAX_BYTES : undefined);
      const row = await docRepo.insert(tx, {
        ...author,
        id: docId,
        seq: 1,
        maintainer: delivered ? null : author.botId,
        manifest: manifestOf(doc),
        deliveredAt: delivered ? new Date() : null,
        creationKey,
        creationHash,
      });
      if (!row) {
        const existing = creationKey && (await docRepo.findCreation(tx, creationKey));
        if (!existing || existing.creationHash !== creationHash)
          throw new AppError("conflict", "创建键已用于另一份文档");
        return { info: { ...describe(doc), docId: existing.id }, created: false };
      }
      await historyRepo.start(tx, row, doc);
      await docRepo.storeNodes(tx, docId, doc.nodes);
      for (const [alias, data] of Object.entries(doc.datasets))
        await dataRepo.create(tx, docId, alias, data);
      await hooks.evaluate(tx, row);
      return { info: describe(doc), created: true };
    });
    if (result.created) await notify([{ id: result.info.docId, seq: 1 }]);
    if (delivered) events.publish({ type: "changed", resource: "deliverables" });
    return result.info;
  }

  async function write(
    author: Author,
    args: Patch | ExternalPlan,
    runId?: string,
    approve?: (tx: Executor, seq: number) => Promise<void>,
  ) {
    const { docId } = args;
    const hash = digest(args);
    const key = digest([author.botId, "idempotencyKey" in args ? args.idempotencyKey : hash]);
    const changes: Change[] = [];
    const result = await db.transaction(async (tx) => {
      const aliases =
        args.op === "patch" && args.ops.every(isRowOp)
          ? args.ops.filter(isRowOp).map((op) => op.datasetId)
          : undefined;
      const initial = await dataRepo.bindings(tx, docId, aliases);
      const ids = initial.map((item) => item.data.id);
      if (args.op === "bind") ids.push(args.source);
      const locked = await dataRepo.lock(tx, ids);
      const linked = await dataRepo.links(
        tx,
        locked.filter((item) => item.owner === null).map((item) => item.id),
      );
      const records = await docRepo.lockAll(tx, [docId, ...linked.map((item) => item.docId)]);
      const row = records.find((item) => item.id === docId);
      if (!row) throw new AppError("not-found", "找不到这份文档");
      active(row);
      canWrite(row.access, author.botId);
      await approve?.(tx, row.seq);
      const original = await docRepo.byKey(tx, docId, key);
      if (original) {
        if (original.digest !== hash) throw new AppError("conflict", "幂等键已用于不同操作");
        return patchReceipt(docId, original.seq, original.delta);
      }
      const bindings = await dataRepo.bindings(tx, docId, aliases);
      if (bindings.some((item) => !ids.includes(item.data.id)))
        throw new AppError("conflict", "数据绑定已变化，请重试");
      const plan = await makePlan(tx, row, args, bindings, author.botId);
      bound(plan);
      if (
        !plan.delta.manifest &&
        !plan.delta.datasets &&
        !Object.keys(plan.delta.nodes).length &&
        !Object.keys(plan.delta.rows).length
      )
        throw new AppError("invalid", "没有需要提交的改动");
      const propagate =
        args.op === "promote" || args.op === "bind"
          ? new Map<string, Plan>()
          : await persistData(tx, docId, author, plan, bindings);
      propagate.set(docId, plan);
      for (const [id, { delta, inverse }] of propagate) {
        const target = records.find((item) => item.id === id);
        if (!target) throw new AppError("conflict", "共享关系已变化，请重试");
        const seq = target.seq + 1;
        await docRepo.save(tx, {
          docId: id,
          seq,
          delta,
          inverse,
          ...author,
          digest: hash,
          key: id === docId ? key : digest([docId, key]),
        });
        if (!target.trashedAt) {
          await hooks.evaluate(
            tx,
            { ...target, seq, manifest: delta.manifest ?? target.manifest },
            runId,
            { delta, inverse },
            args.op === "restoreVersion",
          );
          changes.push({ id, seq });
        }
      }
      return patchReceipt(docId, row.seq + 1, plan.delta);
    });
    await notify(changes, args.op === "restoreVersion");
    return result;
  }
  return { check, create, write };
}

/** 只有持有旧文档版本的迁移预览才能应用到该文档。 */
export type ChangesService = ReturnType<typeof createChangesService>;
