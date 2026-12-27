import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TeamMemoryArgs } from "@minibot/protocol";
import type { Bot, ServerEvent, TeamMemory } from "@minibot/protocol/api";
import { appendParagraph, replaceOnce } from "./team-memory.service.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

describe("团队记忆的文字处理", () => {
  test("追加：另起一段，和原文之间空一行；原文为空时就是这一段", () => {
    assert.equal(appendParagraph("", "  改配置前先备份  "), "改配置前先备份");
    assert.equal(appendParagraph("  \n", "a"), "a");
    assert.equal(appendParagraph("# 约定\n- 一\n\n\n", "- 二"), "# 约定\n- 一\n\n- 二");
  });

  test("替换：恰好出现一次才换；没找到、出现多次都报错并说明是哪一种", () => {
    assert.equal(replaceOnce("甲乙丙", "乙", "丁"), "甲丁丙");
    assert.throws(() => replaceOnce("甲乙丙", "戊", "丁"), /没有找到/);
    assert.throws(() => replaceOnce("乙甲乙", "乙", "丁"), /出现了 2 次/);
  });

  test("新的为空是删掉那一段：两侧只留一个空行", () => {
    assert.equal(replaceOnce("一\n\n二\n\n三", "二", ""), "一\n\n三");
    assert.equal(replaceOnce("一\n\n二", "二", ""), "一");
    assert.equal(replaceOnce("二\n\n三", "二", ""), "三");
    assert.equal(replaceOnce("二", "二", ""), "");
  });
});

type Result = { type: "result"; callId: string; ok: boolean; content?: string; error?: string };

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 10));
  }
}

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const jobs = (ws: FakeSocket) => ws.sent.filter((m) => m.type === "job");

// 按顺序进行，共用一套依赖：主机 m1 上是「主机」Bot，m2 上是「db-01」，两个 Bot 各有一个执行中的任务。
describe("team_memory 工具", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let other: FakeSocket;
  let hostBot: Bot;
  let db01: Bot;
  let hostJob: string;
  let otherJob: string;
  const events: ServerEvent[] = [];
  let callSeq = 0;

  async function call(jobId: string, args: TeamMemoryArgs, ws = host): Promise<Result> {
    const callId = `c${++callSeq}`;
    ws.receive({ type: "call", jobId, callId, tool: "team_memory", args });
    const found = () => ws.sent.find((m) => m.type === "result" && m.callId === callId) as Result;
    await until(() => found() !== undefined);
    return found();
  }
  const memory = async () => (await web.get<TeamMemory>("/api/memory")).body;

  test("准备", async () => {
    deps = await testDeps(t.db);
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    other = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    db01 = (await web.post<Bot>("/api/bots", { machineId: "m2", name: "db-01", prompt: "" })).body;
    await web.post(`/api/chats/${hostBot.chatId}/messages`, { text: "记一下" });
    await web.post(`/api/chats/${db01.chatId}/messages`, { text: "也记一下" });
    hostJob = jobs(host).at(-1).jobId;
    otherJob = jobs(other).at(-1).jobId;
    assert.deepEqual(await memory(), { text: "", size: 0 });
  });

  test("read：空的时候写明是空的", async () => {
    const result = await call(hostJob, { action: "read" });
    assert.equal(result.ok, true);
    assert.equal(result.content, "团队记忆是空的。");
  });

  test("append：追加一段，记下是哪个 Bot 改的，发 changed: memory，结果里是改完的全文", async () => {
    events.length = 0;
    const before = Date.now();
    const result = await call(hostJob, { action: "append", text: "- 改配置文件之前先备份原文件" });
    assert.equal(result.ok, true, result.error);
    assert.match(result.content!, /以它为准/);
    assert.match(result.content!, /- 改配置文件之前先备份原文件$/);
    const now = await memory();
    assert.equal(now.text, "- 改配置文件之前先备份原文件");
    assert.equal(now.size, Buffer.byteLength(now.text));
    assert.equal(now.updatedBy, hostBot.id);
    assert.ok(now.updatedAt! >= before - 1000);
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "memory"));
    assert.equal((await call(hostJob, { action: "read" })).content, now.text);
    events.length = 0;
    assert.match((await call(hostJob, { action: "append", text: now.text })).content!, /没有变化/);
    assert.deepEqual(await memory(), now);
    assert.equal(
      events.some((e) => e.type === "changed" && e.resource === "memory"),
      false,
    );
  });

  test("replace：换掉一段；没找到、出现多次时失败、不改", async () => {
    await call(otherJob, { action: "append", text: "- 联系人：小王" }, other);
    const ok = await call(otherJob, { action: "replace", old: "小王", new: "小李" }, other);
    assert.equal(ok.ok, true, ok.error);
    assert.equal((await memory()).text, "- 改配置文件之前先备份原文件\n\n- 联系人：小李");
    assert.equal((await memory()).updatedBy, db01.id);

    const missing = await call(hostJob, { action: "replace", old: "小王", new: "小张" });
    assert.equal(missing.ok, false);
    assert.match(missing.error!, /没有找到/);
    const twice = await call(hostJob, { action: "replace", old: "- ", new: "* " });
    assert.equal(twice.ok, false);
    assert.match(twice.error!, /出现了 2 次/);
    assert.equal((await memory()).text, "- 改配置文件之前先备份原文件\n\n- 联系人：小李");

    const removed = await call(hostJob, { action: "replace", old: "- 联系人：小李", new: "" });
    assert.equal(removed.ok, true, removed.error);
    assert.equal((await memory()).text, "- 改配置文件之前先备份原文件");
  });

  test("两个 Bot 同时追加：两条都在", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        i % 2
          ? call(hostJob, { action: "append", text: `- 主机 ${i}` })
          : call(otherJob, { action: "append", text: `- db-01 ${i}` }, other),
      ),
    );
    assert.ok(results.every((r) => r.ok));
    const { text } = await memory();
    for (let i = 0; i < 10; i++)
      assert.ok(text.includes(i % 2 ? `- 主机 ${i}` : `- db-01 ${i}`), text);
    assert.equal(text.split("\n\n").length, 11);
  });

  test("之后开始的任务带上改过的团队记忆", async () => {
    assert.equal(jobs(other)[0].teamMemory, "");
    other.receive({ type: "done", jobId: otherJob, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    await web.post(`/api/chats/${db01.chatId}/messages`, { text: "再来一个" });
    await until(() => jobs(other).length >= 2);
    otherJob = jobs(other).at(-1).jobId;
    assert.match(jobs(other).at(-1).teamMemory, /改配置文件之前先备份原文件/);
  });

  test("参数校验不过的 call 被丢掉，不改", async () => {
    const before = (await memory()).text;
    other.receive({
      type: "call",
      jobId: otherJob,
      callId: "bad",
      tool: "team_memory",
      args: { action: "append", text: "" },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await memory()).text, before);
  });

  test("改它的 Bot 被删之后只留时间", async () => {
    await call(otherJob, { action: "append", text: "- 最后一条" }, other);
    assert.equal((await memory()).updatedBy, db01.id);
    assert.equal((await web.delete(`/api/bots/${db01.id}`)).status, 200);
    const now = await memory();
    assert.equal(now.updatedBy, undefined);
    assert.ok(now.updatedAt);
  });

  test("任务结束后不能再调用", async () => {
    const result = await call(otherJob, { action: "read" }, other);
    assert.equal(result.ok, false);
    assert.match(result.error!, /任务已经结束/);
  });
});
