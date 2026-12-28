import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { ATTACHMENT_PATH, ATTACHMENTS_MAX, FILE_MAX_BYTES, type Job } from "@minibot/protocol";
import type { Bot, Chat, FileRef, Message, MessagePage, ServerEvent } from "@minibot/protocol/api";
import { eq, sql } from "drizzle-orm";
import { files, messageAttachments, settings } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { UPLOAD_TTL_MS } from "./files.service.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const jobs = (ws: FakeSocket): Job[] => ws.sent.filter((m) => m.type === "job");
const done = (ws: FakeSocket, jobId: string) =>
  ws.receive({ type: "done", jobId, seq: 1, status: "succeeded" });
const wang = { name: "小王", email: "wang@example.com", password: "correct horse" };

describe("附件：上传、随消息发出、交给 Bot", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let app: TestDeps["http"];
  let host: FakeSocket;
  let hostBot: Bot;
  let bossCookie = "";
  let wangCookie = "";
  const events: ServerEvent[] = [];

  async function request(path: string, init: RequestInit & { cookie?: string | undefined } = {}) {
    const headers = new Headers(init.headers);
    const cookie = init.cookie ?? bossCookie;
    if (cookie) headers.set("cookie", cookie);
    // 请求体是流时 fetch 要求写明 `duplex`。
    return app.request(path, { ...init, headers, duplex: "half" } as RequestInit);
  }
  async function json<T>(path: string, init: RequestInit & { cookie?: string | undefined } = {}) {
    const res = await request(path, init);
    return { status: res.status, body: (await res.json()) as T };
  }
  const upload = (name: string, body: BodyInit, cookie?: string) =>
    json<FileRef>("/api/uploads", {
      method: "POST",
      body,
      cookie,
      headers: { "x-file-name": encodeURIComponent(name), "content-type": "text/plain" },
    });
  const send = (chatId: string, body: unknown, cookie?: string) =>
    json<Message>(`/api/chats/${chatId}/messages`, {
      method: "POST",
      body: JSON.stringify(body),
      cookie,
      headers: { "content-type": "application/json" },
    });
  const download = (token: string, id: string) =>
    app.request(`${ATTACHMENT_PATH}/${id}`, { headers: { authorization: `Bearer ${token}` } });

  test("准备：两个成员、主机 Bot、默认模型", async () => {
    deps = await testDeps(t.db);
    app = deps.http;
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    host = await joinRunner(deps.hub);
    await deps.persist.settled();
    const setup = await app.request("/api/setup", {
      method: "POST",
      body: JSON.stringify(boss),
      headers: { "content-type": "application/json" },
    });
    bossCookie = setup.headers.getSetCookie()[0]!.split(";")[0]!;
    const invite = await json<{ token: string }>("/api/invites", { method: "POST" });
    const token = invite.body.token;
    const accepted = await app.request(`/api/invites/${token}/accept`, {
      method: "POST",
      body: JSON.stringify(wang),
      headers: { "content-type": "application/json" },
    });
    assert.equal(accepted.status, 200);
    wangCookie = accepted.headers.getSetCookie()[0]!.split(";")[0]!;
    hostBot = (await json<Bot[]>("/api/bots")).body[0]!;
    await t.db.update(settings).set({ defaultModel: "faux/m" });
  });

  test("上传：没登录 401；没有文件名 400；超过 20 MB 413，不留下任何东西", async () => {
    assert.equal((await upload("a.log", "x", "")).status, 401);
    const noName = await json("/api/uploads", { method: "POST", body: "x" });
    assert.deepEqual(noName, { status: 400, body: { error: "请在 X-File-Name 里写文件名" } });
    const badName = await json("/api/uploads", {
      method: "POST",
      body: "x",
      headers: { "x-file-name": "%E4%B8" },
    });
    assert.equal(badName.status, 400);
    assert.equal((await upload("\u0000\n", "x")).status, 400);
    assert.equal((await upload("长".repeat(256), "x")).status, 400);

    const before = (await t.db.select().from(files)).length;
    const big = new Uint8Array(FILE_MAX_BYTES + 1);
    const tooBig = await upload("big.bin", big);
    assert.deepEqual(tooBig, { status: 413, body: { error: "文件超过 20 MB 的上限" } });
    // 不声明长度、边传边数的也一样。
    const streamed = await upload(
      "big.bin",
      new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(1024 * 1024));
        },
      }),
    );
    assert.equal(streamed.status, 413);
    assert.equal((await t.db.select().from(files)).length, before);
    // 刚好 20 MB 可以。
    assert.equal((await upload("edge.bin", new Uint8Array(FILE_MAX_BYTES))).status, 200);
  });

  test("上传：文件名清洗，类型按内容和文件名定，不信浏览器声明的", async () => {
    const log = await upload("../../var/log/错误 日志.log", "2026-12-18 502 Bad Gateway\n");
    assert.equal(log.status, 200);
    assert.deepEqual(
      { ...log.body, id: "" },
      {
        id: "",
        name: ".._.._var_log_错误 日志.log",
        size: 27,
        mime: "text/plain",
        preview: "text",
      },
    );
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const image = await upload("截图.txt", png);
    assert.deepEqual([image.body.mime, image.body.preview], ["image/png", "image"]);
    const html = await upload("page.html", "<script>alert(1)</script>");
    // HTML 记成原来的类型，网页在沙箱 iframe 里渲染；server 预览时仍按纯文本返回。
    assert.deepEqual([html.body.mime, html.body.preview], ["text/html", "html"]);
    const [row] = await t.db.select().from(files).where(eq(files.id, log.body.id));
    assert.ok(row!.uploadedBy);
  });

  test("发消息：只能带自己上传的、存在的、没用过的，最多 10 个；带附件时文字可以为空", async () => {
    const mine = await upload("a.log", "a");
    const theirs = await upload("b.log", "b", wangCookie);
    const check = async (body: unknown, status: number, error: string) => {
      const res = await send(hostBot.chatId, body);
      assert.deepEqual([res.status, res.body], [status, { error }]);
    };
    await check({ text: "hi", attachments: "x" }, 400, "附件要是文件 id 的列表");
    await check({ text: "hi", attachments: [1] }, 400, "附件要是文件 id 的列表");
    await check({ text: "hi", attachments: ["nope"] }, 400, "附件不存在或已过期，请重新上传");
    await check(
      { text: "hi", attachments: [theirs.body.id] },
      400,
      "附件不存在或已过期，请重新上传",
    );
    await check(
      { text: "hi", attachments: [mine.body.id, mine.body.id] },
      400,
      "附件里有重复的文件",
    );
    const eleven = await Promise.all(
      Array.from({ length: ATTACHMENTS_MAX + 1 }, (_, i) => upload(`f${i}.txt`, `${i}`)),
    );
    await check(
      { text: "", attachments: eleven.map((f) => f.body.id) },
      400,
      "一条消息最多带 10 个附件",
    );
    await check({ text: "" }, 400, "请填写消息");

    // 十个附件、没有文字：存下消息，主机 Bot 收到任务和附件清单。
    events.length = 0;
    const ten = eleven.slice(0, ATTACHMENTS_MAX).map((f) => f.body.id);
    const sent = await send(hostBot.chatId, { text: "", attachments: ten });
    assert.equal(sent.status, 200);
    assert.deepEqual(
      sent.body.attachments?.map((f) => f.id),
      ten,
    );
    const pushed = events.find((e) => e.type === "message") as Extract<
      ServerEvent,
      { type: "message" }
    >;
    assert.deepEqual(pushed.message, sent.body);
    const job = jobs(host).at(-1)!;
    assert.deepEqual(
      job.attachments.map((a) => [a.id, a.messageId, a.name, a.size, a.mime]),
      eleven
        .slice(0, ATTACHMENTS_MAX)
        .map((f) => [f.body.id, sent.body.id, f.body.name, f.body.size, "text/plain"]),
    );
    assert.match(job.prompt, /对你说：\n\n（只发了附件，没有文字）$/);

    // 用过的不能再用。
    await check(
      { text: "再发一次", attachments: [ten[0]] },
      409,
      "附件「f0.txt」已经发过了，请重新上传",
    );

    // 取消息时带着附件，按附上的顺序。
    const page = (await json<MessagePage>(`/api/chats/${hostBot.chatId}/messages`)).body;
    const stored = page.messages.find((m) => m.id === sent.body.id)!;
    assert.deepEqual(stored.attachments, sent.body.attachments);
    assert.ok(page.messages.filter((m) => m.author.kind === "bot").every((m) => !m.attachments));

    // runner 下载：要任务令牌，只能下载这次任务清单里的。
    assert.equal((await download("bad", ten[0]!)).status, 401);
    const ok = await download(job.token, ten[0]!);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "0");
    assert.equal(ok.headers.get("content-type"), "text/plain");
    assert.equal((await download(job.token, mine.body.id)).status, 404);
    assert.equal((await download(job.token, eleven[10]!.body.id)).status, 404);

    // 执行中插话带附件：作为插话发给 runner，带附件清单，之后这次任务也能下载它。
    const extra = await upload("extra.log", "extra");
    const steered = await send(hostBot.chatId, { text: "还有这个", attachments: [extra.body.id] });
    const steer = host.sent.filter((m) => m.type === "steer").at(-1);
    assert.deepEqual(
      [
        steer.jobId,
        steer.attachments.map((a: { id: string; messageId: string }) => [a.id, a.messageId]),
      ],
      [job.jobId, [[extra.body.id, steered.body.id]]],
    );
    assert.equal((await download(job.token, extra.body.id)).status, 200);

    // 任务结束后令牌失效。
    done(host, job.jobId);
    await deps.runs.settled();
    assert.equal((await download(job.token, ten[0]!)).status, 401);
  });

  test("成员上传的文件无论是否已随消息发出，都不进入团队或 Bot 资料库", async () => {
    for (const path of ["/api/deliverables", `/api/bots/${hostBot.id}/deliverables`]) {
      assert.deepEqual(await json(path), { status: 200, body: [] });
      assert.deepEqual(await json(`${path}?q=f0.txt`), { status: 200, body: [] });
    }
  });

  test("背景里的旧消息：附件只写文件名", async () => {
    const group = (
      await json<Chat>("/api/chats", {
        method: "POST",
        body: JSON.stringify({ name: "巡检" }),
        headers: { "content-type": "application/json" },
      })
    ).body;
    const old = await upload("旧日志.log", "old");
    // 没有 @ 任何 Bot：只存着，不下发。
    const before = jobs(host).length;
    const stored = await send(group.id, { text: "先放这里", attachments: [old.body.id] });
    assert.equal(stored.status, 200);
    assert.equal(jobs(host).length, before);

    await send(group.id, { text: "@团队助手 看看上面那个文件" });
    const job = jobs(host).at(-1)!;
    assert.deepEqual(job.attachments, []);
    assert.match(
      job.prompt,
      /先放这里\n（附了 1 个文件：「旧日志\.log」。这些只是背景，本次没有下载这些文件。需要时请成员重新发送）/,
    );
    done(host, job.jobId);
    await deps.runs.settled();
  });

  test("群聊里 @ 两个 Bot 带附件：都能下载，只有发送者能单独重试失败的 Bot", async () => {
    const second = (
      await json<Bot>("/api/bots", {
        method: "POST",
        body: JSON.stringify({ name: "备份助手", prompt: "", machineId: "m1" }),
        headers: { "content-type": "application/json" },
      })
    ).body;
    const group = (
      await json<Chat>("/api/chats", {
        method: "POST",
        body: JSON.stringify({ name: "两个" }),
        headers: { "content-type": "application/json" },
      })
    ).body;
    const file = await upload("同名.log", "x");
    const sent = await send(group.id, {
      text: `@团队助手 @${second.name} 一起看看`,
      attachments: [file.body.id],
    });
    const [a, b] = jobs(host).slice(-2);
    assert.deepEqual([a!.bot.id, b!.bot.id].toSorted(), [hostBot.id, second.id].toSorted());
    for (const job of [a!, b!]) {
      assert.deepEqual(
        job.attachments.map((x) => [x.id, x.messageId]),
        [[file.body.id, sent.body.id]],
      );
      assert.equal((await download(job.token, file.body.id)).status, 200);
      if (job.bot.id === hostBot.id)
        host.receive({
          type: "done",
          jobId: job.jobId,
          seq: 1,
          status: "failed",
          error: "连接超时",
        });
      else done(host, job.jobId);
    }
    await deps.runs.settled();
    const path = `/api/chats/${group.id}/messages`;
    const before = (await json<MessagePage>(path)).body.messages;
    const failed = before.find((m) => m.run?.status === "failed")!;
    const retry = (cookie: string) =>
      request(`/api/messages/${failed.id}/retry`, {
        method: "POST",
        cookie,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId: failed.run!.id }),
      });
    const count = jobs(host).length;
    assert.equal((await retry(wangCookie)).status, 409);
    assert.equal((await retry(bossCookie)).status, 200);
    assert.equal(jobs(host).length, count + 1);
    const again = jobs(host).at(-1)!;
    assert.equal(again.bot.id, hostBot.id);
    assert.deepEqual(
      again.attachments.map((x) => [x.id, x.messageId]),
      [[file.body.id, sent.body.id]],
    );
    assert.equal((await download(again.token, file.body.id)).status, 200);
    done(host, again.jobId);
    await deps.runs.settled();
    const after = (await json<MessagePage>(path)).body.messages;
    assert.deepEqual(
      after.map((m) => m.id),
      before.map((m) => m.id),
    );
    assert.equal(after.find((m) => m.id === failed.id)?.run?.id, again.jobId);
  });

  test("另一位成员可以转发纯附件消息，重新打开对话后仍能下载", async () => {
    const headers = { "content-type": "application/json" };
    const group = (
      await json<Chat>("/api/chats", {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "文件分享" }),
      })
    ).body;
    const file = (await upload("release.txt", "版本说明")).body;
    const original = (await send(group.id, { text: "", attachments: [file.id] })).body;
    const forwarded = await json<Message[]>(`/api/messages/${original.id}/forward`, {
      method: "POST",
      headers,
      cookie: wangCookie,
      body: JSON.stringify({ chatIds: [hostBot.chatId], note: "" }),
    });
    assert.equal(forwarded.status, 200);
    const page = await json<MessagePage>(`/api/chats/${hostBot.chatId}/messages`);
    const copy = page.body.messages.find((m) => m.id === forwarded.body[0]?.id);
    assert.deepEqual(copy?.attachments, [file]);
    assert.deepEqual(copy?.reference?.author, original.author);
    assert.notDeepEqual(copy?.author, original.author);
    assert.equal(
      await (await request(`/api/files/${file.id}`, { cookie: wangCookie })).text(),
      "版本说明",
    );
  });

  test("删群聊：附件的引用跟着删，文件成了没人引用的，由 sweepOrphans 清掉", async () => {
    const group = (
      await json<Chat>("/api/chats", {
        method: "POST",
        body: JSON.stringify({ name: "要删的" }),
        headers: { "content-type": "application/json" },
      })
    ).body;
    const file = await upload("x.log", "x");
    await send(group.id, { text: "放着", attachments: [file.body.id] });
    const opened = await deps.files.open(file.body.id);
    assert.ok(opened);
    assert.equal((await readFile(opened.stream().path)).toString(), "x");
    assert.equal((await request(`/api/chats/${group.id}`, { method: "DELETE" })).status, 200);
    const refs = await t.db
      .select()
      .from(messageAttachments)
      .where(eq(messageAttachments.fileId, file.body.id));
    assert.equal(refs.length, 0);
    // 上传了却一直没用的、引用被删掉的，过了 24 小时都会被清掉；被消息引用着的不动。
    const unused = await upload("unused.log", "u");
    const kept = await upload("kept.log", "k");
    await send(hostBot.chatId, { text: "", attachments: [kept.body.id] });
    await deps.runs.settled();
    await t.db.update(files).set({ createdAt: sql`now() - interval '25 hours'` });
    await deps.files.sweepOrphans(new Date(Date.now() - UPLOAD_TTL_MS));
    assert.equal(await deps.files.open(file.body.id), undefined);
    assert.equal(await deps.files.open(unused.body.id), undefined);
    assert.ok(await deps.files.open(kept.body.id));
    for (const job of jobs(host)) done(host, job.jobId);
  });
});
