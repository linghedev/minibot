/** 在独立库中验证检查之间的持久状态，提供方仅由测试中的可替换网络实现。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import type { WatchRule } from "@minibot/protocol";
import { eq } from "drizzle-orm";
import { bots, channels, imApps, routines, sourceWatchStates } from "#core/db/schema/index.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { createSourcesService } from "./sources.service.ts";

const table = { kind: "feishu_table", baseId: "baseA", tableId: "tblA" } as const;
const countRule: WatchRule = {
  source: table,
  condition: { kind: "gte", field: "count", value: 30 },
};
const tokenResponse = () =>
  Response.json({ code: 0, tenant_access_token: "sample-tenant-token", expire: 7200 });
const ok = (data: unknown) => Response.json({ code: 0, data });
const countData = (count: number) =>
  ok({
    total: count,
    has_more: count > 1,
    ...(count > 1 && { page_token: "opaque" }),
    items: count ? [{ record_id: "rec1", fields: { 姓名: "原始报名内容" } }] : [],
  });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("对话读取与条件监控", { skip: skipWithoutDatabase }, () => {
  const dbs = useTestDatabase();
  async function setup(watch: WatchRule = countRule) {
    const { db } = dbs;
    const botId = randomUUID();
    const id = randomUUID();
    await db.insert(bots).values({ id: botId, name: botId });
    await db.insert(channels).values({ id: botId, botId });
    const input = { id, botId, revision: 1, watch };
    await db.insert(routines).values({
      ...input,
      name: "报名提醒",
      instruction: "满员提醒",
      cron: "*/10 * * * *",
      channelId: botId,
    });
    const credentials = {
      platform: "feishu" as const,
      appId: "cli_" + botId,
      secret: "sample-app-secret",
    };
    await db.insert(imApps).values({
      id: botId,
      botId,
      credentials,
      platform: "feishu",
      identity: credentials.appId,
      version: "v1",
      name: "示例",
    });
    const state = async () =>
      (await db.select().from(sourceWatchStates).where(eq(sourceWatchStates.routineId, id)))[0];
    const call = { botId, sessionId: "s", jobId: "j", machineId: "m" };
    function service(data: () => Response | Promise<Response>, now = new Date()) {
      return createSourcesService({
        db,
        now: () => now,
        fetch: async (url) =>
          String(url).endsWith("/auth/v3/tenant_access_token/internal") ? tokenResponse() : data(),
      });
    }
    return { db, input, call, service, state, credentials };
  }

  test("降幅相对首次成功值，六次检查即使每次重启也只提醒两次", async () => {
    const watch: WatchRule = {
      source: { ...table, recordId: "recA" },
      condition: { kind: "drop", field: "价格", percent: 10 },
    };
    const { service, input, state } = await setup(watch);
    const results = [];
    for (const price of [100, 98, 90, 90, 100, 89]) {
      const read = service(() =>
        ok({ record: { record_id: "recA", fields: { 价格: price, 备注: "非必要资料" } } }),
      );
      results.push(await read.checkWatch(input));
    }
    assert.deepEqual(
      results.map((item) => item.kind),
      ["quiet", "quiet", "notify", "quiet", "quiet", "notify"],
    );
    assert.match(JSON.stringify(results[2]), /98 变为 90.*初始值 100/);
    assert.match(JSON.stringify(results[5]), /100 变为 89/);
    const saved = await state();
    assert.equal(saved?.snapshot?.baseline, 100);
    assert.equal(saved?.snapshot?.value, 89);
    assert.doesNotMatch(
      JSON.stringify([results, saved]),
      /非必要资料|sample-app|sample-tenant|cli_/,
    );
  });

  test("单行视图换成另一条记录后重新计算降幅，保存的状态不含记录编号", async () => {
    const { input, service, state } = await setup({
      source: { ...table, viewId: "view" },
      condition: { kind: "drop", field: "价格", percent: 10 },
    });
    function check(recordId: string, price: number) {
      return service(() =>
        ok({
          total: 1,
          has_more: false,
          items: [{ record_id: recordId, fields: { 价格: price } }],
        }),
      ).checkWatch(input);
    }
    assert.deepEqual(await check("recA", 100), { kind: "quiet" });
    assert.deepEqual(await check("recB", 50), { kind: "quiet" });
    assert.equal((await state())?.snapshot?.baseline, 50);
    const hit = await check("recB", 45);
    assert.equal(hit.kind, "notify");
    assert.match(hit.text, /50 变为 45.*初始值 50/);
    assert.doesNotMatch(JSON.stringify([hit, await state()]), /recA|recB/);
  });

  test("命中后未领取或登记事务回滚，下次仍可重新判断，已领取的结果不能再次提交", async () => {
    const { db, input, service, state } = await setup();
    await service(() => countData(29)).prepareWatch(input);
    const abandoned = await service(() => countData(30)).prepareWatch(input);
    assert.equal(abandoned.kind, "notify");
    assert.equal((await state())?.snapshot?.value, 29);
    const next = await service(() => countData(31)).prepareWatch(input);
    assert.equal(next.kind, "notify");
    assert.match(next.text, /29 变为 31/);
    assert.equal(await db.transaction(abandoned.commit), false);
    await assert.rejects(
      db.transaction(async (tx) => {
        assert.equal(await next.commit(tx), true);
        throw new Error("模拟触发记录写入失败");
      }),
      /触发记录写入失败/,
    );
    assert.equal((await state())?.snapshot?.value, 29);
    const retried = await service(() => countData(31)).prepareWatch(input);
    assert.equal(retried.kind, "notify");
    assert.equal(await db.transaction(retried.commit), true);
    assert.equal(await db.transaction(retried.commit), false);
    assert.equal((await state())?.snapshot?.value, 31);
    assert.deepEqual(await service(() => countData(31)).prepareWatch(input), { kind: "quiet" });
  });

  test("首次失败未登记时重启仍能提醒，登记后持续失败只向手动检查返回错误", async () => {
    const { db, input, service, state } = await setup();
    const prepare = () => service(() => new Response("", { status: 503 })).prepareWatch(input);
    const lost = await prepare();
    assert.equal(lost.kind, "failure");
    assert.equal((await state())?.failed, false);
    const retry = await prepare();
    assert.equal(retry.kind, "failure");
    assert.equal(await db.transaction(lost.commit), false);
    assert.equal(await db.transaction(retry.commit), true);
    assert.equal((await state())?.failed, true);
    assert.deepEqual(await prepare(), { kind: "quiet", error: retry.text });
    assert.deepEqual(await service(() => countData(28)).prepareWatch(input), {
      kind: "quiet",
      recovered: true,
    });
  });

  test("登记前撤销飞书或修改任务会使待登记的命中和失败作废", async () => {
    const { db, input, service, state, credentials } = await setup();
    const app = eq(imApps.botId, input.botId);
    await service(() => countData(29)).prepareWatch(input);
    const revoked = await service(() => countData(30)).prepareWatch(input);
    assert.equal(revoked.kind, "notify");
    await db.update(imApps).set({ credentials: null, version: "off" }).where(app);
    assert.equal(await db.transaction(revoked.commit), false);
    assert.equal((await state())?.snapshot?.value, 29);
    const offline = await service(() => countData(30)).prepareWatch(input);
    assert.equal(offline.kind, "failure");
    await db.update(imApps).set({ credentials, version: "v2" }).where(app);
    assert.equal(await db.transaction(offline.commit), false);
    assert.equal((await state())?.failed, false);
    const expired = await service(() => Response.json({ code: 99991663 })).prepareWatch(input);
    assert.equal(expired.kind, "failure");
    await db.update(imApps).set({ version: "v3" }).where(app);
    assert.equal(await db.transaction(expired.commit), false);
    const changed = await service(() => countData(30)).prepareWatch(input);
    assert.equal(changed.kind, "notify");
    await db.update(routines).set({ revision: 2 }).where(eq(routines.id, input.id));
    assert.equal(await db.transaction(changed.commit), false);
    assert.equal((await state())?.snapshot?.value, 29);
  });

  test("只监控总数时使用视图的 total，大表不拉取后续记录，内容监控仍拒绝截断的结果", async () => {
    const source = { ...table, viewId: "v" };
    const { input, call, db } = await setup({
      source,
      condition: { kind: "gte", field: "count", value: 1000 },
    });
    let total = 999;
    const requests: string[] = [];
    const read = createSourcesService({
      db,
      fetch: async (url) => {
        const request = new URL(String(url));
        if (request.pathname.includes("/auth/")) return tokenResponse();
        assert.equal(request.searchParams.get("view_id"), "v");
        assert.equal(request.searchParams.has("page_token"), false);
        requests.push(request.searchParams.get("page_size")!);
        return ok({
          total,
          has_more: true,
          page_token: "opaque",
          items: [{ record_id: "rec1", fields: { 姓名: "敏感姓名" } }],
        });
      },
    });
    assert.deepEqual(await read.checkWatch(input), { kind: "quiet" });
    total = 1000;
    const hit = await read.checkWatch(input);
    assert.equal(hit.kind, "notify");
    assert.match(JSON.stringify(hit), /999 变为 1000/);
    assert.doesNotMatch(JSON.stringify(hit), /敏感姓名|opaque/);
    const preview = await read.read(call, { source });
    assert.match(preview, /只展示第一页/);
    assert.match(preview, /"count":1000/);
    const other = await setup({ source, condition: { kind: "added" } });
    assert.equal((await read.checkWatch(other.input)).kind, "failure");
    assert.deepEqual(requests, ["1", "1", "100", "100"]);
  });

  test("从空表到首条记录按总数通知，计数不依赖首行的复合单元格", async () => {
    const { input, service, state } = await setup({
      source: table,
      condition: { kind: "gte", field: "count", value: 1 },
    });
    assert.deepEqual(await service(() => countData(0)).checkWatch(input), { kind: "quiet" });
    const first = { record_id: "rec1", fields: { 关联: { value: [{ text: "原始资料" }] } } };
    const hit = await service(() => ok({ total: 1, has_more: false, items: [first] })).checkWatch(
      input,
    );
    assert.equal(hit.kind, "notify");
    assert.match(JSON.stringify(hit), /0 变为 1/);
    assert.doesNotMatch(JSON.stringify([hit, await state()]), /原始资料/);
    const invalid = await service(() =>
      ok({ total: 2, has_more: true, page_token: "next", items: [] }),
    ).checkWatch(input);
    assert.equal(invalid.kind, "failure");
    assert.equal((await state())?.snapshot?.value, 1);
  });

  test("连续失败只报一次，错误不推进基准，恢复后仅第一次标记已恢复", async () => {
    const { input, service, state } = await setup();
    const start = new Date("2026-12-10T08:00:00Z");
    assert.deepEqual(await service(() => countData(29), start).checkWatch(input), {
      kind: "quiet",
    });
    const failed = await service(() =>
      Response.json({ code: 99991663, msg: "sample-tenant-token" }),
    ).checkWatch(input);
    assert.equal(failed.kind, "failure");
    assert.match(JSON.stringify(failed), /重新接入飞书/);
    assert.doesNotMatch(JSON.stringify(failed), /sample-tenant/);
    for (const unavailable of [
      () => {
        throw new Error("sample-app-secret");
      },
      () => Response.json({ code: 99991400 }),
      () => new Response("bad gateway", { status: 502 }),
      () => ok({ total: 31, items: [], has_more: false }),
    ]) {
      const ongoing = await service(unavailable).checkWatch(input);
      assert.equal(ongoing.kind, "quiet");
      assert.match(ongoing.error!, /监控读取失败/);
      assert.doesNotMatch(ongoing.error!, /sample-app-secret/);
      assert.equal(ongoing.recovered, undefined);
    }
    const previous = await state();
    assert.equal(previous?.failed, true);
    assert.deepEqual(previous?.checkedAt, start);
    assert.equal(previous?.snapshot?.value, 29);
    assert.deepEqual(await service(() => countData(29)).checkWatch(input), {
      kind: "quiet",
      recovered: true,
    });
    assert.deepEqual(await service(() => countData(29)).checkWatch(input), { kind: "quiet" });
    assert.equal(
      (await service(() => new Response("", { status: 429 })).checkWatch(input)).kind,
      "failure",
    );
    const hit = await service(() => countData(30)).checkWatch(input);
    assert.equal(hit.kind, "notify");
    assert.match(JSON.stringify(hit), /29 变为 30/);
    assert.doesNotMatch(JSON.stringify(hit), /原始报名内容/);
    assert.equal((await state())?.failed, false);
    assert.deepEqual((await state())?.baselineAt, start);
    assert.deepEqual(await service(() => countData(31)).checkWatch(input), { kind: "quiet" });
  });

  test("第一次成功前的错误不会建立基准，首次读到已达标也不唤醒", async () => {
    const { input, service, state } = await setup();
    assert.equal(
      (await service(() => new Response("", { status: 503 })).checkWatch(input)).kind,
      "failure",
    );
    assert.equal((await state())?.snapshot, null);
    assert.equal((await state())?.baselineAt, null);
    assert.deepEqual(await service(() => countData(30)).checkWatch(input), {
      kind: "quiet",
      recovered: true,
    });
    assert.deepEqual(await service(() => countData(31)).checkWatch(input), { kind: "quiet" });
    await service(() => countData(29)).checkWatch(input);
    assert.equal((await service(() => countData(30)).checkWatch(input)).kind, "notify");
  });

  test("后发检查先完成时，旧的数值和错误均不能覆盖新结果", async () => {
    const { input, service, state } = await setup();
    await service(() => countData(29)).checkWatch(input);
    for (const old of [countData(15), new Response("", { status: 503 })]) {
      const started = deferred(),
        release = deferred();
      const slow = service(async () => {
        started.resolve();
        await release.promise;
        return old;
      }).checkWatch(input);
      await started.promise;
      const newer = await service(() => countData(30)).checkWatch(input);
      release.resolve();
      assert.deepEqual(await slow, { kind: "quiet" });
      assert.equal((await state())?.snapshot?.value, 30);
      assert.equal((await state())?.failed, false);
      assert.equal(newer.kind, "notify");
      assert.deepEqual(await service(() => countData(32)).checkWatch(input), { kind: "quiet" });
      await service(() => countData(29)).checkWatch(input);
    }
    const together = await Promise.all(
      Array.from({ length: 4 }, () => service(() => countData(30)).checkWatch(input)),
    );
    assert.equal(together.filter((result) => result.kind === "notify").length, 1);
  });

  test("改版、停用、删除在网络等待中生效，任务归属和规则不符时不读数据", async () => {
    const { db, input, service, state } = await setup();
    const where = eq(routines.id, input.id);
    await service(() => countData(29)).checkWatch(input);
    let reads = 0;
    const guarded = service(() => {
      reads++;
      return countData(30);
    });
    assert.deepEqual(await guarded.checkWatch({ ...input, botId: "another" }), { kind: "quiet" });
    assert.deepEqual(
      await guarded.checkWatch({
        ...input,
        watch: { ...input.watch, condition: { kind: "changed" } },
      }),
      { kind: "quiet" },
    );
    assert.equal(reads, 0);
    const newer = { ...input, revision: 2 };
    const old = await service(async () => {
      await db.update(routines).set({ revision: 2 }).where(where);
      return countData(30);
    }).checkWatch(input);
    assert.deepEqual(old, { kind: "quiet" });
    assert.deepEqual(await guarded.checkWatch(input), { kind: "quiet" });
    assert.equal(reads, 0);
    assert.deepEqual(await guarded.checkWatch(newer), { kind: "quiet" });
    assert.equal((await state())?.revision, 2);
    await service(() => countData(29)).checkWatch(newer);
    assert.deepEqual(
      await service(async () => {
        await db.update(routines).set({ enabled: false }).where(where);
        return countData(31);
      }).checkWatch(newer),
      { kind: "quiet" },
    );
    assert.equal((await state())?.snapshot?.value, 29);
    assert.deepEqual(await guarded.checkWatch(newer), { kind: "quiet" });
    await db.update(routines).set({ enabled: true }).where(where);
    assert.deepEqual(
      await service(async () => {
        await db.delete(routines).where(where);
        return countData(31);
      }).checkWatch(newer),
      { kind: "quiet" },
    );
    assert.equal(await state(), undefined);
    assert.deepEqual(await guarded.checkWatch(newer), { kind: "quiet" });
    assert.equal(reads, 1);
  });

  test("没有接入的 Bot 不能借用其他 Bot 的应用，断开和换凭证后丢弃在途结果", async () => {
    const { db, input, service, state, credentials, call } = await setup();
    const app = eq(imApps.botId, input.botId);
    const absent = createSourcesService({
      db,
      fetch: async () => {
        throw new Error("不应访问网络");
      },
    });
    await assert.rejects(absent.read({ ...call, botId: "other" }, { source: table }), /尚未接入/);
    await service(() => countData(29)).checkWatch(input);
    const changed = service(async () => {
      await db.update(imApps).set({ credentials: null, version: "off" }).where(app);
      return countData(30);
    });
    assert.deepEqual(await changed.checkWatch(input), { kind: "quiet" });
    const result = await changed.checkWatch(input);
    assert.equal(result.kind, "failure");
    assert.match(result.text, /尚未接入飞书/);
    assert.equal((await state())?.snapshot?.value, 29);
    assert.deepEqual(await changed.checkWatch(input), { kind: "quiet", error: result.text });
    await db
      .update(imApps)
      .set({ credentials: { ...credentials, secret: "rotated" }, version: "v2" })
      .where(app);
    assert.equal((await service(() => countData(30)).checkWatch(input)).kind, "notify");
    await assert.rejects(
      service(async () => {
        await db.update(imApps).set({ version: "v3" }).where(app);
        return countData(33);
      }).read(call, { source: table }),
      /断开或更换/,
    );
    const other = { ...credentials, appId: credentials.appId + "2" };
    await db
      .update(imApps)
      .set({ identity: other.appId, credentials: other, version: "v4" })
      .where(app);
    assert.deepEqual(await service(() => countData(28)).checkWatch(input), { kind: "quiet" });
    assert.equal((await state())?.snapshot?.baseline, 28);
  });
});
