import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DELIVER_PATH, type DeliverResponse, FILE_MAX_BYTES } from "@minibot/protocol";
import type {
  Bot,
  Chat,
  Deliverable,
  FileUsage,
  Message,
  MessagePage,
  Part,
  ServerEvent,
} from "@minibot/protocol/api";
import { files, settings } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { contentDisposition } from "./files.routes.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const name = (n: string) => ({ "x-file-name": encodeURIComponent(n) });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

test("Content-Disposition 同时给 ASCII 的退路和 UTF-8 的原名", () => {
  assert.equal(
    contentDisposition("attachment", '巡检 "报告"(1).md'),
    `attachment; filename="__ ____(1).md"; filename*=UTF-8''%E5%B7%A1%E6%A3%80%20%22%E6%8A%A5%E5%91%8A%22%281%29.md`,
  );
  assert.equal(
    contentDisposition("inline", "a\nb.txt"),
    `inline; filename="a_b.txt"; filename*=UTF-8''a_b.txt`,
  );
});

// 这一组按顺序进行：主机 m1 上的「主机」Bot 开一次任务，假扮 runner 交付文件。
describe("成果和文件的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let app: TestDeps["http"];
  let web: ReturnType<typeof testClient>;
  let cookie = "";
  let host: FakeSocket;
  let hostBot: Bot;
  let job: { jobId: string; token: string };
  let seq = 0;
  const events: ServerEvent[] = [];

  const deliver = (body: BodyInit, headers: Record<string, string>, token = job.token) =>
    app.request(DELIVER_PATH, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "x-tool-call-id": "call-1", ...headers },
      body,
    });
  const download = (id: string, query = "") =>
    app.request(`/api/files/${id}${query}`, { headers: { cookie } });
  const reply = async (chatId = hostBot.chatId) =>
    (await web.get<MessagePage>(`/api/chats/${chatId}/messages`)).body.messages.at(-1)!;
  const startJob = async (text: string, chatId = hostBot.chatId) => {
    await web.post<Message>(`/api/chats/${chatId}/messages`, { text });
    const sent = host.sent.filter((m) => m.type === "job").at(-1);
    job = { jobId: sent.jobId, token: sent.token };
    seq = 0;
  };
  const finish = async () => {
    host.receive({ type: "done", jobId: job.jobId, seq: ++seq, status: "succeeded" });
    await deps.runs.settled();
  };

  test("准备：登录、主机连上、开一次任务", async () => {
    deps = await testDeps(t.db);
    app = deps.http;
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(app);
    host = await joinRunner(deps.hub);
    await deps.persist.settled();
    const res = await web.post("/api/setup", boss);
    cookie = res.setCookie.map((line) => line.split(";")[0]).join("; ");
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    await startJob("写一份报告给我");
    // 没登录不能下载
    assert.equal((await app.request("/api/files/x")).status, 401);
  });

  test("交付：令牌、文件名、调用 id 不对各有错误，原因是给模型看的", async () => {
    let res = await deliver("x", name("a.txt"), "wrong");
    assert.deepEqual([res.status, await res.json()], [401, { error: "任务令牌无效或任务已结束" }]);
    res = await deliver("x", {});
    assert.equal(res.status, 400);
    res = await deliver("x", { "x-file-name": "%E5%" });
    assert.match((await res.json()).error, /encodeURIComponent/);
    res = await app.request(DELIVER_PATH, {
      method: "POST",
      headers: { authorization: `Bearer ${job.token}`, ...name("a.txt") },
      body: "x",
    });
    assert.match((await res.json()).error, /X-Tool-Call-Id/);
    res = await deliver("x", { ...name("a.txt"), "x-note": encodeURIComponent("说".repeat(501)) });
    assert.equal(res.status, 400);
  });

  test("超过 20 MB 时 413，什么都不留下", async () => {
    const before = (await t.db.select().from(files)).length;
    const res = await deliver(new Uint8Array(FILE_MAX_BYTES + 1), name("big.bin"));
    assert.equal(res.status, 413);
    assert.match((await res.json()).error, /20 MB.*压缩/);
    assert.equal((await t.db.select().from(files)).length, before);
  });

  test("交付一份 Markdown：存下、登记、回复末尾加一段卡片并推给网页", async () => {
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: ++seq,
      event: { kind: "tool_start", id: "call-1", name: "deliver", args: { path: "r.md" } },
    });
    events.length = 0;
    const res = await deliver("# 巡检\n磁盘 40%\n", {
      ...name("巡检/报告.md"),
      "x-note": encodeURIComponent("本周巡检"),
      // 声明的类型不采用
      "content-type": "text/html",
    });
    assert.equal(res.status, 200);
    const done = (await res.json()) as DeliverResponse;
    assert.deepEqual([done.name, done.size], ["巡检_报告.md", 20]);
    const card = (await reply()).parts.at(-1) as Extract<Part, { kind: "deliverable" }>;
    assert.equal(card.kind, "deliverable");
    // runner 拿文件 id 和预览方式告诉模型怎么把图片写进正文
    assert.deepEqual([done.fileId, done.preview], [card.file.id, "markdown"]);
    assert.deepEqual(
      { ...card, file: { ...card.file, id: "" } },
      {
        kind: "deliverable",
        deliverableId: done.id,
        toolCallId: "call-1",
        file: {
          id: "",
          name: "巡检_报告.md",
          size: 20,
          mime: "text/markdown",
          preview: "markdown",
        },
        note: "本周巡检",
      },
    );
    assert.ok(events.some((e) => e.type === "part" && e.part.kind === "deliverable"));
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "deliverables"));

    // 下载：原文件名、nosniff、CSP
    const file = await download(card.file.id);
    assert.equal(file.status, 200);
    assert.equal(await file.text(), "# 巡检\n磁盘 40%\n");
    assert.equal(file.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(file.headers.get("content-disposition")!, /^attachment; .*filename\*=UTF-8''/);
    assert.equal(file.headers.get("x-content-type-options"), "nosniff");
    assert.match(file.headers.get("content-security-policy")!, /sandbox/);
    // 预览：Markdown 也按纯文本返回
    const preview = await download(card.file.id, "?inline=1");
    assert.equal(preview.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.match(preview.headers.get("content-disposition")!, /^inline;/);
  });

  test("图片按开头的字节认；HTML 在沙箱里渲染，SVG、伪装成 PNG 的 HTML 不能按页面预览", async () => {
    const png = await deliver(PNG, name("chart.png"));
    const pngId = ((await reply()).parts.at(-1) as Extract<Part, { kind: "deliverable" }>).file;
    assert.equal(png.status, 200);
    assert.deepEqual([pngId.mime, pngId.preview], ["image/png", "image"]);
    const img = await download(pngId.id, "?inline=1");
    assert.equal(img.headers.get("content-type"), "image/png");

    assert.equal((await deliver("<script>alert(1)</script>", name("page.html"))).status, 200);
    const html = ((await reply()).parts.at(-1) as Extract<Part, { kind: "deliverable" }>).file;
    assert.deepEqual([html.mime, html.preview], ["text/html", "html"]);
    const htmlPreview = await download(html.id, "?inline=1");
    assert.equal(htmlPreview.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.match(htmlPreview.headers.get("content-disposition")!, /^inline;/);
    assert.match(htmlPreview.headers.get("content-security-policy")!, /sandbox/);

    assert.equal(
      (
        await deliver(
          '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          name("logo.svg"),
        )
      ).status,
      200,
    );
    const svg = ((await reply()).parts.at(-1) as Extract<Part, { kind: "deliverable" }>).file;
    assert.equal(svg.preview, undefined);
    const svgRes = await download(svg.id, "?inline=1");
    assert.match(svgRes.headers.get("content-disposition")!, /^attachment;/);
    assert.equal(svgRes.headers.get("x-content-type-options"), "nosniff");
    // 伪装成 PNG 的 HTML 不是图片，预览只会是纯文本
    assert.equal(
      (await deliver("<html><script>alert(1)</script></html>", name("fake.png"))).status,
      200,
    );
    const fake = ((await reply()).parts.at(-1) as Extract<Part, { kind: "deliverable" }>).file;
    assert.deepEqual([fake.mime, fake.preview], ["text/plain", "text"]);
    const res = await download(fake.id, "?inline=1");
    assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
  });

  test("任务结束后不能再交付；列表、分页、文件占用", async () => {
    await finish();
    const res = await deliver("x", name("late.txt"));
    assert.equal(res.status, 401);

    const all = (await web.get<Deliverable[]>("/api/deliverables")).body;
    assert.equal(all.length, 5);
    assert.equal(all.at(-1)!.file.name, "巡检_报告.md");
    assert.equal(all[0]!.chatId, hostBot.chatId);
    const first = (await web.get<Deliverable[]>("/api/deliverables?limit=2")).body;
    const second = (
      await web.get<Deliverable[]>(`/api/deliverables?limit=2&before=${first[1]!.id}`)
    ).body;
    const rest = (await web.get<Deliverable[]>(`/api/deliverables?limit=2&before=${second[1]!.id}`))
      .body;
    assert.deepEqual(
      [...first, ...second, ...rest].map((d) => d.id),
      all.map((d) => d.id),
    );
    assert.equal((await web.get("/api/deliverables?before=nope")).status, 400);
    assert.equal((await web.get("/api/deliverables?limit=0")).status, 400);
    const mine = (await web.get<Deliverable[]>(`/api/bots/${hostBot.id}/deliverables`)).body;
    assert.equal(mine.length, 5);
    assert.equal((await web.get("/api/bots/nope/deliverables")).status, 404);
    const usage = (await web.get<FileUsage>("/api/files/usage")).body;
    assert.equal(usage.count, 5);
    assert.ok(usage.bytes > 20);
  });

  test("两个资料库能查文件名和说明，团队资料库还能查交付者，图片分类只认可预览的格式", async () => {
    for (const path of ["/api/deliverables", `/api/bots/${hostBot.id}/deliverables`]) {
      const names = async (query: string) =>
        (await web.get<Deliverable[]>(`${path}?${query}`)).body.map((item) => item.file.name);
      assert.deepEqual(await names("kind=image"), ["chart.png"]);
      assert.deepEqual(await names("kind=file&q=.PNG"), ["fake.png"]);
      assert.deepEqual(await names("kind=file&q=svg"), ["logo.svg"]);
      assert.deepEqual(await names("q=本周"), ["巡检_报告.md"]);
      assert.deepEqual(
        await names(`q=${encodeURIComponent(hostBot.name)}&kind=image`),
        path === "/api/deliverables" ? ["chart.png"] : [],
      );
      assert.deepEqual(await names("q=%25"), []);
      assert.equal((await web.get(`${path}?kind=upload`)).status, 400);
      assert.equal((await web.get(`${path}?q=%00`)).status, 400);
      assert.equal((await web.get(`${path}?before=%00`)).status, 400);
      assert.equal((await web.get(`${path}?q=${"x".repeat(101)}`)).status, 400);
    }
  });

  test("删除一份成果：卡片改成已删除，文件下载 404；不存在的 404", async () => {
    const [latest] = (await web.get<Deliverable[]>("/api/deliverables")).body;
    events.length = 0;
    assert.equal((await web.delete(`/api/deliverables/${latest!.id}`)).status, 200);
    const card = (await reply()).parts.find(
      (p) => p.kind === "deliverable" && p.deliverableId === latest!.id,
    );
    assert.equal(card?.kind === "deliverable" && card.removed, true);
    assert.ok(events.some((e) => e.type === "part" && e.part.kind === "deliverable"));
    assert.equal((await download(latest!.file.id)).status, 404);
    assert.equal((await web.delete(`/api/deliverables/${latest!.id}`)).status, 404);
  });

  test("执行中删除：改的是内存里的回复，任务结束后存下的也是已删除", async () => {
    await startJob("再给一份");
    assert.equal((await deliver("hello", name("a.txt"))).status, 200);
    const [latest] = (await web.get<Deliverable[]>("/api/deliverables")).body;
    await web.delete(`/api/deliverables/${latest!.id}`);
    await finish();
    const card = (await reply()).parts.find((p) => p.kind === "deliverable");
    assert.equal(card?.kind === "deliverable" && card.removed, true);
  });

  test("一次任务最多交付 50 个文件，再交付 429；下一次任务重新算", async () => {
    await startJob("交付很多文件");
    for (let i = 0; i < 50; i++)
      assert.equal((await deliver("x", name(`part-${i}.txt`))).status, 200);
    const res = await deliver("x", name("part-50.txt"));
    assert.equal(res.status, 429);
    assert.match(((await res.json()) as { error: string }).error, /已经交付了 50 个文件/);
    await finish();
    await startJob("再交付一个");
    assert.equal((await deliver("x", name("next.txt"))).status, 200);
    await finish();
  });

  test("先搜索再分页，查得到最新 50 份之外的成果，翻页保留筛选条件", async () => {
    const report = await web.get<Deliverable[]>("/api/deliverables?limit=50&q=本周");
    assert.deepEqual(
      report.body.map((d) => d.file.name),
      ["巡检_报告.md"],
    );
    const path = `/api/bots/${hostBot.id}/deliverables?kind=file&q=part-1`;
    const expected = (await web.get<Deliverable[]>(path)).body;
    const first = (await web.get<Deliverable[]>(`${path}&limit=5`)).body;
    const rest = (await web.get<Deliverable[]>(`${path}&before=${first.at(-1)!.id}`)).body;
    assert.equal(expected.length, 11);
    assert.deepEqual([...first, ...rest], expected);
  });

  test("删除 Bot 后成果归团队，原对话的链接失效，群聊的链接保留，清理后仍能预览和下载", async () => {
    const group = (await web.post<Chat>("/api/chats", { name: "巡检" })).body;
    await startJob(`@${hostBot.name} 发一份值班表`, group.id);
    assert.equal((await deliver("小王", name("值班表.txt"))).status, 200);
    await finish();
    const message = await reply(group.id);
    const before = (await web.get<Deliverable[]>("/api/deliverables")).body;
    const usage = (await web.get<FileUsage>("/api/files/usage")).body;
    assert.equal((await web.patch(`/api/bots/${hostBot.id}`, { name: "更名后" })).status, 200);
    assert.deepEqual((await web.get("/api/deliverables?q=更名后")).body, before);
    events.length = 0;
    assert.equal((await web.delete(`/api/bots/${hostBot.id}`)).status, 200);
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "deliverables"));
    assert.equal((await web.get(`/api/bots/${hostBot.id}/deliverables`)).status, 404);

    // 让所有文件都超过清理时给新交付留的 10 分钟余量。
    await t.db.update(files).set({ createdAt: new Date(Date.now() - 3600_000) });
    assert.equal(await deps.files.sweepOrphans(new Date(Date.now() - 24 * 3600_000)), 0);
    assert.deepEqual((await web.get<FileUsage>("/api/files/usage")).body, usage);
    const after = (await web.get<Deliverable[]>("/api/deliverables")).body;
    assert.deepEqual(
      (await web.get(`/api/deliverables?q=${encodeURIComponent(hostBot.name)}`)).body,
      after,
    );
    assert.deepEqual(
      after,
      before.map(({ chatId, messageId, ...item }) =>
        chatId === hostBot.chatId ? item : { ...item, chatId, messageId },
      ),
    );
    const report = after.find((d) => d.file.name === "巡检_报告.md")!;
    assert.deepEqual(
      [report.botId, report.botName, report.note],
      [hostBot.id, hostBot.name, "本周巡检"],
    );
    for (const query of ["", "?inline=1"])
      assert.equal(await (await download(report.file.id, query)).text(), "# 巡检\n磁盘 40%\n");

    const roster = after.find((d) => d.chatId === group.id)!;
    assert.equal(roster.messageId, message.id);
    assert.equal(await (await download(roster.file.id)).text(), "小王");
    assert.equal((await web.delete(`/api/deliverables/${roster.id}`)).status, 200);
    assert.equal((await download(roster.file.id)).status, 404);
    const card = (await reply(group.id)).parts.find((p) => p.kind === "deliverable");
    assert.equal(card?.removed, true);
  });

  test("新建同名 Bot 不会接收原 Bot 交付的成果", async () => {
    const replacement = (
      await web.post<Bot>("/api/bots", {
        name: hostBot.name,
        machineId: "m1",
        prompt: "",
      })
    ).body;
    assert.notEqual(replacement.id, hostBot.id);
    assert.deepEqual((await web.get(`/api/bots/${replacement.id}/deliverables`)).body, []);
    const team = (await web.get<Deliverable[]>("/api/deliverables")).body;
    assert.ok(team.some((d) => d.botId === hostBot.id && d.botName === hostBot.name));
  });
});
