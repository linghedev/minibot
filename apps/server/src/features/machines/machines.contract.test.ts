/**
 * 机器的契约测试：只经 HTTP 接口、`/ws` 的事件和假 runner 断言现在的行为。
 * `machines.routes.test.ts`、`machine-auth.service.test.ts`、`persist.service.test.ts` 已经覆盖了列表、改名、移除和握手；这里补的是
 * 请求体不是对象时的原文，以及经真正的对话下发一次任务时，机器列表里的 `running`、`lastRun` 和发出的事件。
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Machine, ServerEvent, SessionState } from "@minibot/protocol/api";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等的事情一直没有发生");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const typesOf = (list: ServerEvent[]) =>
  list.map((e) => (e.type === "changed" ? `changed:${e.resource}` : e.type));

// 这一组测试按顺序进行，共用一套 server：主机 m1，file-server（m2）上有「备份助手」。
describe("机器的契约", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let fileServer: FakeSocket;
  let backup: Bot;
  let page: FakeSocket;

  const machine = async (id: string) =>
    (await web.get<Machine[]>("/api/machines")).body.find((m) => m.id === id)!;
  const seen = () => page.sent as ServerEvent[];

  test("准备：两台机器连上，老板建账号，在 m2 上建一个 Bot", async () => {
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    await joinRunner(deps.hub);
    fileServer = await joinRunner(deps.hub, {
      machineId: "m2",
      name: "file-server",
      host: false,
    });
    const setup = await web.post<SessionState>("/api/setup", boss);
    const who = await deps.authenticate(setup.setCookie[0]!.split(";")[0]!);
    page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), who!);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    const created = await web.post<Bot>("/api/bots", {
      machineId: "m2",
      name: "备份助手",
      prompt: "",
    });
    assert.equal(created.status, 200);
    backup = created.body;
    await deps.persist.settled();
  });

  test("PATCH /machines/:id：请求体不是对象 400，不发事件", async () => {
    page.sent.length = 0;
    const res = await web.patch("/api/machines/m2", ["file-server"]);
    assert.deepEqual([res.status, res.body], [400, { error: "请求体必须是一个 JSON 对象" }]);
    const wrongType = await web.patch("/api/machines/m2", { name: 42 });
    assert.deepEqual([wrongType.status, wrongType.body], [400, { error: "请填写名称" }]);
    assert.deepEqual(seen(), []);
    assert.equal((await machine("m2")).name, "file-server");
  });

  test("下发一次任务：执行中 running 是 1、lastRun 是 running；结束后 running 归零、lastRun 是 succeeded", async () => {
    const before = Date.now();
    page.sent.length = 0;
    const sent = await web.post(`/api/chats/${backup.chatId}/messages`, { text: "看看磁盘" });
    assert.equal(sent.status, 200);
    const job = fileServer.sent.filter((m) => m.type === "job").at(-1);
    assert.ok(job, "任务下发到了 m2");
    // 成员的消息、Bot 那条空的回复、执行中的任务数变了，最后是发消息的人自己读到了这条。
    assert.deepEqual(typesOf(seen()), [
      "message",
      "message",
      "changed:machines",
      "changed:bots",
      "read",
    ]);

    const running = await machine("m2");
    assert.equal(running.running, 1);
    assert.equal(running.lastRun?.status, "running");
    assert.ok(running.lastRun!.at >= before - 1000);
    assert.equal((await machine("m1")).running, 0);

    page.sent.length = 0;
    fileServer.receive({
      type: "done",
      jobId: job.jobId,
      seq: 1,
      status: "succeeded",
    });
    const acknowledged = () =>
      fileServer.sent.some((event) => event.type === "ack" && event.jobId === job.jobId);
    assert.equal(acknowledged(), false);
    await until(acknowledged);
    assert.deepEqual(fileServer.sent.at(-1), { type: "ack", jobId: job.jobId });
    await deps.persist.settled();
    const ended = await machine("m2");
    assert.equal(ended.running, 0);
    assert.equal(ended.lastRun?.status, "succeeded");
    assert.deepEqual(typesOf(seen()), ["run", "changed:machines", "changed:bots"]);
  });

  test("机器断开：发 machine 下线事件，lastSeenAt 和列表里的一致；online 变成 false", async () => {
    page.sent.length = 0;
    fileServer.close();
    await until(() => seen().some((e) => e.type === "machine"));
    const offline = await machine("m2");
    assert.equal(offline.online, false);
    assert.deepEqual(
      seen().filter((e) => e.type === "machine"),
      [{ type: "machine", machineId: "m2", online: false, lastSeenAt: offline.lastSeenAt }],
    );
  });
});
