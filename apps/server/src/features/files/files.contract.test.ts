/**
 * 文件（成果、附件的上传和下载、文件占用）的契约测试：只经网页的 HTTP 接口、任务令牌的 HTTP 接口（交付成果、下载附件）、
 * `/ws` 的事件和假 runner 断言现在的行为。`deliverables.routes.test.ts`、`uploads.routes.test.ts` 已经覆盖了主要流程，
 * 但不少报错只看了状态码或用正则比对；这里补的是这些报错的原文（逐字）、几处校验的先后，以及交付和删除时发出的事件。
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ATTACHMENT_PATH,
  DELIVER_PATH,
  type DeliverResponse,
  FILE_MAX_BYTES,
} from "@minibot/protocol";
import type {
  Artifact,
  Bot,
  Deliverable,
  FileRef,
  FileUsage,
  MessagePage,
  ServerEvent,
  SessionState,
} from "@minibot/protocol/api";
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
const named = (name: string) => ({ "x-file-name": encodeURIComponent(name) });

// 断言状态码和响应体（出错时是 `{ error: 原文 }`）。
const expect = (res: { status: number; body: unknown }, status: number, body: unknown) =>
  assert.deepEqual([res.status, res.body], [status, body]);

// 这一组测试按顺序进行，共用一套 server：主机 m1 上的「主机」Bot。
describe("文件的契约", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let cookie: string;
  let host: FakeSocket;
  let hostBot: Bot;
  let page: FakeSocket;
  let job: { jobId: string; token: string };
  let seq = 0;

  const seen = () => page.sent as ServerEvent[];
  const raw = async (path: string, init: RequestInit = {}) => {
    const res = await deps.http.request(path, init);
    return { status: res.status, body: (await res.json().catch(() => undefined)) as unknown };
  };
  const upload = (headers: Record<string, string>, body: BodyInit, withCookie = true) =>
    raw("/api/uploads", {
      method: "POST",
      headers: { ...(withCookie && { cookie }), ...headers },
      body,
    });
  const deliver = (headers: Record<string, string>, body: BodyInit = "x", token = job.token) =>
    raw(DELIVER_PATH, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "x-tool-call-id": "call-1", ...headers },
      body,
    });
  const startJob = async (text: string, attachments?: string[]) => {
    const sent = await web.post(`/api/chats/${hostBot.chatId}/messages`, {
      text,
      ...(attachments && { attachments }),
    });
    assert.equal(sent.status, 200);
    const last = host.sent.filter((m) => m.type === "job").at(-1);
    job = { jobId: last.jobId, token: last.token };
    seq = 0;
    return last;
  };
  const finish = async () => {
    host.receive({ type: "done", jobId: job.jobId, seq: ++seq, status: "succeeded" });
    await until(async () => {
      const page1 = await web.get<MessagePage>(`/api/chats/${hostBot.chatId}/messages`);
      return page1.body.messages.at(-1)?.run?.status === "succeeded";
    });
  };
  // runner 用这次任务的令牌下载一个附件。
  const download = (id: string, token = job.token) =>
    deps.http.request(`${ATTACHMENT_PATH}/${id}`, {
      headers: { authorization: `Bearer ${token}` },
    });

  test("准备：主机连上，老板建账号，选好默认模型，开一次任务", async () => {
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    const setup = await web.post<SessionState>("/api/setup", boss);
    cookie = setup.setCookie[0]!.split(";")[0]!;
    const who = await deps.authenticate(cookie);
    page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), who!);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    await until(async () => (await web.get<Bot[]>("/api/bots")).body.length === 1);
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    await startJob("写一份报告");
  });

  test("没登录：成果、文件、上传的网页接口都是 401", async () => {
    const guest = testClient(deps.http);
    for (const res of [
      await guest.get("/api/artifacts"),
      await guest.get("/api/deliverables"),
      await guest.get(`/api/bots/${hostBot.id}/deliverables`),
      await guest.delete("/api/deliverables/x"),
      await guest.get("/api/files/usage"),
      await guest.get("/api/files/x"),
      await upload(named("a.txt"), "x", false),
    ])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
  });

  test("交付：令牌最先认；请求头不对时的原文逐字", async () => {
    expect(await deliver({}, "x", "wrong"), 401, { error: "任务令牌无效或任务已结束" });
    expect(await deliver({}), 400, { error: "缺少文件名（X-File-Name）" });
    expect(await deliver({ "x-file-name": encodeURIComponent("  ") }), 400, {
      error: "缺少文件名（X-File-Name）",
    });
    expect(await deliver({ "x-file-name": "%E5%" }), 400, {
      error: "文件名没有按 encodeURIComponent 编码",
    });
    expect(await deliver(named("长".repeat(256))), 400, { error: "文件名不能超过 255 个字符" });
    expect(await deliver({ ...named("a.txt"), "x-tool-call-id": "" }), 400, {
      error: "缺少这次工具调用的 id（X-Tool-Call-Id）",
    });
    expect(await deliver({ ...named("a.txt"), "x-tool-call-id": "x".repeat(201) }), 400, {
      error: "这次工具调用的 id（X-Tool-Call-Id）不能超过 200 个字符",
    });
    expect(await deliver({ ...named("a.txt"), "x-note": "%E5%" }), 400, {
      error: "说明没有按 encodeURIComponent 编码",
    });
    expect(
      await deliver({ ...named("a.txt"), "x-note": encodeURIComponent("说".repeat(501)) }),
      400,
      {
        error: "说明不能超过 500 个字符",
      },
    );
    expect(await deliver(named("big.bin"), new Uint8Array(FILE_MAX_BYTES + 1)), 413, {
      error: "文件超过 20 MB 的上限，没有交付。可以先压缩，或者拆成几个文件分别交付",
    });
    assert.deepEqual((await web.get("/api/deliverables")).body, []);
  });

  test("交付成功：响应是 id、清洗过的文件名和大小、文件 id 和预览方式；先推卡片再发 changed: deliverables", async () => {
    page.sent.length = 0;
    const res = await deliver(
      { ...named(" 周报/本周.md "), "x-note": encodeURIComponent(" 本周 ") },
      "# 周报\n",
    );
    assert.equal(res.status, 200);
    const body = res.body as DeliverResponse;
    assert.deepEqual(typesOf(seen()), ["part", "changed:deliverables"]);
    const card = seen()[0];
    assert.ok(card?.type === "part" && card.part.kind === "deliverable");
    assert.deepEqual(body, {
      id: body.id,
      name: "周报_本周.md",
      size: 9,
      fileId: card.part.file.id,
      preview: "markdown",
    });
    assert.deepEqual(
      { ...card.part, file: { ...card.part.file, id: "" } },
      {
        kind: "deliverable",
        deliverableId: body.id,
        toolCallId: "call-1",
        file: { id: "", name: "周报_本周.md", size: 9, mime: "text/markdown", preview: "markdown" },
        note: "本周",
      },
    );
  });

  test("一次任务交付满 50 个后 429，原文逐字", async () => {
    for (let i = 1; i < 50; i++) assert.equal((await deliver(named(`f${i}.txt`))).status, 200);
    expect(await deliver(named("more.txt")), 429, {
      error: "这次任务已经交付了 50 个文件，不能再交付。把剩下的打包成一个文件，或者留到下一次任务",
    });
    await finish();
    expect(await deliver(named("late.txt")), 401, { error: "任务令牌无效或任务已结束" });
  });

  test("成果列表：before、limit 不对时 400，没有这个 Bot 404，原文逐字", async () => {
    expect(await web.get("/api/deliverables?before=nope"), 400, { error: "before 不是现有的成果" });
    for (const query of ["limit=0", "limit=201", "limit=x", "limit="])
      expect(await web.get(`/api/deliverables?${query}`), 400, {
        error: "limit 要是 1 到 200 之间的整数",
      });
    expect(await web.get("/api/bots/nope/deliverables"), 404, { error: "没有这个 Bot" });
    const all = (await web.get<Deliverable[]>("/api/deliverables")).body;
    assert.equal(all.length, 50);
    assert.deepEqual(
      (await web.get<Deliverable[]>(`/api/bots/${hostBot.id}/deliverables`)).body.map((d) => d.id),
      all.map((d) => d.id),
    );
  });

  test("删除成果：没有这份成果 404；删了之后文件 404，原文逐字；先改卡片再发 changed: deliverables", async () => {
    expect(await web.delete("/api/deliverables/nope"), 404, { error: "没有这份成果" });
    const [latest] = (await web.get<Deliverable[]>("/api/deliverables")).body;
    page.sent.length = 0;
    expect(await web.delete(`/api/deliverables/${latest!.id}`), 200, { ok: true });
    assert.deepEqual(typesOf(seen()), ["part", "changed:deliverables"]);
    const card = seen()[0];
    assert.ok(card?.type === "part" && card.part.kind === "deliverable");
    assert.equal(card.part.removed, true);
    expect(await web.get(`/api/files/${latest!.file.id}`), 404, { error: "文件不存在或已删除" });
    const usage = (await web.get<FileUsage>("/api/files/usage")).body;
    assert.equal(usage.count, 49);
  });

  test("上传：文件名不对时的原文逐字", async () => {
    expect(await upload({ "x-file-name": "%E4%B8" }, "x"), 400, {
      error: "X-File-Name 要用 encodeURIComponent 编码",
    });
    expect(await upload(named("长".repeat(256)), "x"), 400, { error: "文件名不能超过 255 个字符" });
    expect(await upload(named("\u0000\n "), "x"), 400, { error: "文件名不能为空" });
  });

  test("下载附件：令牌不对 401；不在这次任务的附件里 404，原文逐字", async () => {
    const attached = (await upload(named("log.txt"), "日志")).body as FileRef;
    const other = (await upload(named("other.txt"), "别的")).body as FileRef;
    const sent = await startJob("看看日志", [attached.id]);
    assert.deepEqual(
      sent.attachments.map((a: { id: string }) => a.id),
      [attached.id],
    );
    const wrong = await download(attached.id, "wrong");
    assert.deepEqual(
      [wrong.status, await wrong.json()],
      [401, { error: "任务令牌无效或任务已结束" }],
    );
    const outside = await download(other.id);
    assert.deepEqual(
      [outside.status, await outside.json()],
      [404, { error: "没有这个附件，或者它不在这次任务的附件里" }],
    );
    const ok = await download(attached.id);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "日志");
    await finish();
  });

  test("产物库分开归档同名附件和交付文件，版本链接保留原文", async () => {
    const list = async () =>
      (await web.get<Artifact[]>("/api/artifacts")).body.filter(
        (a) => a.versions[0]?.title === "log.txt",
      );
    const [attachment] = await list();
    assert.equal(attachment?.versions[0]?.initiator, boss.name);
    assert.equal(attachment?.versions[0]?.botId, null);
    const file = (await upload(named("log.txt"), "新日志")).body as FileRef;
    await startJob("整理", [file.id]);
    await deliver(named("log.txt"), "第一份");
    await finish();
    const first = (await list()).find((a) => a.versions[0]?.botId === hostBot.id)!;
    assert.equal(first.versions[0]?.source?.chatId, hostBot.chatId);
    assert.equal(first.versions[0]?.initiator, boss.name);
    assert.equal(
      (await web.put("/api/artifacts/project", { key: first.key, project: " 运维 " })).status,
      200,
    );
    await startJob("继续整理");
    await deliver(named("log.txt"), "第二份");
    await finish();
    const groups = await list();
    assert.equal(groups.length, 2);
    const result = groups.find((a) => a.project === "运维")!;
    assert.equal(result.versions.length, 2);
    assert.equal(result.versions[1]?.id, first.versions[0]?.id);
    assert.equal(
      await (
        await deps.http.request("/api/files/" + result.versions[1]!.id, { headers: { cookie } })
      ).text(),
      "第一份",
    );
    assert.equal(groups.find((a) => !a.project)?.versions.length, 2);
    assert.equal(
      (await web.put("/api/artifacts/project", { key: first.key, project: "" })).status,
      200,
    );
    assert.ok((await list()).every((item) => !item.project));
  });
});
