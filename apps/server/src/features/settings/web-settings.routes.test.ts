/** 通过实际设置接口和任务令牌切换网页服务。测试仅访问本机临时的 SearXNG 服务。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import { WEB_TOOL_PATH } from "@minibot/protocol";
import {
  defaultWebSettings,
  type Bot,
  type Settings,
  type WebSettingsInput,
} from "@minibot/protocol/api";
import { settings } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("网页服务设置和工具调用", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("新增、切换、更新和移除提供方，响应不回显密钥，旧版本不能覆盖新配置", async (ctx) => {
    const deps = await testDeps(t.db);
    const client = testClient(deps.http);
    const save = (web: WebSettingsInput) => client.patch<Settings>("/api/settings", { web });
    const runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    await client.post("/api/setup", {
      name: "设置",
      email: "web@example.com",
      password: "long password",
    });
    const bot = (await client.get<Bot[]>("/api/bots")).body[0]!;
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    await client.post(`/api/chats/${bot.chatId}/messages`, { text: "查找网页" });
    const job = runner.sent.find((message) => message.type === "job")!;
    const query = (body: unknown, token = job.token) =>
      deps.http.request(WEB_TOOL_PATH, {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const read = { kind: "fetch", urls: ["http://127.0.0.1:8383/test?q=1"] };
    assert.equal((await query(read, "invalid")).status, 401);
    assert.equal((await query({ kind: "fetch", urls: ["file:///tmp/text"] })).status, 400);
    assert.deepEqual(await (await query(read)).json(), { kind: "direct" });
    const local = createServer((req, res) => {
      assert.equal(req.headers.authorization, undefined);
      assert.equal(req.url, "/search?q=hello&format=json");
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ results: [{ url: "http://local.lan/", content: "内网结果" }] }));
    });
    local.listen(0, "127.0.0.1");
    await once(local, "listening");
    ctx.after(() => {
      local.closeAllConnections();
      local.close();
    });
    const address = local.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const remote = { id: randomUUID(), kind: "tavily" as const, name: "主服务", baseUrl };
    const self = { id: randomUUID(), kind: "searxng" as const, name: "内网", baseUrl };
    const config = {
      ...defaultWebSettings,
      providers: [remote, self],
      search: self.id,
      fetch: remote.id,
    };
    assert.equal((await save(config)).status, 400);
    const input = { ...config, providers: [{ ...remote, apiKey: "private-fixture" }, self] };
    for (const invalid of [
      { fetch: self.id },
      { search: randomUUID() },
      { providers: [self, self] },
      { providers: [{ ...self, baseUrl: "http://a:b@local/" }] },
    ]) {
      assert.equal((await save({ ...input, ...invalid })).status, 400);
    }
    const first = await save(input);
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.web, { ...config, revision: 1 });
    assert.deepEqual((await client.get<Settings>("/api/settings")).body.web, first.body.web);
    assert.equal((await save(input)).status, 409);
    const results = await query({ kind: "search", queries: ["hello"], count: 2 });
    assert.deepEqual(await results.json(), {
      kind: "results",
      results: [[{ title: "local.lan", url: "http://local.lan/", text: "内网结果" }]],
    });
    const current = first.body.web!;
    assert.equal(
      (await save({ ...current, providers: [{ ...remote, baseUrl: baseUrl + "/other" }, self] }))
        .status,
      400,
    );
    const renamed = await save({ ...current, providers: [{ ...remote, name: "新名称" }, self] });
    assert.equal(renamed.status, 200);
    assert.equal(
      (await t.db.select().from(settings))[0]!.webTools?.providers[0]?.apiKey,
      "private-fixture",
    );
    assert.equal((await save({ ...defaultWebSettings, revision: 2 })).status, 200);
    assert.deepEqual(await (await query(read)).json(), { kind: "direct" });
    runner.receive({ type: "done", jobId: job.jobId, seq: 1, status: "succeeded" });
    await deps.persist.settled();
    assert.equal((await query(read)).status, 401);
  });
});
