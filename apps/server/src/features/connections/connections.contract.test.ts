/**
 * 连接（MCP）的契约测试：只经网页的 HTTP 接口、`/ws` 的事件和假 runner 的 `call`/`result` 断言现在的行为，MCP 服务用
 * `#testing/mcp-fake.ts` 的 HTTP 假服务。`connections.service.test.ts` 已经覆盖了主要流程，但多用正则比对，
 * 填凭证的报错只看了状态码。
 * 这里补的是报错的原文（逐字）、`mcp` 工具每个动作的结果和报错原文、失败时不发事件，以及经别的机器上的 runner 发起的调用。
 */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import type { McpArgs } from "@minibot/protocol";
import type { Bot, Connection, Part, ServerEvent, SessionState } from "@minibot/protocol/api";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { type FakeHttpMcp } from "#testing/mcp-fake.ts";
import { startTestMcp } from "./mcp-network.fixture.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const TOKEN = "tok-contract-1234";
const TOOLS = ["echo", "fail", "image", "long", "slow"];

type Result = {
  type: "result";
  callId: string;
  ok: boolean;
  content?: string;
  error?: string;
  mcpTools?: { name: string }[];
};
type Job = { jobId: string; ws: FakeSocket };

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等的事情一直没有发生");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const toolNames = (connection: string) => TOOLS.map((tool) => `mcp__${connection}__${tool}`);

// 连接的设置。
const http = (url: string, headers?: Record<string, string>) => ({
  url,
  ...(headers && { headers }),
});

// 这一组测试按顺序进行，共用一套 server：主机 m1 上的「主机」Bot、file-server（m2）上的「远处」Bot 各有一次执行中的任务。
// `open` 是不要凭证的假服务，`locked` 要 `Authorization: Bearer <TOKEN>` 才放行。
describe("连接的契约", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let page: FakeSocket;
  let open: FakeHttpMcp;
  let locked: FakeHttpMcp;
  let hostJob: Job;
  let farJob: Job;
  let hostBot: Bot;
  let callSeq = 0;

  after(async () => {
    // 先删掉还连着的连接（断开进程里的客户端），再停假服务。
    for (const name of ["open", "renamed", "locked", "stale"])
      if (hostJob) await call(hostJob, "mcp", { action: "remove", name }).catch(() => {});
    await open?.stop();
    await locked?.stop();
  });

  async function call(job: Job, tool: "mcp" | "mcp_tool", args: unknown): Promise<Result> {
    const callId = `c${++callSeq}`;
    job.ws.receive({ type: "call", jobId: job.jobId, callId, tool, args });
    const found = () =>
      job.ws.sent.find((m) => m.type === "result" && m.callId === callId) as Result | undefined;
    await until(() => found() !== undefined, 15_000);
    return found()!;
  }
  const mcp = (args: McpArgs, job = hostJob) => call(job, "mcp", args);
  const fails = async (args: McpArgs, error: string, job = hostJob) => {
    const result = await mcp(args, job);
    assert.deepEqual(result, { type: "result", callId: result.callId, ok: false, error });
  };
  const connectionEvents = () =>
    (page.sent as ServerEvent[]).filter(
      (e) => e.type === "changed" && e.resource === "connections",
    );
  const list = async () => (await web.get<Connection[]>("/api/connections")).body;
  const find = async (name: string) => (await list()).find((c) => c.name === name)!;
  const startJob = async (bot: Bot, ws: FakeSocket): Promise<Job> => {
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "连接" });
    return { jobId: ws.sent.filter((m) => m.type === "job").at(-1).jobId, ws };
  };

  test("准备：两台机器、两个 Bot 各有一次任务，两个假的 MCP 服务", async () => {
    open = await startTestMcp();
    locked = await startTestMcp({ auth: `Bearer ${TOKEN}` });
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    const host = await joinRunner(deps.hub);
    const fileServer = await joinRunner(deps.hub, {
      machineId: "m2",
      name: "file-server",
      host: false,
    });
    const setup = await web.post<SessionState>("/api/setup", boss);
    const who = await deps.authenticate(setup.setCookie[0]!.split(";")[0]!);
    page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), who!);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    await until(async () => (await web.get<Bot[]>("/api/bots")).body.length === 1);
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const far = (await web.post<Bot>("/api/bots", { machineId: "m2", name: "远处", prompt: "" }))
      .body;
    hostJob = await startJob(hostBot, host);
    farJob = await startJob(far, fileServer);
  });

  test("list：没有能用的连接时写明没有；GET /connections 没登录 401", async () => {
    const res = await mcp({ action: "list" });
    assert.deepEqual(res, {
      type: "result",
      callId: res.callId,
      ok: true,
      content: "你还没有能用的连接。",
    });
    const guest = await testClient(deps.http).get("/api/connections");
    assert.deepEqual([guest.status, guest.body], [401, { error: "请先登录" }]);
    assert.deepEqual(await list(), []);
  });

  test("add：名称和设置不对时的原文逐字，不建、不发事件", async () => {
    page.sent.length = 0;
    const stdio = { ...http(open.url), kind: "stdio", command: "synthetic-marker" };
    const cases: [McpArgs, string][] = [
      [
        { action: "add", name: "Open", transport: http(open.url) },
        "连接的名称只能用小写字母、数字和连字符，不能以连字符开头或结尾，也不能有连续的连字符：Open",
      ],
      [
        { action: "add", name: "a".repeat(33), transport: http(open.url) },
        `连接的名称最多 32 个字符：${"a".repeat(33)}`,
      ],
      [
        { action: "add", name: "x", transport: http("ftp://a") },
        "地址要是 https:// 开头的完整地址",
      ],
      [
        { action: "add", name: "x", transport: http("http://127.0.0.1/mcp") },
        "远程 MCP 连接只支持 HTTPS，HTTP 连接已禁用",
      ],
      [{ action: "add", name: "x", transport: stdio }, "本地命令 MCP 没有受支持的沙箱，当前已禁用"],
      [
        { action: "add", name: "x", transport: http("https://a/?t=${secret:T}") },
        "地址里不能写 ${…}：凭证放在请求头里，如 Authorization: Bearer ${secret:TOKEN}",
      ],
      [
        { action: "add", name: "x", transport: http(open.url, { "a b": "x" }) },
        "请求头的名称不对：a b",
      ],
      [
        { action: "add", name: "x", transport: http(open.url, { A: "${secret:gh}" }) },
        "请求头 A 里的 ${secret:gh} 写得不对：名称只能用大写字母、数字和下划线，以字母开头，最多 64 个字符",
      ],
      [
        { action: "add", name: "x", transport: http(open.url, { A: "${secret:GH" }) },
        "请求头 A 里的 ${secret:…} 没有写完整",
      ],
      [
        { action: "add", name: "x", transport: http(open.url, { A: "a\nb" }) },
        "请求头 A 的值里不能有换行",
      ],
      [
        { action: "add", name: "x", transport: http(open.url, { A: "${env:HOME}" }) },
        "请求头 A 里不能写 ${env:…}：要成员提供的凭证写成 ${secret:NAME}，不敏感的内容直接写值",
      ],
      [
        {
          action: "add",
          name: "x",
          transport: http(open.url),
          secretHints: { NOPE: "去哪里拿" },
        },
        "secretHints 里的 NOPE 没有在设置里以 ${secret:NOPE} 引用",
      ],
      [
        {
          action: "add",
          name: "x",
          transport: http(open.url, { A: "${secret:T}" }),
          secretHints: { T: "长".repeat(501) },
        },
        "secretHints 里每条说明最多 500 个字符",
      ],
    ];
    for (const [args, error] of cases) await fails(args, error);
    assert.deepEqual(connectionEvents(), []);
    assert.deepEqual(await list(), []);
  });

  test("add：连上的结果逐字，带回这次任务能用的工具；发 changed: connections", async () => {
    page.sent.length = 0;
    const result = await mcp({
      action: "add",
      name: "open",
      transport: { url: open.url },
    });
    assert.deepEqual(
      { ...result, mcpTools: result.mcpTools?.map((tool) => tool.name) },
      {
        type: "result",
        callId: result.callId,
        ok: true,
        content: `已添加你自己的连接 open。连接 open 已连上，提供 5 个工具。\n这次任务里现在就可以调用它的工具：${toolNames("open").join("、")}。`,
        mcpTools: toolNames("open"),
      },
    );
    assert.ok(connectionEvents().length >= 1);
    await fails(
      { action: "add", name: "open", transport: { url: open.url } },
      "已经有一条你自己的连接叫 open，要改它用 update",
    );
    const connection = await find("open");
    assert.deepEqual(
      [connection.status, connection.owner, connection.enabled, connection.secrets],
      ["connected", { kind: "bot", botId: hostBot.id }, true, []],
    );
  });

  test("add 要凭证的：结果逐字，回复里加一张卡片并推给网页", async () => {
    page.sent.length = 0;
    const result = await mcp({
      action: "add",
      name: "locked",
      owner: "team",
      transport: {
        url: locked.url,
        headers: { Authorization: "Bearer ${secret:LOCKED_TOKEN}" },
      },
      secretHints: { LOCKED_TOKEN: "  在设置页生成  " },
    });
    assert.equal(
      result.content,
      "已添加团队共享的连接 locked。连接 locked 在等待凭证：LOCKED_TOKEN。已经在你的回复里放了凭证卡片，成员填好后 server 会自动去连，填完的结果会出现在对话里；不要让成员把值发在对话里。",
    );
    const connection = await find("locked");
    const card = (page.sent as ServerEvent[]).find(
      (e) => e.type === "part" && e.part.kind === "secret",
    );
    assert.ok(card?.type === "part");
    assert.deepEqual(card.part, {
      kind: "secret",
      connectionId: connection.id,
      connection: "locked",
      name: "LOCKED_TOKEN",
      hint: `凭证将发送到 ${new URL(locked.url).origin}。 在设置页生成`,
      state: "waiting",
    } satisfies Part);
    assert.equal(connection.status, "waiting");
    assert.deepEqual(connection.secrets, [{ name: "LOCKED_TOKEN", filled: false }]);
  });

  test("list：结果逐字，不带请求头的值", async () => {
    const res = await mcp({ action: "list" });
    assert.equal(
      res.content,
      [
        "- locked（团队共享的）",
        `  地址：${new URL(locked.url).origin}`,
        "  请求头：Authorization（值不显示）",
        "  凭证：LOCKED_TOKEN",
        "  状态：等待凭证（还缺 LOCKED_TOKEN）",
        "- open（你自己的）",
        `  地址：${new URL(open.url).origin}`,
        "  状态：已连上",
        `  工具：${TOOLS.join("、")}`,
      ].join("\n"),
    );
  });

  test("PUT /connections/:id/secrets/:name：先校验值，再看连接和凭证名；原文逐字", async () => {
    const { id } = await find("locked");
    const path = `/api/connections/${id}/secrets`;
    const cases: [string, unknown, number, string][] = [
      ["/api/connections/nope/secrets/LOCKED_TOKEN", {}, 400, "请填写凭证"],
      [`${path}/LOCKED_TOKEN`, { value: "" }, 400, "请填写凭证"],
      [`${path}/LOCKED_TOKEN`, { value: 42 }, 400, "请填写凭证"],
      [`${path}/LOCKED_TOKEN`, { value: "x".repeat(10_001) }, 400, "凭证不能超过 10000 个字符"],
      [`${path}/LOCKED_TOKEN`, "x", 400, "请求体必须是一个 JSON 对象"],
      [
        "/api/connections/nope/secrets/LOCKED_TOKEN",
        { value: "x" },
        404,
        "没有这条连接，可能已经被删了",
      ],
      [`${path}/OTHER`, { value: "x" }, 404, "这条连接已经不需要这个凭证了"],
    ];
    page.sent.length = 0;
    for (const [url, body, status, error] of cases) {
      const res = await web.put(url, body);
      assert.deepEqual([res.status, res.body], [status, { error }], url);
    }
    assert.deepEqual(connectionEvents(), []);
    const guest = await testClient(deps.http).put(`${path}/LOCKED_TOKEN`, { value: TOKEN });
    assert.deepEqual([guest.status, guest.body], [401, { error: "请先登录" }]);

    const filled = await web.put(`${path}/LOCKED_TOKEN`, { value: TOKEN });
    assert.deepEqual([filled.status, filled.body], [200, { ok: true }]);
    assert.ok(connectionEvents().length >= 1);
    await until(async () => (await find("locked")).status === "connected");
    const connected = await find("locked");
    assert.equal(connected.secrets[0]!.filled, true);
    assert.ok(!JSON.stringify(await list()).includes(TOKEN));
  });

  test("request_secret：结果逐字；没引用的凭证、说明太长的原文逐字", async () => {
    const res = await mcp({
      action: "request_secret",
      name: "locked",
      secret: "LOCKED_TOKEN",
      hint: "换一个",
    });
    assert.equal(
      res.content,
      "已经在你的回复里放了一张凭证卡片（locked 的 LOCKED_TOKEN）。成员填好后新值会替换旧值，server 随即重新连接，结果会出现在对话里。不要让成员把值发在对话里。",
    );
    await fails(
      { action: "request_secret", name: "locked", secret: "OTHER" },
      "连接 locked 的设置里没有引用 ${secret:OTHER}，先用 update 把它写进请求头",
    );
    await fails(
      { action: "request_secret", name: "locked", secret: "LOCKED_TOKEN", hint: "长".repeat(501) },
      "hint 最多 500 个字符",
    );
  });

  test("找不到连接：按写没写归属有三种原文", async () => {
    await fails({ action: "remove", name: "nope" }, "没有连接 nope，用 list 看你能用的连接");
    await fails({ action: "disable", name: "nope" }, "没有连接 nope，用 list 看你能用的连接");
    await fails(
      { action: "update", name: "nope", rename: "x" },
      "没有连接 nope，用 list 看你能用的连接",
    );
    await fails(
      { action: "enable", name: "open", owner: "team" },
      "没有团队共享的连接 open，用 list 看你能用的连接",
    );
    await fails(
      { action: "reconnect", name: "locked", owner: "bot" },
      "没有你自己的连接 locked，用 list 看你能用的连接",
    );
  });

  test("update：至少改一项；改名的结果逐字，带回工具清单", async () => {
    await fails({ action: "update", name: "open" }, "update 至少要改 transport 或 rename 中的一项");
    page.sent.length = 0;
    const renamed = await mcp({ action: "update", name: "open", rename: "renamed" });
    assert.equal(
      renamed.content,
      `已修改连接 open，改名为 renamed。连接 renamed 已连上，提供 5 个工具。\n这次任务里现在就可以调用它的工具：${toolNames("renamed").join("、")}。`,
    );
    assert.deepEqual(
      renamed.mcpTools
        ?.filter((tool) => tool.name.startsWith("mcp__renamed__"))
        .map((tool) => tool.name),
      toolNames("renamed"),
    );
    assert.ok(connectionEvents().length >= 1);
  });

  test("disable、reconnect、enable：结果逐字；停用的不能 reconnect", async () => {
    page.sent.length = 0;
    const disabled = await mcp({ action: "disable", name: "renamed" });
    assert.equal(disabled.content, "已停用连接 renamed，它的工具不再交给你。");
    assert.ok(!disabled.mcpTools?.some((tool) => tool.name.startsWith("mcp__renamed__")));
    assert.ok(connectionEvents().length >= 1);
    assert.equal((await find("renamed")).status, "disabled");
    await fails({ action: "reconnect", name: "renamed" }, "连接 renamed 已停用，先用 enable 启用");
    // 停用后这次任务的清单里已经没有它的工具。
    const gone = await call(hostJob, "mcp_tool", { name: "mcp__renamed__echo", arguments: {} });
    assert.deepEqual(gone, {
      type: "result",
      callId: gone.callId,
      ok: false,
      error: "这次任务里没有工具 mcp__renamed__echo",
    });

    const enabled = await mcp({ action: "enable", name: "renamed" });
    assert.equal(
      enabled.content,
      `已启用连接 renamed。连接 renamed 已连上，提供 5 个工具。\n这次任务里现在就可以调用它的工具：${toolNames("renamed").join("、")}。`,
    );
    const reconnected = await mcp({ action: "reconnect", name: "renamed" });
    assert.equal(reconnected.content, "已重新连接 renamed。连接 renamed 已连上，提供 5 个工具。");
    assert.ok(reconnected.mcpTools?.some((tool) => tool.name === "mcp__renamed__echo"));
  });

  test("mcp_tool：调用的结果原样给出；服务报错时失败，原文是服务给的", async () => {
    const echo = await call(hostJob, "mcp_tool", {
      name: "mcp__renamed__echo",
      arguments: { text: "你好" },
    });
    assert.deepEqual(echo, { type: "result", callId: echo.callId, ok: true, content: "你好" });
    const failed = await call(hostJob, "mcp_tool", { name: "mcp__renamed__fail", arguments: {} });
    assert.deepEqual(failed, {
      type: "result",
      callId: failed.callId,
      ok: false,
      error: "出错了：参数不对",
    });
  });

  test("mcp_tool：服务停了之后第一次调用写明连不上，之后写明现在没有连上", async () => {
    const stale = await mcp({
      action: "add",
      name: "stale",
      transport: { url: open.url },
    });
    assert.equal(stale.ok, true);
    await open.stop();
    const first = await call(hostJob, "mcp_tool", {
      name: "mcp__stale__echo",
      arguments: { text: "x" },
    });
    assert.equal(first.ok, false);
    assert.ok(first.error!.startsWith("调用 stale 的 echo 失败：连不上"), first.error);
    const second = await call(hostJob, "mcp_tool", {
      name: "mcp__stale__echo",
      arguments: { text: "x" },
    });
    assert.equal(second.ok, false);
    assert.ok(
      second.error!.startsWith("连接 stale 现在没有连上（出错：连接断开：连不上"),
      second.error,
    );
    assert.ok(second.error!.endsWith("），用 mcp 的 list 看它的状态"), second.error);
    await open.restart();
  });

  test("别的机器上的 Bot 也能加连接；它自己的连接别的 Bot 看不到", async () => {
    const added = await mcp(
      { action: "add", name: "far-http", transport: { url: open.url } },
      farJob,
    );
    assert.ok(
      added.content!.startsWith("已添加你自己的连接 far-http。连接 far-http 已连上"),
      added.content,
    );
    // 主机 Bot 看不到别的 Bot 自己的连接。
    await fails(
      { action: "remove", name: "far-http" },
      "没有连接 far-http，用 list 看你能用的连接",
    );
    const removed = await mcp({ action: "remove", name: "far-http" }, farJob);
    assert.equal(removed.content, "已删除你自己的连接 far-http，它的凭证也一起删了。");
  });

  test("remove：结果逐字，还在等的卡片作废；发 changed: connections", async () => {
    await mcp({ action: "request_secret", name: "locked", secret: "LOCKED_TOKEN" });
    page.sent.length = 0;
    const removed = await mcp({ action: "remove", name: "locked" });
    assert.equal(removed.content, "已删除团队共享的连接 locked，它的凭证也一起删了。");
    assert.ok(connectionEvents().length >= 1);
    const voided = (page.sent as ServerEvent[]).filter(
      (e) => e.type === "part" && e.part.kind === "secret",
    );
    assert.ok(voided.length >= 1);
    assert.ok(
      voided.every((e) => e.type === "part" && e.part.kind === "secret" && e.part.state === "void"),
    );
    assert.equal(
      (await list()).some((c) => c.name === "locked"),
      false,
    );
  });
});
