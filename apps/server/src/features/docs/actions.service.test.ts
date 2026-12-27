/** 对外只发送范围内的数据，条件到达只派发一次，任务结束与业务回执分离。 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { launchReport, quotation, profitReport } from "@minibot/doc/examples";
import { expandTree } from "@minibot/doc";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { createEvents } from "#core/ws/events.ts";
import { bots, channels } from "#core/db/schema/index.ts";
import { createChangesService } from "./changes.service.ts";
import { createActionsService } from "./actions.service.ts";
import { createSharesService } from "./shares.service.ts";
import { docRepo } from "./docs.repository.ts";
import { actionRepo } from "./actions.repository.ts";

describe("业务回执和外部链接", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  async function setup() {
    const events = createEvents(),
      sent: string[] = [];
    const [bot] = await t.db.insert(bots).values({ name: randomUUID() }).returning();
    const author = { botId: bot!.id, botName: bot!.name };
    await t.db.insert(channels).values({ botId: author.botId });
    const actions = createActionsService(t.db, events, {
      onEnded: () => {},
      dispatch: async (input) => {
        sent.push(input.text);
        return {
          message: {
            id: randomUUID(),
            chatId: input.chatId,
            author: input.author,
            parts: [],
            createdAt: Date.now(),
          },
          woken: [{ botId: author.botId, outcome: "started", runId: randomUUID() }],
        };
      },
    });
    const changes = createChangesService(t.db, events, actions),
      shares = createSharesService(t.db, actions);
    return { author, sent, actions, changes, shares };
  }
  test("19/20 等待，20/20 才执行，重复点击与重新打开不重放，只有目标 Bot 能确认", async () => {
    const { author, sent, actions, changes } = await setup();
    const { docId } = await changes.create(author, launchReport);
    const doc = await docRepo.snapshot(t.db, await docRepo.get(t.db, docId));
    const nodeId = Object.entries(expandTree(doc)).find(([, n]) => n.type === "Action")![0];
    const intent = {
      nodeId,
      request: "release",
      seq: 1,
      version: 1,
      inputs: {},
      confirmed: true,
      idempotencyKey: "once",
    };
    const request = () => actions.submit(docId, intent, { actor: "reader" });
    const [a, b] = await Promise.all([request(), request()]);
    assert.equal(a.id, b.id);
    assert.equal(a.status, "waiting");
    assert.equal(sent.length, 0);
    await changes.write(author, {
      op: "patch",
      docId,
      idempotencyKey: "ready",
      ops: [
        {
          op: "updateRow",
          datasetId: "tests",
          rowId: "acceptance",
          set: { passed: 20 },
          expectedVersion: 1,
        },
      ],
    });
    assert.equal(sent.length, 1);
    assert.equal((await request()).status, "running");
    assert.match(sent[0]!, new RegExp(a.id));
    const result = {
      op: "receipt" as const,
      docId,
      requestId: a.id,
      status: "succeeded" as const,
      message: "已开放",
    };
    await assert.rejects(actions.complete("unknown", result));
    await actions.complete(author.botId, result);
    assert.equal((await request()).status, "succeeded");
    await assert.rejects(
      actions.submit(docId, { ...intent, seq: 2, idempotencyKey: "another" }, { actor: "second" }),
      /已受理/,
    );
    await changes.write(author, {
      docId,
      op: "patch",
      expectedSeq: 2,
      idempotencyKey: "relabel",
      ops: [
        { op: "updateNode", nodeId: "release", expectedVersion: 1, set: { title: "复核后开放" } },
      ],
    });
    await changes.write(author, {
      docId,
      op: "restoreVersion",
      expectedSeq: 3,
      seq: 1,
      scope: "all",
      idempotencyKey: "back",
    });
    const restored = await docRepo.snapshot(t.db, await docRepo.get(t.db, docId));
    const version = expandTree(restored)[nodeId]!.version;
    assert.notEqual(version, intent.version);
    await assert.rejects(
      actions.submit(
        docId,
        { ...intent, seq: restored.seq, version, idempotencyKey: "after-restore" },
        { actor: "third" },
      ),
      /已受理/,
    );
    assert.equal(sent.length, 1);
  });
  test("指标只公开汇总，表格锁定列，正文之外的节点、指令和新加的列不泄漏", async () => {
    const { author, changes, shares } = await setup();
    const { docId } = await changes.create(author, profitReport);
    const snap = await docRepo.snapshot(t.db, await docRepo.get(t.db, docId));
    const metric = Object.entries(snap.nodes).find(([, n]) => n.type === "MetricCard")![0];
    const visitor = randomUUID();
    const a = await shares.create(docId, {
      label: "指标",
      roots: [metric],
      actions: [],
      requireLogin: false,
    });
    const page = await shares.open(a.token, { visitor });
    assert.deepEqual(page.snapshot!.datasets, {});
    assert.doesNotMatch(JSON.stringify(page), /ledger|复核|成本/);
    const link = await shares.create(docId, {
      label: "利润列",
      roots: ["detail"],
      columns: { ledger: ["profit"] },
      actions: [],
      requireLogin: false,
    });
    await changes.write(author, {
      op: "patch",
      docId,
      expectedSeq: 1,
      idempotencyKey: "confidential",
      ops: [
        {
          op: "dataset",
          datasetId: "ledger",
          definition: { columns: { ...snap.datasets.ledger!.columns, secret: "text" } },
        },
        {
          op: "updateRow",
          datasetId: "ledger",
          rowId: "m1",
          expectedVersion: 1,
          set: { secret: "仅管理层", profit: 50 },
        },
        { op: "insert", source: "内部决策记录", slot: "default" },
      ],
    });
    const restricted = await shares.open(link.token, { visitor });
    assert.deepEqual(restricted.snapshot!.datasets.ledger!.rows.m1!.values, { profit: 50 });
    assert.doesNotMatch(JSON.stringify(restricted), /secret|仅管理层|内部决策|收入|复核/);
    await shares.revoke(docId, link.id);
    await assert.rejects(shares.open(link.token, { visitor }), /失效/);
    assert.ok((await shares.open(a.token, { visitor })).snapshot);
  });
  test("访客彼此隔离，相同访客在不同链接也不能看到原回执，口令和身份各自核对", async () => {
    const { author, changes, shares, actions } = await setup();
    const { docId } = await changes.create(author, quotation);
    const opts = { label: "供应商", actions: ["offer"], requireLogin: false };
    const link = await shares.create(docId, { ...opts, password: "sample-password" });
    const other = await shares.create(docId, opts);
    const member = await shares.create(docId, { ...opts, requireLogin: true });
    const a = { visitor: randomUUID(), password: "sample-password" },
      b = { ...a, visitor: randomUUID() };
    await assert.rejects(shares.open(link.token, { ...a, password: "wrong" }), /口令/);
    await assert.rejects(shares.open(member.token, a), /登录/);
    assert.ok((await shares.open(member.token, a, "id")).snapshot);
    const intent = {
      nodeId: "quote",
      request: "offer",
      version: 1,
      seq: 1,
      inputs: { vendor: "甲", delivery: "2027-01-01", amount: 100 },
      confirmed: false,
      idempotencyKey: "same",
    };
    await assert.rejects(
      shares.submit(link.token, {
        ...a,
        intent: { ...intent, inputs: { ...intent.inputs, amount: -1 } },
      }),
    );
    const result = await shares.submit(link.token, { ...a, intent });
    await actions.complete(author.botId, {
      op: "receipt",
      docId,
      requestId: result.id,
      status: "succeeded",
      message: "给甲的私密回复",
    });
    const privatePage = await shares.open(link.token, a);
    assert.equal(privatePage.receipts[0]!.message, "给甲的私密回复");
    assert.deepEqual(privatePage.receipts[0]!.inputs, intent.inputs);
    assert.equal(privatePage.receipts[0]!.mine, true);
    assert.equal((await shares.open(link.token, b)).receipts.length, 0);
    assert.equal((await shares.open(other.token, a)).receipts.length, 0);
    const restricted = await shares.create(docId, { ...opts, actions: [] });
    await assert.rejects(shares.submit(restricted.token, { ...a, intent }), /未开放/);
    assert.equal((await actionRepo.list(t.db, docId)).length, 1);
  });
  test("逐行操作不能交换行号、追加隐藏输入或越过固定筛选；等待中更改参数后作废", async () => {
    const { author, sent, changes, shares } = await setup();
    const { docId } = await changes.create(author, {
      title: "批次确认",
      source:
        '<Repeat id="batch" rows="orders" filter:team="甲"><Action id="confirm" request="approve" param:code="row.code" param:source="vendor"/></Repeat>',
      datasets: {
        orders: {
          rows: {
            a: { code: "one", team: "甲", ready: 0 },
            b: { code: "two", team: "乙", ready: 0 },
          },
        },
      },
      actions: {
        approve: {
          label: "确认",
          intent: "确认这一单",
          inputs: {
            code: { type: "text", required: true },
            source: { type: "text", required: true },
            internal: { type: "text" },
          },
          when: "sum(orders.ready)>0",
        },
      },
    });
    const link = await shares.create(docId, {
      label: "外部确认",
      actions: ["approve"],
      requireLogin: false,
    });
    const visitor = randomUUID();
    const request = {
      nodeId: "confirm",
      request: "approve",
      rowId: "a",
      seq: 1,
      version: 1,
      confirmed: false,
      idempotencyKey: "same",
      inputs: { code: "one", source: "vendor" },
    };
    const submit = (intent: typeof request) => shares.submit(link.token, { visitor, intent });
    await assert.rejects(
      submit({ ...request, rowId: "b", inputs: { ...request.inputs, code: "two" } }),
      /有效的记录/,
    );
    await assert.rejects(
      submit({ ...request, inputs: { ...request.inputs, code: "two" } }),
      /不一致/,
    );
    const visible = (await shares.open(link.token, { visitor })).snapshot!;
    assert.deepEqual(Object.keys(visible.actions.approve!.inputs).toSorted(), ["code", "source"]);
    const hidden = { ...request.inputs, internal: "任意" };
    await assert.rejects(submit({ ...request, inputs: hidden }), /未开放/);
    const first = await submit(request);
    assert.equal(first.status, "waiting");
    assert.equal(first.rowId, "a");
    await changes.write(author, {
      op: "patch",
      docId,
      idempotencyKey: "edit",
      ops: [
        {
          op: "updateRow",
          datasetId: "orders",
          rowId: "a",
          expectedVersion: 1,
          set: { code: "other", ready: 1 },
        },
      ],
    });
    assert.equal((await shares.open(link.token, { visitor })).receipts[0]!.status, "expired");
    assert.equal(sent.length, 0);
  });
  test("条件满足时记录已离开授权范围，旧链接及原请求都不再能确认该记录", async () => {
    const { shares, changes, sent, author } = await setup();
    const { docId } = await changes.create(author, {
      title: "供应商确认",
      source:
        '<Repeat id="selected" rows="orders" filter:team="甲"><Action id="send" request="accept" param:code="row._id"/></Repeat>',
      datasets: { orders: { rows: { item: { team: "甲", ready: 0 } } } },
      actions: {
        accept: {
          label: "接收",
          intent: "查看订单",
          inputs: { code: { type: "text", required: true } },
          when: "sum(orders.ready)>0",
        },
      },
    });
    const config = { label: "甲团队", actions: ["accept"], requireLogin: false };
    await assert.rejects(shares.create(docId, { ...config, expectedSeq: 2 }), /核对/);
    const { token } = await shares.create(docId, { ...config, expectedSeq: 1 });
    const visitor = randomUUID();
    const intent = {
      nodeId: "send",
      version: 1,
      seq: 1,
      rowId: "item",
      request: "accept",
      inputs: { code: "item" },
      confirmed: false,
      idempotencyKey: "first",
    };
    assert.equal((await shares.submit(token, { visitor, intent })).status, "waiting");
    await changes.write(author, {
      op: "patch",
      docId,
      idempotencyKey: "reassign",
      ops: [
        {
          op: "updateRow",
          datasetId: "orders",
          rowId: "item",
          set: { team: "乙", ready: 1 },
          expectedVersion: 1,
        },
      ],
    });
    const read = await shares.open(token, { visitor });
    assert.deepEqual(read.snapshot!.datasets.orders!.rows, {});
    assert.equal(read.receipts[0]!.status, "expired");
    assert.equal(sent.length, 0);
    await assert.rejects(
      shares.submit(token, { visitor, intent: { ...intent, seq: 2, idempotencyKey: "second" } }),
      /有效的记录/,
    );
  });
  test("规则只在阈值跨过时受理，冷却期间和重启后不重复发出", async () => {
    const { author, sent, actions, changes } = await setup();
    const { docId } = await changes.create(author, {
      title: "成本告警",
      source: "## 本月利润",
      datasets: { income: { rows: { thisMonth: { amount: 23 } } } },
      actions: { warn: { label: "告警", intent: "请核对成本" } },
      rules: { low: { when: "sum(income.amount)<20", action: "warn", cooldown: 120 } },
    });
    const update = async (amount: number, version: number) =>
      changes.write(author, {
        docId,
        op: "patch",
        idempotencyKey: "warn" + version,
        ops: [
          {
            op: "updateRow",
            datasetId: "income",
            rowId: "thisMonth",
            expectedVersion: version,
            set: { amount },
          },
        ],
      });
    assert.equal(sent.length, 0);
    await update(18, 1);
    await update(14, 2);
    await update(25, 3);
    await update(12, 4);
    assert.equal(sent.length, 1);
    await actions.recover();
    await actions.recover();
    assert.equal(sent.length, 1);
    const rows = await actionRepo.list(t.db, docId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.status, "unknown");
    await actions.complete(author.botId, {
      op: "receipt",
      docId,
      requestId: rows[0]!.id,
      status: "succeeded",
      message: "已核对",
    });
  });
});
