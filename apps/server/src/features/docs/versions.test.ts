/** 历史中的结构、声明、记录和共享绑定彼此独立。通过工具的真实协议验证恢复或撤销后的版本。 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { applyDelta, type Change, type DocInput } from "@minibot/doc";
import { docArgsSchema } from "@minibot/protocol";
import { testDeps } from "#testing/app.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { bots } from "#core/db/schema/index.ts";

const report: DocInput = {
  title: "项目利润",
  source:
    '<Section id="report" title="汇总"><Value id="profit" value="{{calc.total}}"/><Table id="table" rows="ledger"/></Section>',
  formulas: { total: "sum(ledger.amount)", max: "max(ledger.amount)" },
  datasets: {
    ledger: {
      columns: { region: "text", amount: "number", id: "text" },
      rows: {
        south: { region: "南", amount: 3 },
        north: { region: "北", amount: 6 },
        a: { region: "其他", amount: 1 },
      },
    },
  },
};

describe("历史与范围恢复", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  async function setup() {
    const { docs } = await testDeps(t.db);
    const [bot] = await t.db.insert(bots).values({ name: randomUUID() }).returning();
    const execute = (data: unknown) => docs.execute(bot!.id, docArgsSchema.parse(data));
    const { docId } = (await execute({ op: "create", document: report })) as { docId: string };
    const write = (op: string, args: Record<string, unknown>) =>
      execute({ op, docId, idempotencyKey: randomUUID(), ...args });
    const read = async (seq?: number) => (await docs.open(docId, seq)).snapshot;
    return { docId, read, execute, write, docs };
  }
  test("逐次浏览未发布的版本，按原顺序展示新增和删除，成员还原也保留更新后的历史", async () => {
    const { docId, read, docs, write, execute } = await setup();
    const change = (ops: unknown[], expectedSeq: number) => write("patch", { expectedSeq, ops });
    const original = await read();
    await change(
      [
        { op: "updateNode", nodeId: "report", expectedVersion: 1, set: { title: "首期" } },
        { op: "deleteRow", datasetId: "ledger", rowId: "north", expectedVersion: 1 },
        ...["west", "x"].map((rowId) => ({
          op: "insertRow",
          datasetId: "ledger",
          rowId,
          set: { amount: 8, region: "西" },
        })),
      ],
      1,
    );
    const second = await read();
    await change(
      [
        {
          op: "updateRow",
          datasetId: "ledger",
          rowId: "south",
          expectedVersion: 1,
          set: { amount: 11 },
        },
      ],
      2,
    );
    const third = await read();
    await execute({ op: "publish", docId, seq: 3, summary: "收官" });
    await change([{ op: "configure", set: { title: "第四版" } }], 3);
    assert.equal((await docs.open(docId, 3)).publication?.summary, "收官");
    assert.equal((await docs.open(docId)).publication, undefined);
    assert.ok(!("publications" in (await docs.changes(docId, 3))));
    const latest = await docs.history(docId, { limit: 2 });
    assert.deepEqual(
      latest.items.map((item) => [item.seq, item.published]),
      [
        [4, false],
        [3, true],
      ],
    );
    assert.equal(latest.before, 3);
    const older = await docs.history(docId, { before: latest.before, limit: 2 });
    assert.deepEqual(
      older.items.map((item) => item.seq),
      [2, 1],
    );
    assert.equal(older.before, undefined);
    const pinned = await docs.history(docId, { before: 2, limit: 1 });
    assert.deepEqual(
      pinned.items.map((item) => item.seq),
      [1],
    );
    const rev = await docs.revision(docId, 2);
    assert.deepEqual(rev.snapshot, second);
    assert.deepEqual(Object.keys(rev.snapshot.datasets.ledger!.rows), ["south", "a", "west", "x"]);
    assert.deepEqual(rev.inverse?.rows.ledger!.north, original.datasets.ledger!.rows.north);
    assert.deepEqual((await docs.revision(docId, 1)).snapshot, original);
    assert.deepEqual((await docs.revision(docId, 3)).snapshot, third);
    await assert.rejects(docs.revision(docId, 5), /找不到/);
    const member = { id: randomUUID(), name: "项目负责人", email: "lead@example.test" };
    const input = {
      seq: 2,
      expectedSeq: 4,
      idempotencyKey: "restore-2",
      scope: "structure" as const,
    };
    await assert.rejects(
      docs.restoreRevision(docId, member, { ...input, expectedSeq: 3 }),
      /当前版本/,
    );
    const restored = await docs.restoreRevision(docId, member, input);
    assert.equal(restored.seq, 5);
    assert.deepEqual(await docs.restoreRevision(docId, member, input), restored);
    assert.equal((await read()).title, second.title);
    assert.equal((await read()).datasets.ledger!.rows.south!.values.amount, 11);
    assert.equal((await docs.history(docId, { limit: 1 })).items[0]!.author, member.name);
    assert.equal((await docs.revision(docId, 4)).snapshot.title, "第四版");
    assert.deepEqual(await read(3), third);
  });
  test("回放定义变更时，列顺序与当时打开表格看到的一致", async () => {
    const { docId, docs, write } = await setup();
    const columns = { product: "text", amount: "number", id: "text" };
    await write("patch", {
      expectedSeq: 1,
      ops: [
        { op: "dataset", datasetId: "products", definition: { columns } },
        {
          op: "insertRow",
          datasetId: "products",
          rowId: "abc",
          set: { product: "笔", amount: 5, id: "p1" },
        },
      ],
    });
    await write("patch", { expectedSeq: 2, ops: [{ op: "configure", set: { title: "报价" } }] });
    const { snapshot } = await docs.revision(docId, 2);
    assert.deepEqual(Object.keys(snapshot.datasets.products!.columns), Object.keys(columns));
  });
  test("冻结原表业务顺序，恢复设计保留新利润，指定两行可恢复旧值及已删除记录", async () => {
    const { docId, read, execute, write } = await setup();
    const first = await read();
    await execute({ op: "publish", docId, seq: 1 });
    const frozen = await read(1);
    assert.deepEqual(Object.keys(frozen.datasets.ledger!.rows), ["south", "north", "a"]);
    assert.deepEqual(Object.keys(frozen.datasets.ledger!.columns), ["region", "amount", "id"]);
    await write("patch", {
      expectedSeq: 1,
      ops: [
        { op: "updateNode", nodeId: "report", expectedVersion: 1, set: { title: "本月" } },
        {
          op: "updateRow",
          datasetId: "ledger",
          rowId: "north",
          expectedVersion: 1,
          set: { amount: 40 },
        },
        {
          op: "updateRow",
          datasetId: "ledger",
          rowId: "south",
          expectedVersion: 1,
          set: { amount: 70 },
        },
        { op: "deleteRow", datasetId: "ledger", rowId: "a", expectedVersion: 1 },
        { op: "insertRow", datasetId: "ledger", rowId: "longName", set: { amount: 1 } },
        { op: "insertRow", datasetId: "ledger", rowId: "b", set: { amount: 3 } },
      ],
    });
    const { commits } = (await execute({ op: "changes", docId, since: 1 })) as {
      commits: Change[];
    };
    const replay = applyDelta(first, commits[0]!.delta);
    assert.deepEqual(
      Object.keys(replay.datasets.ledger!.rows),
      Object.keys((await read()).datasets.ledger!.rows),
    );
    await write("restoreVersion", { scope: "structure", seq: 1, expectedSeq: 2 });
    const current = await read();
    assert.equal(current.nodes.report!.props.title, "汇总");
    assert.equal(current.nodes.report!.version, 3);
    assert.equal(current.datasets.ledger!.rows.south!.values.amount, 70);
    await write("restoreVersion", {
      scope: "data",
      seq: 1,
      expectedSeq: 3,
      datasetId: "ledger",
      rowIds: ["south", "a"],
    });
    const ledger = (await read()).datasets.ledger!;
    assert.equal(ledger.rows.south!.values.amount, 3);
    assert.equal(ledger.rows.south!.version, 3);
    assert.equal(ledger.rows.a!.version, 3);
    assert.equal(ledger.rows.north!.values.amount, 40);
    assert.equal((await read(1)).datasets.ledger!.rows.north!.values.amount, 6);
  });
  test("按公式读取历史并单独撤销，其他声明和后来改过的标题不被覆盖", async () => {
    const { docId, read, execute, write } = await setup();
    await write("patch", {
      expectedSeq: 1,
      ops: [
        {
          op: "configure",
          set: { formulas: { total: "avg(ledger.amount)", max: "min(ledger.amount)" } },
        },
      ],
    });
    await write("patch", {
      expectedSeq: 2,
      ops: [{ op: "configure", set: { title: "今年利润" } }],
    });
    const target = { section: "formulas", key: "total" };
    const history = (await execute({ op: "history", docId, ...target })) as {
      commits: { seq: number; delta: unknown }[];
    };
    assert.deepEqual(
      history.commits.map((v) => v.seq),
      [2],
    );
    assert.deepEqual(history.commits[0]!.delta, { ...target, value: "avg(ledger.amount)" });
    await write("undo", { seq: 2, ...target });
    assert.deepEqual((await read()).formulas, {
      total: "sum(ledger.amount)",
      max: "min(ledger.amount)",
    });
    assert.equal((await read()).title, "今年利润");
    await assert.rejects(write("undo", { seq: 2, ...target }), /又被修改/);
    assert.throws(() =>
      docArgsSchema.parse({ op: "undo", seq: 3, docId, rowId: "a", idempotencyKey: "bad" }),
    );
  });
  test("节点删除后重用 ID 不会复用旧版本，插入和删除都能定点撤销", async () => {
    const { read, write } = await setup();
    await write("patch", {
      expectedSeq: 1,
      ops: [{ op: "remove", nodeId: "table", expectedVersion: 1 }],
    });
    await write("patch", {
      expectedSeq: 2,
      ops: [{ op: "insert", parent: "report", source: '<Value id="table" label="暂未公开"/>' }],
    });
    assert.equal((await read()).nodes.table!.version, 3);
    await assert.rejects(
      write("patch", {
        ops: [{ op: "updateNode", nodeId: "table", expectedVersion: 1, set: { title: "过期" } }],
      }),
      /conflict/,
    );
    await write("undo", { nodeId: "table", seq: 3 });
    assert.equal((await read()).nodes.table, undefined);
    await write("undo", { nodeId: "table", seq: 2 });
    assert.equal((await read()).nodes.table!.type, "Table");
    assert.equal((await read()).nodes.table!.version, 5);
  });
  test("共享数据在归档中跨过规则阈值，恢复不会因无关改动补做旧操作", async () => {
    const { docId, read, docs, execute, write } = await setup();
    await execute({ op: "promote", docId, datasetId: "ledger", name: "共享订单" });
    const source = (await read()).datasets.ledger!.source!;
    const linked = (await execute({
      op: "create",
      document: {
        title: "订单汇总",
        source: "# 总额",
        datasets: { orders: { source } },
        formulas: { amount: "sum(orders.amount)" },
        actions: { alert: { label: "告警", intent: "检查异常订单" } },
        rules: { threshold: { when: "calc.amount>20", action: "alert" } },
      },
    })) as { docId: string };
    await docs.manage(linked.docId, { op: "trash" });
    const update = (amount: number, version: number) =>
      write("patch", {
        ops: [
          {
            op: "updateRow",
            datasetId: "ledger",
            rowId: "south",
            set: { amount },
            expectedVersion: version,
          },
        ],
      });
    await update(30, 1);
    await docs.manage(linked.docId, { op: "restore" });
    await update(31, 2);
    assert.equal((await docs.open(linked.docId)).receipts.length, 0);
    await update(1, 3);
    await update(32, 4);
    assert.equal((await docs.open(linked.docId)).receipts.length, 1);
  });
  test("成员还原保留已共享的数据源和最新值，写入受限时整次拒绝", async () => {
    const { docId, read, execute, write, docs } = await setup();
    const member = { id: randomUUID(), name: "负责人", email: "reader@example.test" };
    await execute({ op: "promote", docId, datasetId: "ledger", name: "团队账簿" });
    const source = (await read()).datasets.ledger!.source;
    await write("patch", {
      expectedSeq: 2,
      ops: [
        { op: "configure", set: { title: "财务汇总" } },
        {
          op: "updateRow",
          datasetId: "ledger",
          rowId: "a",
          set: { amount: 42 },
          expectedVersion: 1,
        },
      ],
    });
    const input = {
      seq: 1,
      expectedSeq: 3,
      scope: "all" as const,
      idempotencyKey: "member-restore",
    };
    await docs.manage(docId, { op: "permissions", access: { writers: [] } });
    await assert.rejects(docs.restoreRevision(docId, member, input), /写入权限/);
    assert.equal((await read()).title, "财务汇总");
    await docs.manage(docId, { op: "permissions", access: {} });
    const result = await docs.restoreRevision(docId, member, input);
    const current = await read();
    assert.equal(result.seq, 4);
    assert.equal(current.title, report.title);
    assert.equal(current.datasets.ledger!.source, source);
    assert.equal(current.datasets.ledger!.rows.a!.values.amount, 42);
  });
  test("跨文档恢复要点名共享数据集，整份恢复遇到共享更改原子失败", async () => {
    const { docId, read, execute, write } = await setup();
    await execute({ op: "promote", docId, datasetId: "ledger", name: "团队账簿" });
    await execute({ op: "publish", docId, seq: 2 });
    await write("patch", {
      ops: [
        {
          op: "updateRow",
          datasetId: "ledger",
          rowId: "a",
          set: { amount: 42 },
          expectedVersion: 1,
        },
      ],
    });
    await assert.rejects(write("restoreVersion", { seq: 2, scope: "all", expectedSeq: 3 }), /共享/);
    await write("restoreVersion", { seq: 2, scope: "data", datasetId: "ledger", expectedSeq: 3 });
    assert.equal((await read()).datasets.ledger!.rows.a!.values.amount, 1);
  });
});
