/**
 * 技能的契约测试：只经网页的 HTTP 接口、任务令牌的 HTTP 接口（上传和取用技能）、`/ws` 的事件和假 runner 的 `call`/`result`
 * 断言现在的行为。`skills.service.test.ts` 已经覆盖了主要流程，但多用正则比对，上传请求体的校验只在 `rules.test.ts` 里直接测了 `parseBundle`；
 * 这里补的是经 HTTP 的每种报错原文（逐字）、`skill` 工具每个动作的结果和报错原文，以及失败时不发事件。
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SKILL_FILE_MAX_BYTES, SKILL_MAX_BYTES, type SkillBundle } from "@minibot/protocol";
import type {
  Bot,
  InboxItem,
  ServerEvent,
  SessionState,
  Skill,
  SkillDraft,
} from "@minibot/protocol/api";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

type Result = { type: "result"; callId: string; ok: boolean; content?: string; error?: string };
type Job = { jobId: string; token: string };

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等的事情一直没有发生");
    await new Promise((r) => setTimeout(r, 5));
  }
}

const b64 = (text: string) => Buffer.from(text).toString("base64");
const skillMd = (name: string, description = "查磁盘占用") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n# 做法\n`;
const bundle = (folder: string, md: string): SkillBundle => ({
  folder,
  files: [{ path: "SKILL.md", executable: false, data: b64(md) }],
});

// 这一组测试按顺序进行，共用一套 server：主机 m1 上有「主机」和「db-01」两个 Bot，各有一次执行中的任务。
describe("技能的契约", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let page: FakeSocket;
  let hostJob: Job;
  let dbJob: Job;
  let callSeq = 0;

  async function call(job: Job, args: unknown): Promise<Result> {
    const callId = `s${++callSeq}`;
    host.receive({ type: "call", jobId: job.jobId, callId, tool: "skill", args });
    const found = () =>
      host.sent.find((m) => m.type === "result" && m.callId === callId) as Result | undefined;
    await until(() => found() !== undefined);
    return found()!;
  }
  const succeeds = async (job: Job, args: unknown, content: string) => {
    const result = await call(job, args);
    assert.deepEqual(result, { type: "result", callId: result.callId, ok: true, content });
  };
  const fails = async (job: Job, args: unknown, error: string) => {
    const result = await call(job, args);
    assert.deepEqual(result, { type: "result", callId: result.callId, ok: false, error });
  };
  const upload = async (token: string, body: BodyInit, type = "application/json") => {
    const res = await deps.http.request("/api/runner/skill-uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": type },
      body,
    });
    return {
      status: res.status,
      body: (await res.json()) as { uploadId?: string; error?: string },
    };
  };
  const uploaded = async (job: Job, b: SkillBundle) => {
    const res = await upload(job.token, JSON.stringify(b));
    assert.equal(res.status, 200, res.body.error);
    return res.body.uploadId!;
  };
  const fetchSkill = async (token: string, path: string) => {
    const res = await deps.http.request(`/api/runner/skills/${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const skillEvents = () =>
    (page.sent as ServerEvent[]).filter((e) => e.type === "changed" && e.resource === "skills");
  const startJob = async (bot: Bot): Promise<Job> => {
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "技能" });
    const job = host.sent.filter((m) => m.type === "job").at(-1);
    return { jobId: job.jobId, token: job.token };
  };

  test("准备：主机连上，老板建账号，两个 Bot 各开一次任务", async () => {
    deps = await testDeps(t.db);
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    const setup = await web.post<SessionState>("/api/setup", boss);
    const who = await deps.authenticate(setup.setCookie[0]!.split(";")[0]!);
    page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), who!);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    await until(async () => (await web.get<Bot[]>("/api/bots")).body.length === 1);
    const [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const db01 = (await web.post<Bot>("/api/bots", { machineId: "m1", name: "db-01", prompt: "" }))
      .body;
    hostJob = await startJob(hostBot);
    dbJob = await startJob(db01);
  });

  test("网页接口：没登录 401；没有这条技能、没写 path、没有这个文件各有原文", async () => {
    const guest = testClient(deps.http);
    for (const path of ["/api/skills", "/api/skills/x", "/api/skills/x/file?path=SKILL.md"]) {
      const res = await guest.get(path);
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }], path);
    }
    const missing = await web.get("/api/skills/nope");
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这条技能" }]);
    const noPath = await web.get("/api/skills/nope/file");
    assert.deepEqual([noPath.status, noPath.body], [400, { error: "要写明 path" }]);
    const noFile = await web.get("/api/skills/nope/file?path=SKILL.md");
    assert.deepEqual([noFile.status, noFile.body], [404, { error: "没有这条技能或这个文件" }]);
    assert.deepEqual((await web.get("/api/skills")).body, []);
  });

  test("上传：令牌不对 401；请求体不对 400，原文逐字", async () => {
    assert.deepEqual(await upload("wrong", JSON.stringify(bundle("a", skillMd("a")))), {
      status: 401,
      body: { error: "任务令牌无效或任务已结束" },
    });
    const cases: [BodyInit, string][] = [
      ["不是 JSON", "请求体要是 SkillBundle 的 JSON"],
      ["null", "请求体要是 SkillBundle 的 JSON"],
      ["[]", "请求体要是 SkillBundle 的 JSON"],
      [JSON.stringify([{ files: [] }]), "请求体要是 SkillBundle 的 JSON"],
      [JSON.stringify({ files: "x" }), "files 要是数组"],
      [JSON.stringify({ files: [], folder: 1 }), "folder 要是字符串"],
      [JSON.stringify({ files: [{ path: "a" }] }), "files 里的每一项要有 path、executable、data"],
      [
        JSON.stringify({ files: [{ path: "a", executable: "yes", data: "" }] }),
        "files 里的每一项要有 path、executable、data",
      ],
    ];
    for (const [body, error] of cases)
      assert.deepEqual(await upload(hostJob.token, body), { status: 400, body: { error } }, error);
  });

  test("上传：超过上限 413，原文写明超的是哪一项", async () => {
    const many = Array.from({ length: 201 }, (_, i) => ({
      path: `f${i}`,
      executable: false,
      data: "",
    }));
    assert.deepEqual(await upload(hostJob.token, JSON.stringify({ files: many })), {
      status: 413,
      body: { error: "有 201 个文件，一条技能最多 200 个" },
    });
    const one = Buffer.alloc(SKILL_FILE_MAX_BYTES + 1).toString("base64");
    assert.deepEqual(
      await upload(
        hostJob.token,
        JSON.stringify({ files: [{ path: "big.bin", executable: false, data: one }] }),
      ),
      { status: 413, body: { error: "文件「big.bin」有 5.0 MB，单个文件最多 5.0 MB" } },
    );
    const part = Buffer.alloc(Math.floor(SKILL_MAX_BYTES / 2) + 100_000).toString("base64");
    assert.deepEqual(
      await upload(
        hostJob.token,
        JSON.stringify({
          files: [1, 2].map((i) => ({ path: `p${i}`, executable: false, data: part })),
        }),
      ),
      { status: 413, body: { error: "全部文件合计超过 8.0 MB，一条技能最多这么大" } },
    );
    // 请求体本身超过上限时不解析就拒绝；但先认令牌，令牌不对时不管多大都是 401。
    const huge = "x".repeat(13 * 1024 * 1024);
    assert.deepEqual(await upload(hostJob.token, huge), {
      status: 413,
      body: { error: "技能的全部文件合计不能超过 8 MB" },
    });
    assert.deepEqual(await upload("wrong", huge), {
      status: 401,
      body: { error: "任务令牌无效或任务已结束" },
    });
  });

  test("install：上传 id 不对、不合规时的原文逐字，不发事件", async () => {
    page.sent.length = 0;
    await fails(
      hostJob,
      { action: "install", uploadId: "nope" },
      "找不到这次上传：上传的内容只在上传它的那次任务里有效，可能已经过期。重新调用 install",
    );
    const bad = await uploaded(hostJob, bundle("bad-skill", "---\nname: bad-skill\n---\n正文"));
    await fails(
      hostJob,
      { action: "install", uploadId: bad },
      "这条技能不符合 Agent Skills 的规则，没有安装。要改的地方：\n1. frontmatter 缺少 description：写清楚这条技能做什么、什么时候用\n改好后再 install 一次。",
    );
    // 别的任务上传的不能用。
    const theirs = await uploaded(dbJob, bundle("x", skillMd("x")));
    await fails(
      hostJob,
      { action: "install", uploadId: theirs },
      "找不到这次上传：上传的内容只在上传它的那次任务里有效，可能已经过期。重新调用 install",
    );
    assert.deepEqual(skillEvents(), []);
  });

  test("install：结果逐字（装上、覆盖、带提醒）；发 changed: skills", async () => {
    page.sent.length = 0;
    const md = skillMd("disk-check");
    const size = Buffer.byteLength(md);
    await succeeds(
      hostJob,
      { action: "install", uploadId: await uploaded(hostJob, bundle("disk-check", md)) },
      `已安装技能 disk-check（你自己的），1 个文件，共 ${size} B。\n要用它时调用 skill 的 use。`,
    );
    assert.deepEqual(skillEvents(), [{ type: "changed", resource: "skills" }]);
    await succeeds(
      hostJob,
      { action: "install", uploadId: await uploaded(hostJob, bundle("disk-check", md)) },
      `已覆盖技能 disk-check（你自己的），1 个文件，共 ${size} B。\n要用它时调用 skill 的 use。`,
    );
    const claudeMd = skillMd("claude-notes", "笔记");
    await succeeds(
      hostJob,
      {
        action: "install",
        uploadId: await uploaded(hostJob, bundle("claude-notes", claudeMd)),
        owner: "team",
      },
      [
        `已安装技能 claude-notes（团队共享的），1 个文件，共 ${Buffer.byteLength(claudeMd)} B。`,
        "提醒（不影响使用）：",
        "- name 里有 anthropic 或 claude：minibot 和 Claude Code 照常能用，但上传到 Claude 的 API 或 claude.ai 时会被拒绝",
        "要用它时调用 skill 的 use。",
      ].join("\n"),
    );
  });

  test("list：结果逐字；同名时写明自己的优先", async () => {
    const teamMd = skillMd("disk-check", "团队版");
    await call(dbJob, {
      action: "install",
      uploadId: await uploaded(dbJob, bundle("disk-check", teamMd)),
      owner: "team",
    });
    const own = Buffer.byteLength(skillMd("disk-check"));
    const notes = Buffer.byteLength(skillMd("claude-notes", "笔记"));
    await succeeds(
      hostJob,
      { action: "list" },
      [
        "你能用的技能（2 条）：",
        `- claude-notes（团队共享的，${notes} B）：笔记`,
        `- disk-check（你自己的，${own} B）：查磁盘占用`,
        "",
        "团队共享的 disk-check 和你自己的同名，对你来说你自己的优先；要操作团队的那条时写 owner: team。",
      ].join("\n"),
    );
  });

  test("取用：令牌不对 401、owner 写错 400、用不到 404，原文逐字", async () => {
    assert.deepEqual(await fetchSkill("wrong", "disk-check"), {
      status: 401,
      body: { error: "任务令牌无效或任务已结束" },
    });
    assert.deepEqual(await fetchSkill(hostJob.token, "disk-check?owner=all"), {
      status: 400,
      body: { error: "owner 只能是 team 或 bot" },
    });
    assert.deepEqual(await fetchSkill(hostJob.token, "nope"), {
      status: 404,
      body: { error: "没有你能用的技能 nope" },
    });
    const own = await fetchSkill(hostJob.token, "disk-check?owner=bot");
    assert.equal(own.status, 200);
    assert.deepEqual(own.body, {
      files: [{ path: "SKILL.md", executable: false, data: b64(skillMd("disk-check")) }],
    });
  });

  test("move：结果逐字；改成一样的、目标归属有同名的、找不到的原文逐字", async () => {
    page.sent.length = 0;
    await fails(
      hostJob,
      { action: "move", name: "disk-check", owner: "bot", to: "bot" },
      "技能 disk-check 已经是你自己的，不用改",
    );
    await fails(
      hostJob,
      { action: "move", name: "disk-check", to: "team" },
      "团队共享的技能里已经有一条叫 disk-check 的，不能改过去。先删掉或改名其中一条",
    );
    await fails(
      hostJob,
      { action: "move", name: "nope", owner: "bot", to: "team" },
      "没有你自己的技能 nope。用 list 看看你能用哪些",
    );
    assert.deepEqual(skillEvents(), []);
    await succeeds(
      hostJob,
      { action: "move", name: "claude-notes", to: "bot" },
      "已把技能 claude-notes 从团队共享的改成你自己的。现在只有你能用它。",
    );
    await succeeds(
      hostJob,
      { action: "move", name: "claude-notes", to: "team" },
      "已把技能 claude-notes 从你自己的改成团队共享的。现在所有 Bot 都能用它。",
    );
    assert.equal(skillEvents().length, 2);
  });

  test("remove：结果逐字；找不到时按写没写归属有两种原文", async () => {
    page.sent.length = 0;
    await fails(
      hostJob,
      { action: "remove", name: "nope" },
      "没有叫 nope 的技能（只能操作团队共享的和你自己的）。用 list 看看你能用哪些",
    );
    await fails(
      hostJob,
      { action: "remove", name: "nope", owner: "team" },
      "没有团队共享的技能 nope。用 list 看看你能用哪些",
    );
    assert.deepEqual(skillEvents(), []);
    await succeeds(
      hostJob,
      { action: "remove", name: "disk-check", owner: "team" },
      "已删除技能 disk-check（团队共享的）。",
    );
    await succeeds(
      hostJob,
      { action: "remove", name: "disk-check" },
      "已删除技能 disk-check（你自己的）。",
    );
    assert.equal(skillEvents().length, 2);
    assert.deepEqual(
      (await web.get<Skill[]>("/api/skills")).body.map((s) => s.name),
      ["claude-notes"],
    );
  });

  test("成员确认才能保存技能，更新要核对版本，撤销恢复原文且不能覆盖新版本", async () => {
    let seq = 0;
    const event = (value: unknown) =>
      host.receive({ type: "event", jobId: hostJob.jobId, seq: ++seq, event: value });
    async function draft(id: string, description: string) {
      const args = {
        action: "draft",
        name: "daily-board",
        description,
        inputs: "指定日期",
        steps: "按当地日界统计",
        exceptions: "当天没有数据就标注",
        example: "六月一日应有十条",
      };
      event({ kind: "tool_start", id, name: "skill", args });
      const reply = await call(hostJob, { ...args, toolCallId: id });
      assert.ok(reply.ok, reply.error);
      event({ kind: "tool_end", id, ok: true, output: reply.content });
      const part = deps.hub.job(hostJob.jobId)?.parts.at(-1);
      assert.ok(part?.kind === "tool" && part.draft);
      return `/api/skill-drafts/${part.draft.id}`;
    }
    const original = await draft("d1", "首次统计");
    const before = await web.get<SkillDraft>(original);
    assert.equal(before.status, 200);
    assert.equal(before.body.state, "pending");
    const inInbox = async () =>
      (await web.get<InboxItem[]>("/api/inbox")).body.find((item) => item.id === before.body.id);
    assert.equal((await inInbox())?.kind, "draft");
    assert.equal(
      (await web.post("/api/inbox/" + before.body.id, { kind: "draft", status: "later" })).status,
      200,
    );
    assert.equal((await inInbox())?.status, "later");
    assert.match(before.body.content, /验证样例/);
    assert.equal(
      (await web.get<Skill[]>("/api/skills")).body.some((s) => s.name === "daily-board"),
      false,
    );
    assert.equal((await testClient(deps.http).get(original)).status, 401);
    await assert.rejects(deps.skills.drafts.detail(before.body.id, "other"), /没有可供/);
    const save = { action: "save", owner: "bot", expected: null };
    const pair = await Promise.all([
      web.post<SkillDraft>(original, save),
      web.post<SkillDraft>(original, save),
    ]);
    assert.deepEqual(pair.map((p) => p.status).toSorted(), [200, 409]);
    const first = pair.find((p) => p.status === 200)!.body;
    assert.ok(first.canUndo);
    assert.equal((await inInbox())?.status, "done");
    assert.equal(first.version, 1);
    assert.equal((await fetchSkill(dbJob.token, "daily-board")).status, 404);
    const update = await draft("d2", "更新统计");
    assert.equal((await web.post(update, save)).status, 409);
    const second = await web.post<SkillDraft>(update, { ...save, expected: first.current.bot });
    assert.equal(second.body.version, 2);
    assert.equal(second.body.replaced, true);
    assert.equal((await web.post(original, { action: "undo" })).status, 409);
    assert.equal((await web.post<SkillDraft>(update, { action: "undo" })).body.state, "undone");
    const restored = await fetchSkill(hostJob.token, "daily-board");
    assert.equal(
      Buffer.from((restored.body as SkillBundle).files[0]!.data, "base64").toString(),
      before.body.content,
    );
    assert.equal((await web.post(original, { action: "undo" })).status, 200);
    assert.equal((await fetchSkill(hostJob.token, "daily-board")).status, 404);
    const team = await draft("d3", "全队统计");
    assert.equal((await web.post(team, { ...save, owner: "team" })).status, 200);
    assert.equal((await fetchSkill(dbJob.token, "daily-board")).status, 200);
    const discarded = await draft("d4", "放弃统计");
    assert.equal((await web.post(discarded, { action: "discard" })).status, 200);
    assert.equal((await web.post(discarded, save)).status, 409);
  });
});
