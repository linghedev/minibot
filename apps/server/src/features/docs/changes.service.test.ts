/** 用真实事务验证并发、共享数据传播和增量版本，不使用开发库。 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { launchReport, profitReport } from "@minibot/doc/examples";
import { docArgsSchema } from "@minibot/protocol";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { createEvents } from "#core/ws/events.ts";
import { createChangesService } from "./changes.service.ts";
import { docRepo } from "./docs.repository.ts";
import { dataRepo } from "./data.repository.ts";

const update = (docId: string, rowId: string, key: string, expectedVersion = 1) => ({
  op: "patch" as const,
  docId,
  idempotencyKey: key,
  ops: [
    {
      op: "updateRow" as const,
      datasetId: "tasks",
      rowId,
      expectedVersion,
      set: { status: "done" },
    },
  ],
});

describe("团队文档写入", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  const first = { botId: "first", botName: "小满" },
    second = { botId: "second", botName: "阿拓" };
  const service = () =>
    createChangesService(t.db, createEvents(), { evaluate: async () => {}, wake: async () => {} });

  test("不同 Bot 改两行都能成功，同一行只有一位成功，重试取原回执", async () => {
    const s = service();
    const doc = await s.create(first, launchReport, "created");
    assert.deepEqual(await s.create(first, launchReport, "created"), doc);
    const a = update(doc.docId, "rotate", "a"),
      b = update(doc.docId, "index", "b");
    const [ra, rb] = await Promise.all([s.write(first, a), s.write(second, b)]);
    assert.deepEqual([ra.seq, rb.seq].toSorted(), [2, 3]);
    assert.deepEqual(await s.write(first, a), ra);
    await assert.rejects(s.write(first, { ...b, idempotencyKey: "a" }), /幂等键/);
    const same = await Promise.allSettled([
      s.write(first, update(doc.docId, "verify", "c")),
      s.write(second, update(doc.docId, "verify", "c")),
    ]);
    assert.equal(same.filter((result) => result.status === "fulfilled").length, 1);
    await assert.rejects(
      s.write(second, {
        ...b,
        idempotencyKey: "d",
        ops: [...update(doc.docId, "publish", "e").ops, ...a.ops],
      }),
      /conflict/,
    );
    const snap = await docRepo.snapshot(t.db, await docRepo.get(t.db, doc.docId));
    assert.equal(snap.seq, 4);
    assert.equal(snap.datasets.tasks!.rows.publish!.version, 1);
    assert.equal(
      (await docRepo.log(t.db, doc.docId, 1, 10, true, 0, { datasetId: "tasks", rowId: "rotate" }))
        .length,
      1,
    );
    assert.equal((await docRepo.search(t.db, { q: "交付概览" }, false)).length, 1);
  });
  test("删除后重建不复用版本，撤销只作用于选中的记录", async () => {
    const s = service(),
      { docId } = await s.create(first, launchReport);
    await s.write(first, {
      op: "patch",
      docId,
      idempotencyKey: "delete",
      ops: [{ op: "deleteRow", datasetId: "tasks", rowId: "rotate", expectedVersion: 1 }],
    });
    const replace = await s.write(first, {
      op: "patch",
      docId,
      idempotencyKey: "insert",
      ops: [{ op: "insertRow", datasetId: "tasks", rowId: "rotate", set: { title: "新任务" } }],
    });
    assert.equal(replace.rows.tasks!.rotate, 3);
    await assert.rejects(s.write(first, update(docId, "rotate", "bad")), /conflict/);
    await s.write(first, update(docId, "rotate", "valid", 3));
    await assert.rejects(
      s.write(first, { op: "undo", seq: 3, docId, idempotencyKey: "undo" }),
      /又被修改/,
    );
    const undone = await s.write(second, {
      op: "undo",
      seq: 4,
      docId,
      datasetId: "tasks",
      rowId: "rotate",
      idempotencyKey: "undo2",
    });
    assert.equal(undone.rows.tasks!.rotate, 5);
  });
  test("共享数据集传播一次，单份通知失败仍更新其他引用，历史和汇总保持正确", async (context) => {
    const s = service(),
      { docId } = await s.create(first, profitReport);
    await s.write(first, { op: "promote", datasetId: "ledger", name: "团队流水", docId });
    const [binding] = await dataRepo.bindings(t.db, docId);
    const next = await s.create(second, {
      title: "财务",
      source: '<Table id="grid" rows="data"/>',
      datasets: { data: { source: binding!.data.id } },
    });
    for (const id of [docId, next.docId]) {
      const doc = await docRepo.get(t.db, id);
      await docRepo.publish(t.db, await docRepo.snapshot(t.db, doc), first, "原始快照");
    }
    const patch = docArgsSchema.parse({
      op: "patch",
      docId,
      idempotencyKey: "new",
      ops: [
        {
          op: "updateRow",
          datasetId: "ledger",
          rowId: "m1",
          expectedVersion: 1,
          set: { profit: 40 },
        },
      ],
    });
    if (patch.op !== "patch") assert.fail();
    const wakes: string[] = [];
    const events = createEvents();
    const published = context.mock.method(events, "publish");
    const errors = context.mock.method(console, "error", () => {});
    const linked = createChangesService(t.db, events, {
      evaluate: async () => {},
      wake: async (id) => {
        wakes.push(id);
        if (wakes.length === 1) throw new Error("第一个执行者暂时不可用");
      },
    });
    const ack = await linked.write(first, patch);
    assert.equal(errors.mock.callCount(), 1);
    assert.deepEqual(new Set(wakes), new Set([docId, next.docId]));
    assert.equal(published.mock.callCount(), 2);
    assert.deepEqual(await linked.write(first, patch), ack);
    assert.equal(wakes.length, 2);
    const row = await docRepo.get(t.db, next.docId);
    assert.equal(row.seq, 2);
    assert.equal((await docRepo.snapshot(t.db, row)).datasets.data!.rows.m1!.values.profit, 40);
    assert.equal((await docRepo.snapshot(t.db, row, 1)).datasets.data!.rows.m1!.values.profit, 22);
    assert.equal(
      (await docRepo.snapshot(t.db, await docRepo.get(t.db, docId), 2)).datasets.ledger!.rows.m1!
        .values.profit,
      22,
    );
    const query = { dataset: "ledger", where: { month: "1 月" } };
    const detail = await dataRepo.query(t.db, binding!, { ...query, columns: ["profit"] });
    assert.ok("rows" in detail);
    assert.deepEqual(detail.rows?.[0]?.values, { profit: 40 });
    const total = await dataRepo.query(t.db, binding!, {
      ...query,
      aggregate: "sum",
      field: "profit",
    });
    assert.equal(total.groups?.[0]?.value, 40);
  });
});
