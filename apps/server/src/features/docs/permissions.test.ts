/** 验证默认协作、共享写入的限制、并发管理冲突以及成员可以重新开放权限。 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { docArgsSchema } from "@minibot/protocol";
import { profitReport } from "@minibot/doc/examples";
import { testDeps } from "#testing/app.ts";
import { useTestDatabase, skipWithoutDatabase } from "#testing/database.ts";
import { bots } from "#core/db/schema/index.ts";
import { dataRepo } from "./data.repository.ts";

describe("团队文档权限", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("另一位 Bot 默认可改，按列限制对所有引用生效，空名单只能由成员解除", async () => {
    const { docs } = await testDeps(t.db);
    const [first, other] = await t.db
      .insert(bots)
      .values([{ name: randomUUID() }, { name: randomUUID() }])
      .returning();
    const editor = first!.id,
      worker = other!.id;
    const { docId } = (await docs.execute(
      editor,
      docArgsSchema.parse({ op: "create", document: profitReport }),
    )) as {
      docId: string;
    };
    const change = (target: string, set: Record<string, number>, version: number) =>
      docs.execute(worker, {
        op: "patch",
        docId: target,
        idempotencyKey: randomUUID(),
        ops: [{ op: "updateRow", datasetId: "ledger", rowId: "m1", set, expectedVersion: version }],
      });
    await change(docId, { cost: 44 }, 1);
    await docs.execute(editor, { op: "promote", docId, datasetId: "ledger", name: "账簿" });
    const [binding] = await dataRepo.bindings(t.db, docId);
    const linked = (await docs.execute(
      worker,
      docArgsSchema.parse({
        op: "create",
        document: {
          title: "副本",
          source: '<Table id="detail" rows="ledger"/>',
          datasets: { ledger: { source: binding!.data.id } },
        },
      }),
    )) as { docId: string };
    const [, ledger] = await docs.permissions(docId);
    assert.equal(ledger?.shared, true);
    const restriction = {
      op: "permissions" as const,
      datasetId: "ledger",
      expected: ledger!.etag,
      access: { fields: { [worker]: ["cost"] } },
    };
    await docs.manage(docId, restriction);
    await assert.rejects(docs.manage(docId, restriction), /已经变更/);
    await assert.rejects(change(linked.docId, { profit: 500 }, 2), /未开放/);
    await change(linked.docId, { cost: 52 }, 2);
    await assert.rejects(
      docs.execute(worker, {
        op: "permissions",
        docId: linked.docId,
        datasetId: "ledger",
        access: {},
      }),
      /部分数据/,
    );
    await docs.manage(docId, { op: "permissions", access: { writers: [] } });
    await assert.rejects(change(docId, { cost: 50 }, 3), /写入权限/);
    await assert.rejects(
      docs.execute(editor, { op: "permissions", docId, access: {} }),
      /写入权限/,
    );
    await docs.manage(docId, { op: "permissions", access: {} });
    await change(docId, { cost: 50 }, 3);
    assert.equal((await docs.open(docId)).snapshot.datasets.ledger!.rows.m1!.values.cost, 50);
  });
});
