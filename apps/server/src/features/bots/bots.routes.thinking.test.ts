import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fauxProvider } from "@earendil-works/pi-ai";
import type { Bot, Provider, ServerEvent } from "@minibot/protocol/api";
import { createModels } from "#core/llm/llm.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "小王", email: "boss@example.com", password: "correct horse" };
const lastJob = (ws: FakeSocket) => ws.sent.filter((m) => m.type === "job").at(-1);

// 按顺序进行：主机 m1 上自动建的「团队助手」。模型 `faux/think` 支持思考，`faux/plain` 不支持。
describe("Bot 的思考强度", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let bot: Bot;
  const events: ServerEvent[] = [];
  let seq = 0;

  const patch = (body: Record<string, unknown>) => web.patch<Bot>(`/api/bots/${bot.id}`, body);
  // 发一条消息，拿到下发的 job，再让它结束，免得下一条消息变成插话。
  async function nextJob() {
    const before = lastJob(host)?.jobId;
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "想一想" });
    const job = lastJob(host);
    assert.notEqual(job.jobId, before);
    host.receive({ type: "done", jobId: job.jobId, seq: ++seq, status: "succeeded" });
    await deps.runs.settled();
    return job;
  }

  test("团队助手首个任务默认按 high 下发，provider 列表标出支持思考的模型", async () => {
    const models = await createModels(mkdtempSync(join(tmpdir(), "minibot-test-pi-")));
    const faux = fauxProvider({
      provider: "faux",
      models: [
        { id: "think", reasoning: true },
        { id: "plain", reasoning: false },
      ],
    });
    models.registerNativeProvider(faux.provider);
    deps = await testDeps(t.db, { models });
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/think" });
    [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    assert.equal(bot.thinking, "high");
    assert.equal((await nextJob()).thinking, "high");
    const providers = (await web.get<Provider[]>("/api/providers")).body;
    const fauxRow = providers.find((p) => p.id === "faux")!;
    assert.deepEqual(fauxRow.thinkingModels, ["faux/think"]);
  });

  test("改成 low：存下、推 changed: bots；不认的值 400 且不改", async () => {
    events.length = 0;
    const ok = await patch({ thinking: "low" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.thinking, "low");
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "bots"));
    for (const bad of ["xhigh", "minimal", "HIGH", "", null, 2]) {
      const res = await patch({ thinking: bad });
      assert.equal(res.status, 400, `thinking: ${JSON.stringify(bad)}`);
    }
    const [now] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    assert.equal(now.thinking, "low");
  });

  test("下发 job：模型支持思考时带上，off 时不带", async () => {
    assert.equal((await nextJob()).thinking, "low");
    await patch({ thinking: "off" });
    assert.equal("thinking" in (await nextJob()), false);
  });

  test("模型不支持思考：job 不带，存的值保留；换回支持的模型照旧生效", async () => {
    await patch({ thinking: "medium", model: "faux/plain" });
    assert.equal("thinking" in (await nextJob()), false);
    const [kept] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    assert.equal(kept.thinking, "medium");
    // 跟随团队默认模型（支持思考）时生效。
    await patch({ model: null });
    assert.equal((await nextJob()).thinking, "medium");
  });
});
