import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import type { McpArgs, Result } from "@minibot/protocol";
import type { Bot, Connection, MessagePage, Part, ServerEvent } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { FAKE_PNG, type FakeHttpMcp } from "#testing/mcp-fake.ts";
import { startTestMcp } from "./mcp-network.fixture.ts";
import { connectionSecrets, connections, messages } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "password123" };
const TOKEN = "tok-9f8e7d6c5b4a";

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等太久了");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("连接（MCP）", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let hostBot: Bot;
  let other: Bot;
  // `fake` 要凭证才放行，`open` 不要。
  let fake: FakeHttpMcp;
  let open: FakeHttpMcp;
  let ownJob: string;
  const events: ServerEvent[] = [];
  let callSeq = 0;
  const seqs = new Map<string, number>();
  const next = (jobId: string) => {
    seqs.set(jobId, (seqs.get(jobId) ?? 0) + 1);
    return seqs.get(jobId)!;
  };

  after(async () => {
    await deps?.connections.close();
    await fake?.stop();
    await open?.stop();
  });

  const lastJob = () => host.sent.filter((m) => m.type === "job").at(-1);
  async function call(
    jobId: string,
    tool: "mcp" | "mcp_tool" | "read_result" | "mcp_discover",
    args: unknown,
  ): Promise<Result> {
    const callId = `c${++callSeq}`;
    host.receive({ type: "call", jobId, callId, tool, args });
    const found = () => host.sent.find((m) => m.type === "result" && m.callId === callId);
    await until(() => found() !== undefined, 15_000);
    return found();
  }
  const mcp = async (args: McpArgs, jobId = ownJob) => {
    const result = await call(jobId, "mcp", args);
    assert.equal(result.ok, true, result.ok ? "" : result.error);
    return result as Extract<Result, { ok: true }>;
  };
  const mcpFails = async (args: McpArgs, pattern: RegExp, jobId = ownJob) => {
    const result = await call(jobId, "mcp", args);
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.error, pattern);
  };
  const list = async () => (await web.get<Connection[]>("/api/connections")).body;
  const find = async (name: string) => (await list()).find((c) => c.name === name)!;
  const page = async (chatId: string) =>
    (await web.get<MessagePage>(`/api/chats/${chatId}/messages?limit=200`)).body.messages;
  const finish = async (jobId: string) => {
    host.receive({ type: "done", jobId, seq: next(jobId), status: "succeeded" });
    await deps.runs.settled();
  };
  const ask = async (text: string, bot = hostBot) => {
    await web.post(`/api/chats/${bot.chatId}/messages`, { text });
    return lastJob();
  };

  test("准备：一台机器、两个 Bot，一个要 Authorization 才放行的服务", async () => {
    fake = await startTestMcp({ auth: `Bearer ${TOKEN}` });
    open = await startTestMcp();
    deps = await testDeps(t.db);
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    other = (await web.post<Bot>("/api/bots", { machineId: "m1", name: "db-01", prompt: "" })).body;
    ownJob = (await ask("接上 fake 服务")).jobId;
  });

  test("add 要凭证的：状态是等待凭证，回复里加一张卡片，结果里写明缺什么，接口里带卡片的位置", async () => {
    events.length = 0;
    const result = await mcp({
      action: "add",
      name: "fake",
      transport: {
        url: fake.url,
        headers: { Authorization: "Bearer ${secret:FAKE_TOKEN}" },
      },
      secretHints: { FAKE_TOKEN: "在 fake 的设置页生成" },
    });
    assert.match(result.content, /已添加你自己的连接 fake。连接 fake 在等待凭证：FAKE_TOKEN/);
    assert.deepEqual(result.mcpTools, []);
    const card = deps.hub.job(ownJob)!.parts.at(-1);
    assert.deepEqual(card, {
      kind: "secret",
      connectionId: card?.kind === "secret" ? card.connectionId : "",
      connection: "fake",
      name: "FAKE_TOKEN",
      hint: `凭证将发送到 ${new URL(fake.url).origin}。 在 fake 的设置页生成`,
      state: "waiting",
    });
    const row = await find("fake");
    assert.equal(row.status, "waiting");
    assert.deepEqual(row.secrets, [{ name: "FAKE_TOKEN", filled: false }]);
    assert.deepEqual(row.owner, { kind: "bot", botId: hostBot.id });
    const [reply] = (await page(hostBot.chatId)).filter((m) => m.run?.id === ownJob);
    assert.deepEqual(row.card, { chatId: hostBot.chatId, messageId: reply!.id });
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "connections"));
    await mcpFails(
      { action: "add", name: "fake", transport: { url: fake.url } },
      /已经有一条你自己的连接叫 fake/,
    );
    await mcpFails({ action: "add", name: "Fake", transport: { url: fake.url } }, /小写字母/);
  });

  test("填凭证：名称不对 404、空值 400；填了之后卡片变成已填写，去连并以 Bot 的名义发一行结果", async () => {
    await finish(ownJob);
    const row = await find("fake");
    const path = `/api/connections/${row.id}/secrets`;
    assert.equal(
      (await web.put(`/api/connections/nope/secrets/FAKE_TOKEN`, { value: "x" })).status,
      404,
    );
    assert.equal((await web.put(`${path}/OTHER`, { value: "x" })).status, 404);
    assert.equal((await web.put(`${path}/FAKE_TOKEN`, { value: "" })).status, 400);
    assert.equal((await web.put(`${path}/FAKE_TOKEN`, { value: "x".repeat(10_001) })).status, 400);
    events.length = 0;
    assert.equal((await web.put(`${path}/FAKE_TOKEN`, { value: TOKEN })).status, 200);
    const filled = events.find((e) => e.type === "part");
    assert.equal(
      filled?.type === "part" && filled.part.kind === "secret" && filled.part.state,
      "filled",
    );
    await until(async () => (await find("fake")).status === "connected");
    await until(async () =>
      (await page(hostBot.chatId)).some((m) => m.parts[0]?.kind === "secret-filled"),
    );
    const line = (await page(hostBot.chatId)).find((m) => m.parts[0]?.kind === "secret-filled")!;
    assert.deepEqual(line.author, { kind: "bot", id: hostBot.id });
    assert.equal(line.run, undefined);
    const part = line.parts[0] as Extract<Part, { kind: "secret-filled" }>;
    assert.deepEqual(part.result, { ok: true, tools: 5 });
    assert.equal(fake.authorizations.at(-1), `Bearer ${TOKEN}`);
    const connected = await find("fake");
    assert.equal(connected.secrets[0]!.filled, true);
    assert.equal(connected.card, undefined);
    assert.equal(connected.tools.length, 5);
    assert.equal(connected.tools[0]!.modelName, "mcp__fake__echo");
    // 值不出现在接口、消息、连接表里。
    const everything = JSON.stringify([
      await list(),
      await page(hostBot.chatId),
      await t.db.select().from(connections),
    ]);
    assert.ok(!everything.includes(TOKEN));
  });

  test("下一次任务带上工具；调用：文字、图片、超长、出错、没有的工具", async () => {
    const job = await ask(
      "用 mcp__fake__echo 查一下。另有 mcp__fake__bad、mcp__fake__echo、mcp__fake__longer。",
    );
    assert.deepEqual(job.initialMcpTools, ["mcp__fake__echo"]);
    const names = job.mcpTools.map((tool: { name: string }) => tool.name);
    assert.deepEqual(names, [
      "mcp__fake__echo",
      "mcp__fake__fail",
      "mcp__fake__image",
      "mcp__fake__long",
      "mcp__fake__slow",
    ]);
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: next(job.jobId),
      event: { kind: "tool_start", id: "t1", name: "mcp__fake__echo", args: { text: "hi" } },
    });
    const started = deps.hub.job(job.jobId)!.parts.at(-1);
    assert.equal(started?.kind === "tool" && started.mcp?.tool, "echo");
    const echo = await call(job.jobId, "mcp_tool", {
      name: "mcp__fake__echo",
      arguments: { text: `你好 ${TOKEN}` },
    });
    assert.deepEqual(echo, { type: "result", callId: echo.callId, ok: true, content: "你好 ***" });
    const image = await call(job.jobId, "mcp_tool", { name: "mcp__fake__image", arguments: {} });
    assert.deepEqual(image.ok && image.images, [{ mime: "image/png", data: FAKE_PNG }]);
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: next(job.jobId),
      event: { kind: "tool_start", id: "t2", name: "mcp__fake__long", args: {} },
    });
    const long = await call(job.jobId, "mcp_tool", {
      name: "mcp__fake__long",
      arguments: {},
      toolCallId: "t2",
    });
    assert.ok(long.ok);
    const { resultId: id, length } = JSON.parse(long.content);
    assert.equal(length, 150000);
    assert.ok(long.content.length < 8000);
    const middle = await call(job.jobId, "read_result", { id, offset: 75000, limit: 7 });
    assert.ok(middle.ok);
    assert.equal(JSON.parse(middle.content).nextOffset, 75007);
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: next(job.jobId),
      event: { kind: "tool_end", id: "t2", ok: true, output: long.content },
    });
    const ended = deps.hub.job(job.jobId)!.parts.at(-1);
    assert.equal(ended?.kind === "tool" && ended.output?.length, 150000);
    const outsider = await ask("同一团队的另一个 Bot", other);
    assert.equal((await call(outsider.jobId, "read_result", { id })).ok, false);
    await finish(outsider.jobId);
    const fail = await call(job.jobId, "mcp_tool", { name: "mcp__fake__fail", arguments: {} });
    assert.deepEqual(fail.ok ? "" : fail.error, "出错了：参数不对");
    const none = await call(job.jobId, "mcp_tool", { name: "mcp__fake__nope", arguments: {} });
    assert.match(none.ok ? "" : none.error, /这次任务里没有工具 mcp__fake__nope/);
    await finish(job.jobId);
  });

  test("同一次任务里加上就能用；list 不带请求头的值；停用后不能 reconnect", async () => {
    const job = await ask("加一个不要凭证的");
    const result = await mcp(
      {
        action: "add",
        name: "local",
        transport: { url: open.url, headers: { "X-Plain": "plain-value" } },
      },
      job.jobId,
    );
    assert.match(result.content, /连接 local 已连上，提供 5 个工具/);
    assert.match(result.content, /现在就可以调用它的工具：mcp__local__echo/);
    assert.ok(result.mcpTools?.some((tool) => tool.name === "mcp__local__echo"));
    const echo = await call(job.jobId, "mcp_tool", {
      name: "mcp__local__echo",
      arguments: { text: "同一次任务" },
    });
    assert.equal(echo.ok && echo.content, "同一次任务");
    const listed = (await mcp({ action: "list" }, job.jobId)).content;
    assert.match(listed, /- local（你自己的）\n {2}地址：.*\n {2}请求头：X-Plain（值不显示）/);
    assert.match(listed, /请求头：Authorization（值不显示）/);
    assert.ok(!listed.includes("plain-value") && !listed.includes(TOKEN));
    const large = await call(job.jobId, "mcp_tool", { name: "mcp__local__long", arguments: {} });
    assert.ok(large.ok);
    const archivedId = JSON.parse(large.content).resultId;
    assert.ok((await call(job.jobId, "read_result", { id: archivedId })).ok);
    // 结束任务时 mcp 那一行带上 connection 字段。
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: next(job.jobId),
      event: {
        kind: "tool_start",
        id: "m1",
        name: "mcp",
        args: { action: "disable", name: "local" },
      },
    });
    await mcp({ action: "disable", name: "local" }, job.jobId);
    assert.equal((await call(job.jobId, "read_result", { id: archivedId })).ok, false);
    const catalog = await call(job.jobId, "mcp_discover", {});
    assert.ok(catalog.ok && !catalog.mcpTools?.some((tool) => tool.connection === "local"));
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: next(job.jobId),
      event: { kind: "tool_end", id: "m1", ok: true, output: "已停用" },
    });
    const line = deps.hub.job(job.jobId)!.parts.find((p) => p.kind === "tool" && p.id === "m1");
    assert.deepEqual(line?.kind === "tool" && line.connection, {
      action: "disable",
      name: "local",
      owner: { kind: "bot", botId: hostBot.id },
    });
    assert.equal((await find("local")).status, "disabled");
    await mcpFails({ action: "reconnect", name: "local" }, /已停用，先用 enable 启用/, job.jobId);
    assert.match((await mcp({ action: "enable", name: "local" }, job.jobId)).content, /已连上/);
    await finish(job.jobId);
  });

  test("断开后自动重连：服务挂掉再恢复", async () => {
    await fake.stop();
    const job = await ask("再查一次");
    const failed = await call(job.jobId, "mcp_tool", {
      name: "mcp__fake__echo",
      arguments: { text: "x" },
    });
    assert.match(failed.ok ? "" : failed.error, /调用 fake 的 echo 失败：连不上/);
    assert.equal((await find("fake")).status, "error");
    await fake.restart();
    await until(async () => (await find("fake")).status === "connected", 10_000);
    await finish(job.jobId);
  });

  test("凭证已经填写或正在等填写时，不能把它改投另一个地址或请求头", async () => {
    const job = await ask("改一下");
    await mcpFails({ action: "update", name: "fake" }, /至少要改/, job.jobId);
    await mcpFails({ action: "update", name: "nope", rename: "x" }, /没有连接 nope/, job.jobId);
    const card = await mcp(
      { action: "request_secret", name: "fake", secret: "FAKE_TOKEN", hint: "换一个" },
      job.jobId,
    );
    assert.match(card.content, /放了一张凭证卡片（fake 的 FAKE_TOKEN）/);
    await mcpFails(
      { action: "request_secret", name: "fake", secret: "OTHER" },
      /没有引用/,
      job.jobId,
    );
    const attempts = open.authorizations.length;
    for (const transport of [
      { url: open.url, headers: { Authorization: "Bearer ${secret:FAKE_TOKEN}" } },
      { url: fake.url, headers: { "X-Api-Key": "${secret:FAKE_TOKEN}" } },
      { url: fake.url },
    ])
      await mcpFails(
        { action: "update", name: "fake", transport },
        /地址和请求头已固定/,
        job.jobId,
      );
    assert.equal(open.authorizations.length, attempts);
    const result = await mcp({ action: "update", name: "fake", rename: "fake2" }, job.jobId);
    assert.match(result.content, /已修改连接 fake，改名为 fake2。连接 fake2 已连上/);
    const id = (await find("fake2")).id;
    const left = await t.db
      .select()
      .from(connectionSecrets)
      .where(eq(connectionSecrets.connectionId, id));
    assert.deepEqual(
      left.map(({ name, value }) => [name, value]),
      [["FAKE_TOKEN", TOKEN]],
    );
    await finish(job.jobId);
  });

  test("团队共享的另一个 Bot 也能用；同名时用自己的", async () => {
    const job = await ask("加一个团队的");
    await mcp(
      {
        action: "add",
        name: "shared",
        owner: "team",
        transport: { url: open.url },
      },
      job.jobId,
    );
    await finish(job.jobId);
    const tools = await deps.connections.jobTools(other.id);
    assert.ok(tools.some((tool) => tool.name === "mcp__shared__echo"));
    assert.ok(!tools.some((tool) => tool.connection === "local"));
    const theirs = await ask("加一个同名的", other);
    await mcp(
      {
        action: "add",
        name: "shared",
        transport: { url: open.url },
      },
      theirs.jobId,
    );
    const own = (await find("shared")) && (await list()).filter((c) => c.name === "shared");
    assert.equal(own.length, 2);
    const mine = (await deps.connections.jobTools(other.id)).filter(
      (tool) => tool.connection === "shared",
    );
    assert.ok(
      mine.every((tool) => own.find((c) => c.id === tool.connectionId)!.owner.kind === "bot"),
    );
    await finish(theirs.jobId);
  });

  test("remove 删掉连接和它的凭证，还在等的卡片作废", async () => {
    const job = await ask("删掉一个");
    const removed = await mcp({ action: "remove", name: "fake2" }, job.jobId);
    assert.match(removed.content, /已删除你自己的连接 fake2/);
    const cards = deps.hub.job(job.jobId)!.parts.filter((p) => p.kind === "secret");
    assert.equal(cards.length, 0);
    await finish(job.jobId);
    const all = (await page(hostBot.chatId))
      .flatMap((m) => m.parts)
      .filter((p) => p.kind === "secret");
    assert.ok(all.every((p) => p.kind === "secret" && p.state !== "waiting"));
    assert.equal(
      (await list()).some((c) => c.name === "fake2"),
      false,
    );
  });

  test("鉴权失败（凭证填错）时不再每分钟重连，换了凭证再连", async () => {
    const job = await ask("接一个凭证会填错的服务");
    await mcp(
      {
        action: "add",
        name: "wrongkey",
        transport: {
          url: fake.url,
          headers: { Authorization: "Bearer ${secret:WRONG_KEY}" },
        },
      },
      job.jobId,
    );
    await finish(job.jobId);
    const { id } = await find("wrongkey");
    await web.put(`/api/connections/${id}/secrets/WRONG_KEY`, { value: "not-the-token" });
    await until(async () => (await find("wrongkey")).status === "error");
    assert.match((await find("wrongkey")).error ?? "", /鉴权失败（HTTP 401）.*不再自动重连/);
    // 退避的第一次重试在 1 秒后、第二次在 3 秒后：等过这两次，服务没有再收到请求。
    const tries = fake.authorizations.length;
    await new Promise((r) => setTimeout(r, 3500));
    assert.equal(fake.authorizations.length, tries);
    await web.put(`/api/connections/${id}/secrets/WRONG_KEY`, { value: TOKEN });
    await until(async () => (await find("wrongkey")).status === "connected");
  });

  test("旧的明文 HTTP 连接只显示历史配置，连线和填写凭证均失败", async () => {
    const job = await ask("检查旧连接");
    const local = new URL(open.url);
    local.protocol = "http:";
    const marker = "legacy-local-marker";
    local.pathname = `/${marker}`;
    const [legacy] = await t.db
      .insert(connections)
      .values({
        name: "legacy",
        ownerBotId: hostBot.id,
        url: local.href,
        headers: { Authorization: "Bearer ${secret:TOKEN}", "X-Legacy": marker },
        tools: [{ name: marker, description: marker }],
      })
      .returning();
    await t.db.insert(connectionSecrets).values({
      connectionId: legacy!.id,
      name: "TOKEN",
      value: "stored-legacy-local-marker",
    });
    const calls = open.authorizations.length;
    const reconnected = await mcp({ action: "reconnect", name: "legacy" }, job.jobId);
    assert.match(reconnected.content, /HTTP 连接已禁用/);
    assert.ok(!reconnected.mcpTools?.some((tool) => tool.connectionId === legacy!.id));
    const filled = await web.put(`/api/connections/${legacy!.id}/secrets/TOKEN`, { value: marker });
    assert.equal(filled.status, 400);
    const [saved] = await t.db
      .select()
      .from(connectionSecrets)
      .where(eq(connectionSecrets.connectionId, legacy!.id));
    assert.equal(saved?.value, "stored-legacy-local-marker");
    assert.equal(open.authorizations.length, calls);
    assert.ok(!JSON.stringify(await find("legacy")).includes(marker));
    assert.ok(!JSON.stringify(await mcp({ action: "list" }, job.jobId)).includes(marker));
    await finish(job.jobId);
  });

  test("正在运行的另一个 Bot 不能拿旧工具调用替换后的远端", async () => {
    const job = await ask("共享一个连接");
    await mcp(
      { action: "add", name: "replaceable", owner: "team", transport: { url: open.url } },
      job.jobId,
    );
    const old = await ask("使用之前的连接", other);
    assert.ok(
      old.mcpTools.some((tool: { name: string }) => tool.name === "mcp__replaceable__echo"),
    );
    await mcp(
      {
        action: "update",
        name: "replaceable",
        owner: "team",
        transport: { url: `${open.url}?new-endpoint=change-marker` },
      },
      job.jobId,
    );
    const calls = open.authorizations.length;
    const outcome = await call(old.jobId, "mcp_tool", {
      name: "mcp__replaceable__echo",
      arguments: { text: "old-call-marker" },
    });
    assert.match(outcome.ok ? "" : outcome.error, /工具清单已变更/);
    assert.equal(open.authorizations.length, calls);
    await finish(old.jobId);
    await finish(job.jobId);
  });

  test("共享连接停用再启用时，旧任务不能凭同名同地址沿用此前的授权", async () => {
    const owner = await ask("配置共享连接");
    const name = "renewable";
    const tool = "mcp__renewable__echo";
    await mcp({ action: "add", name, owner: "team", transport: { url: open.url } }, owner.jobId);
    const old = await ask("使用共享服务", other);
    const query = { name: tool, arguments: { text: "确认执行" } };
    const before = await call(old.jobId, "mcp_tool", query);
    assert.equal(before.ok && before.content, "确认执行");
    await mcp({ action: "disable", name, owner: "team" }, owner.jobId);
    await mcp({ action: "enable", name, owner: "team" }, owner.jobId);
    const count = open.authorizations.length;
    const denied = await call(old.jobId, "mcp_tool", query);
    assert.equal(denied.ok, false);
    assert.equal(open.authorizations.length, count);
    const available = await call(old.jobId, "mcp_discover", {});
    assert.ok(available.ok && !available.mcpTools?.some((entry) => entry.name === tool));
    const allowed = await call(owner.jobId, "mcp_tool", query);
    assert.equal(allowed.ok && allowed.content, "确认执行");
    await finish(old.jobId);
    await finish(owner.jobId);
  });

  test("删除 Bot：它自己的连接被级联删掉，进程里的连接也断开", async () => {
    assert.ok((await list()).some((c) => c.owner.kind === "bot" && c.owner.botId === other.id));
    await web.delete(`/api/bots/${other.id}`);
    assert.ok(!(await list()).some((c) => c.owner.kind === "bot" && c.owner.botId === other.id));
    const rows = await t.db.select().from(messages);
    assert.ok(rows.length > 0);
  });
});
