/** 在线表格按页查询，局部写入只发失效提示；导出与公式仍使用完整快照。 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { applyDelta, portableDoc, windowable, type TablePage } from "@minibot/doc";
import { docArgsSchema } from "@minibot/protocol";
import type { DocPage, DocUpdates } from "@minibot/protocol/api";
import { bots } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("分页读取", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("千行表不下发明细，按列筛选和排序，更新后分页查询返回新版本", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    await web.post("/api/setup", {
      name: "成员",
      email: "member@example.com",
      password: "testsecret1",
    });
    const [author] = await t.db.insert(bots).values({ name: randomUUID() }).returning();
    const execute = (args: unknown) => deps.docs.execute(author!.id, docArgsSchema.parse(args));
    const rows = Object.fromEntries(
      Array.from({ length: 1100 }, (_, i) => [
        "r" + i,
        { city: i % 2 ? "上海" : "北京", price: i, product: "Box-" + i, internal: "隐藏字段" },
      ]),
    );
    const { docId } = (await execute({
      op: "create",
      document: {
        title: "订单",
        source: '<Table id="inventory" rows="orders" columns="product,price"/>',
        datasets: { orders: { rows } },
      },
    })) as { docId: string };
    const url = "/api/docs/" + docId;
    const first = await web.get<DocPage>(url + "?windows=1");
    assert.equal(first.status, 200);
    const doc = first.body.snapshot;
    assert.equal(doc.datasets.orders!.window, 1);
    assert.deepEqual(doc.datasets.orders!.rows, {});
    assert.throws(() => portableDoc(doc), /完整|导出/);
    const query = {
      dataset: "orders",
      where: { city: "北京" },
      columns: ["product", "price"],
      search: "bOx-10",
      sort: "price",
      descending: true,
      limit: 5,
      offset: 5,
    };
    const page = await web.post<TablePage>(url + "/query", query);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.equal(page.body.total, 56);
    assert.equal(page.body.rows[0]!.id, "r1088");
    assert.deepEqual(page.body.rows[0]!.values, { product: "Box-1088", price: 1088 });
    assert.equal(
      (await web.post<TablePage>(url + "/query", { ...query, search: "隐藏" })).body.total,
      0,
    );
    await execute({
      op: "patch",
      docId,
      idempotencyKey: "changed",
      ops: [
        {
          op: "updateRow",
          datasetId: "orders",
          rowId: "r1088",
          set: { price: 7000 },
          expectedVersion: 1,
        },
      ],
    });
    const updates = await web.post<DocUpdates>(url + "/sync", { since: 1, windows: ["orders"] });
    assert.equal(updates.status, 200, JSON.stringify(updates.body));
    assert.deepEqual(updates.body.changes, [
      { seq: 2, delta: { nodes: {}, rows: { orders: {} } } },
    ]);
    assert.equal(applyDelta(doc, updates.body.changes[0]!.delta).datasets.orders!.window, 2);
    const latest = (await web.post<TablePage>(url + "/query", { ...query, offset: 0 })).body;
    assert.equal(latest.seq, 2);
    assert.equal(latest.rows[0]!.values.price, 7000);
    const full = (await web.get<DocPage>(url)).body.snapshot;
    assert.equal(Object.keys(portableDoc(full).datasets.orders!.rows).length, 1100);
    await execute({
      op: "patch",
      docId,
      expectedSeq: 2,
      idempotencyKey: "sum",
      ops: [{ op: "insert", source: '<Value id="sum" value="{{sum(orders.price)}}"/>' }],
    });
    const changed = (await web.get<DocPage>(url + "?windows=1")).body.snapshot;
    assert.equal(windowable(changed).has("orders"), false);
    assert.equal(Object.keys(changed.datasets.orders!.rows).length, 1100);
  });
});
