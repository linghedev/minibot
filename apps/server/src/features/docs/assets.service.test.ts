/** 团队资产通过与 Runner 相同的参数入口验证，组件和模板都要显式选择版本。 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { docArgsSchema } from "@minibot/protocol";
import { expandTree } from "@minibot/doc";
import { bots } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("组件和模板版本", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  async function setup() {
    const { docs } = await testDeps(t.db);
    const [maker, editor] = await t.db
      .insert(bots)
      .values([{ name: randomUUID() }, { name: randomUUID() }])
      .returning();
    const run = (args: unknown, actor = maker!.id) =>
      docs.execute(actor, docArgsSchema.parse(args));
    const create = async (document: unknown) =>
      ((await run({ op: "create", document })) as { docId: string }).docId;
    return { docs, run, create, other: editor!.id };
  }
  test("注册后不覆盖，安装时校验嵌套，试升级不落库，停用作用于锁定的具体版本", async () => {
    const { docs, run, create, other } = await setup();
    const docId = await create({ title: "日报", source: "# 经营日报" });
    const name = "DailyCard",
      kind = "component";
    const register = (version: string, title: string) =>
      run({
        op: "registerComponent",
        name,
        component: {
          version,
          description: "带插槽的指标",
          inputs: ["amount"],
          slots: ["default"],
          fallback: "销售额",
          source: `<Section title="${title}"><MetricCard label="销售额" value="{{props.amount}}"/><Outlet/></Section>`,
        },
      });
    await register("1.0.0", "当日");
    await assert.rejects(register("1.0.0", "不允许覆盖"), /已发布/);
    const v1 = { op: "install", docId, name, version: "1.0.0", expectedSeq: 1 };
    await run(v1, other);
    await run({
      op: "patch",
      docId,
      idempotencyKey: randomUUID(),
      expectedSeq: 2,
      ops: [
        {
          op: "insert",
          source:
            '<DailyCard id="daily" amount="80"><Value id="caption" value="含税"/></DailyCard>',
        },
      ],
    });
    await run({ op: "publish", docId, seq: 3 });
    await register("2.0.0", "本月");
    const latest = { ...v1, version: "2.0.0", expectedSeq: 3 };
    const preview = (await run({ ...latest, preview: true })) as { current: string };
    assert.equal(preview.current, "1.0.0");
    const now = async (seq?: number) => await docs.open(docId, seq);
    assert.equal((await now()).snapshot.seq, 3);
    assert.match(JSON.stringify(expandTree((await now()).snapshot)), /当日/);
    await run(latest);
    assert.match(JSON.stringify(expandTree((await now()).snapshot)), /本月/);
    assert.equal((await now()).snapshot.nodes.caption!.props.value, "含税");
    assert.match(JSON.stringify(expandTree((await now(3)).snapshot)), /当日/);
    await run({ op: "disable", name, kind, version: "2.0.0", disabled: true });
    assert.deepEqual((await now()).disabled, [name]);
    assert.deepEqual((await now(3)).disabled, []);
    await assert.rejects(run({ ...latest, expectedSeq: 4 }), /停用/);
    await run({ op: "undo", docId, idempotencyKey: randomUUID(), seq: 4 });
    assert.equal((await now()).snapshot.components[name]!.version, "1.0.0");
    assert.deepEqual((await now()).disabled, []);
    await assert.rejects(
      run({
        op: "registerComponent",
        name: "Bad",
        component: {
          version: "1.0.0",
          description: "测试",
          source: '<Value value="{{props.unknown}}"/>',
          fallback: "无法读取",
        },
      }),
      /未声明/,
    );
  });
  test("项目间复用去掉原数据和执行者，模板参数可补充，选择性升级保留本地样式和事实", async () => {
    const { docs, run, create, other } = await setup();
    const docId = await create({
      title: "项目 A",
      source:
        '<Section id="summary" title="本周"><Value id="status" value="{{view.project}}"/><Table id="detail" rows="orders"/><Action id="submit" request="review"/></Section>',
      initial: { project: "A", private: "不要复制" },
      datasets: { orders: { rows: { original: { amount: 121 } } } },
      actions: { review: { label: "复核", target: other, intent: "请复核订单" } },
      rules: { warn: { when: "sum(orders.amount)>200", action: "review" } },
    });
    const name = "Weekly";
    const publish = (version: string) =>
      run({ op: "registerTemplate", docId, name, version, parameters: ["project"] });
    await publish("1.0.0");
    const spec = { op: "instantiate", name, version: "1.0.0", title: "项目 B" };
    assert.deepEqual(await run(spec), { missing: ["project"] });
    const next = (await run({ ...spec, values: { project: "B" }, roles: { review: other } })) as {
      docId: string;
    };
    const current = async () => (await docs.open(next.docId)).snapshot;
    const clean = await current();
    assert.deepEqual(clean.initial, { project: "B" });
    assert.deepEqual(clean.datasets.orders!.rows, {});
    assert.equal(clean.rules.warn!.enabled, false);
    assert.equal(clean.actions.review!.target, other);
    const copy = (await run({ op: "instantiate", docId, title: "复制设计" })) as { docId: string };
    assert.equal((await docs.open(copy.docId)).snapshot.actions.review!.target, "maintainer");
    await run({
      op: "patch",
      docId: next.docId,
      idempotencyKey: randomUUID(),
      ops: [
        { op: "updateNode", nodeId: "summary", expectedVersion: 1, set: { title: "项目定制" } },
        { op: "insertRow", datasetId: "orders", rowId: "local", set: { amount: 80 } },
      ],
    });
    await run({
      op: "patch",
      docId,
      idempotencyKey: randomUUID(),
      expectedSeq: 1,
      ops: [
        { op: "updateNode", nodeId: "summary", expectedVersion: 1, set: { title: "上周" } },
        { op: "updateNode", nodeId: "detail", expectedVersion: 1, set: { title: "订单" } },
        { op: "dataset", datasetId: "trend", definition: { columns: { year: "number" } } },
        {
          op: "dataset",
          datasetId: "orders",
          definition: { columns: { amount: "number", tax: "number" } },
        },
        { op: "configure", set: { summary: "升级示例" } },
      ],
    });
    await publish("1.1.0");
    const update = {
      op: "upgrade",
      docId: next.docId,
      name,
      from: "1.0.0",
      version: "1.1.0",
      expectedSeq: 2,
    };
    const plan = (await run(update)) as { changes: string[]; conflicts: string[] };
    assert.deepEqual(plan.conflicts, ["nodes.summary"]);
    assert.ok(plan.changes.includes("nodes.detail"));
    assert.equal((await current()).seq, 2);
    await run({
      ...update,
      preview: false,
      select: ["nodes.detail", "datasets.trend", "datasets.orders"],
    });
    const upgraded = await current();
    assert.equal(upgraded.title, "项目 B");
    assert.equal(upgraded.summary, "");
    assert.equal(upgraded.nodes.summary!.props.title, "项目定制");
    assert.equal(upgraded.nodes.detail!.props.title, "订单");
    assert.deepEqual(upgraded.datasets.trend!.columns, { year: "number" });
    assert.deepEqual(upgraded.datasets.orders!.columns, { amount: "number", tax: "number" });
    assert.equal(upgraded.datasets.orders!.rows.local!.values.amount, 80);
    await run({ op: "undo", docId: next.docId, seq: 3, idempotencyKey: randomUUID() });
    const back = await current();
    assert.equal(back.datasets.trend, undefined);
    assert.equal(back.nodes.detail!.props.title, undefined);
    assert.equal(back.datasets.orders!.rows.local!.values.amount, 80);
  });
});
