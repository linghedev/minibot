import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoutineArgs } from "@minibot/protocol";
import type {
  Bot,
  Chat,
  HookEvent,
  MessagePage,
  Routine,
  ServerEvent,
  TriggerResult,
} from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import type { Clock } from "./scheduler.service.ts";
import { WEBHOOK_BODY_MAX, webhookText } from "./webhook.ts";
import { routines } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const SH = "Asia/Shanghai";
const NY = "America/New_York";
const utc = (iso: string) => new Date(iso).getTime();

// 手动拨动的时钟：`advance` 把到点的定时器按先后调用，每调用一个就等例行任务把这次触发做完。
function fakeClock(start: number) {
  let now = start;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const clock: Clock = {
    now: () => now,
    setTimer(fn, ms) {
      const timer = { at: now + ms, fn, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
  };
  return {
    clock,
    async advance(ms: number, settled: () => Promise<void>) {
      const target = now + ms;
      for (;;) {
        const due = timers
          .filter((t) => t.live && t.at <= target)
          .toSorted((a, b) => a.at - b.at)[0];
        if (!due) break;
        now = Math.max(now, due.at);
        due.live = false;
        due.fn();
        await settled();
      }
      now = target;
    },
  };
}

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
const T0 = utc("2026-12-15T01:30:00Z");

const jobs = (ws: FakeSocket) => ws.sent.filter((m) => m.type === "job");
const idIn = (content: string) => /id：(\S+)/.exec(content)![1]!;

type Result = { type: "result"; callId: string; ok: boolean; content?: string; error?: string };

async function until(check: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// 这一组测试按顺序进行，共用一套依赖：主机 m1 上是「主机」Bot，file-server（m2）上是「db-01」。
// 时钟从上海时间 2026-12-15（周二）09:30 开始，由测试拨动。
describe("例行任务", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  const time = fakeClock(T0);
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let fileServer: FakeSocket;
  let hostBot: Bot;
  let db01: Bot;
  let group: Chat;
  // 主机 Bot 在自己的对话里的一次任务，大部分 routine 调用经它发起。
  let ownJob: string;
  const events: ServerEvent[] = [];
  let callSeq = 0;
  const seqs = new Map<string, number>();
  const next = (jobId: string) => {
    seqs.set(jobId, (seqs.get(jobId) ?? 0) + 1);
    return seqs.get(jobId)!;
  };

  const advance = (ms: number) => time.advance(ms, () => deps.routines.settled());
  const say = (ws: FakeSocket, jobId: string, text: string, status = "succeeded") => {
    ws.receive({ type: "event", jobId, seq: next(jobId), event: { kind: "text", text } });
    ws.receive({ type: "done", jobId, seq: next(jobId), status });
  };
  const settle = async () => {
    await deps.runs.settled();
    await deps.routines.settled();
  };
  async function call(jobId: string, args: RoutineArgs, ws = host): Promise<Result> {
    const callId = `c${++callSeq}`;
    ws.receive({ type: "call", jobId, callId, tool: "routine", args });
    const found = () => ws.sent.find((m) => m.type === "result" && m.callId === callId) as Result;
    await until(() => found() !== undefined);
    return found();
  }
  const ok = async (args: RoutineArgs, jobId = ownJob) => {
    const result = await call(jobId, args);
    assert.equal(result.ok, true, result.error);
    return result.content!;
  };
  const fails = async (args: RoutineArgs, pattern: RegExp, jobId = ownJob) => {
    const result = await call(jobId, args);
    assert.equal(result.ok, false, result.content);
    assert.match(result.error!, pattern);
  };
  const row = async (id: string) =>
    (await t.db.select().from(routines).where(eq(routines.id, id)))[0];
  const page = async (chatId: string) =>
    (await web.get<MessagePage>(`/api/chats/${chatId}/messages?limit=200`)).body.messages;
  const byFire = async (chatId: string, fireId: string) =>
    (await page(chatId)).filter((m) => m.fireId === fireId);

  test("准备：两台机器、两个 Bot、一个群聊，团队默认时区是上海", async () => {
    deps = await testDeps(t.db, { clock: time.clock });
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    fileServer = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m", timezone: SH });
    [hostBot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    db01 = (await web.post<Bot>("/api/bots", { machineId: "m2", name: "db-01", prompt: "" })).body;
    group = (await web.post<Chat>("/api/chats", { name: "巡检" })).body;
    await web.post(`/api/chats/${hostBot.chatId}/messages`, { text: "帮我建几个例行任务" });
    ownJob = jobs(host).at(-1).jobId;
  });

  test("创建定时的：存下来、排上定时器，返回 id、触发方式、下次时间和时区、发到哪", async () => {
    events.length = 0;
    const content = await ok({
      action: "create",
      name: "每日巡检",
      instruction: "查磁盘和昨晚的备份",
      schedule: { cron: "0 9 * * 1-5" },
      webhook: false,
    });
    const id = idIn(content);
    assert.match(content, /名称：每日巡检/);
    assert.match(
      content,
      /定时：cron `0 9 \* \* 1-5`（工作日 09:00），时区 Asia\/Shanghai，团队默认时区/,
    );
    assert.match(content, /下次触发：2026-12-16 09:00（周三）（Asia\/Shanghai）/);
    assert.match(content, /webhook：没有/);
    assert.match(content, /发到：你自己的对话/);
    const saved = (await row(id))!;
    assert.equal(saved.botId, hostBot.id);
    assert.equal(saved.channelId, hostBot.chatId);
    assert.equal(saved.cronText, "工作日 09:00");
    assert.equal(saved.timezone, null);
    assert.equal(saved.nextAt?.getTime(), utc("2026-12-16T01:00:00Z"));
    assert.equal(deps.routines.scheduled().get(id), utc("2026-12-16T01:00:00Z"));
    assert.deepEqual(events, [{ type: "changed", resource: "routines", botId: hostBot.id }]);
  });

  test("创建 webhook 的：链接是网页访问 server 的地址加随机串；一次性的认两种时间写法", async () => {
    const content = await ok({
      action: "create",
      name: "告警排查",
      instruction: "排查告警",
      webhook: true,
    });
    const token = (await row(idIn(content)))!.webhookToken!;
    assert.match(token, /^[\w-]{32}$/);
    // testClient 的请求地址是 http://localhost/…，接口层记下了它。
    assert.match(
      content,
      new RegExp(`webhook：http://localhost/hook/${token}（GET 或 POST 都会触发一次）`),
    );
    assert.match(content, /下次触发：无（只由 webhook 触发）/);

    const once = await ok({
      action: "create",
      name: "跨年提醒",
      instruction: "提醒大家",
      schedule: { at: "2027-01-01T00:00:00", timezone: "america/new_york" },
      webhook: false,
    });
    assert.match(
      once,
      /定时：一次性，2027-01-01 00:00（周五）（America\/New_York），触发后自动删除/,
    );
    const saved = (await row(idIn(once)))!;
    assert.equal(saved.onceAt?.getTime(), utc("2027-01-01T05:00:00Z"));
    assert.equal(saved.timezone, NY);
    const offset = await ok({
      action: "create",
      name: "带偏移",
      instruction: "x",
      schedule: { at: "2027-01-01T08:00:00+08:00" },
      webhook: false,
    });
    assert.equal((await row(idIn(offset)))!.onceAt?.getTime(), utc("2027-01-01T00:00:00Z"));
  });

  test("创建时检查不过的：cron、at、时区、重名，原因写明怎么改", async () => {
    const base = { action: "create", instruction: "x", webhook: false } as const;
    await fails({ ...base, name: "a", schedule: { cron: "0 0 9 * * *" } }, /有 6 段，要写 5 段/);
    await fails({ ...base, name: "a", schedule: { cron: "0 25 * * *" } }, /不合法/);
    await fails({ ...base, name: "a", schedule: { at: "2026-12-15T09:00" } }, /已经过去了/);
    await fails({ ...base, name: "a", schedule: { at: "下周一" } }, /不是一个时间/);
    await fails(
      { ...base, name: "a", schedule: { cron: "* * * * *", timezone: "Mars/Base" } },
      /时区「Mars\/Base」不存在.*团队默认时区（现在是 Asia\/Shanghai）/,
    );
    await fails(
      { ...base, name: "每日巡检", schedule: { cron: "* * * * *" } },
      /已经有一条叫「每日巡检」的例行任务（id .+）。要改它就用 update/,
    );
    // 不区分大小写。
    await ok({ ...base, name: "Disk", schedule: { cron: "0 1 * * *" } });
    await fails({ ...base, name: "disk", schedule: { cron: "0 1 * * *" } }, /已经有一条叫「disk」/);
  });

  test("查看：只列自己名下的，每条有 id、触发方式、上次触发和累计次数", async () => {
    // db-01 在群聊里被 @，建一条自己的。
    await web.post(`/api/chats/${group.id}/messages`, { text: "@db-01 建一个" });
    const dbJob = jobs(fileServer).at(-1).jobId;
    const mine = await call(
      dbJob,
      {
        action: "create",
        name: "每日巡检",
        instruction: "查连接数",
        schedule: { cron: "0 8 * * *" },
        webhook: false,
      },
      fileServer,
    );
    assert.equal(mine.ok, true, mine.error);
    assert.match(mine.content!, /发到：群聊「巡检」/);
    say(fileServer, dbJob, "建好了");

    const list = await ok({ action: "list" });
    assert.match(list, /^你名下有 5 条例行任务：/);
    assert.equal(list.match(/- id：/g)?.length, 5);
    assert.doesNotMatch(list, /查连接数/);
    assert.match(list, /上次触发：还没有触发过/);
    assert.match(list, /累计触发：0 次/);
  });

  test("修改：只改写了的字段；改名后 webhook 和定时都还在；关掉 webhook 会写明；改完没有触发方式不行", async () => {
    const created = await ok({
      action: "create",
      name: "负载检查",
      instruction: "看负载",
      schedule: { cron: "* * * * *" },
      webhook: true,
    });
    const id = idIn(created);
    const token = (await row(id))!.webhookToken;
    const renamed = await ok({ action: "update", id, name: "负载巡检" });
    assert.match(renamed, /这次改了：名称。/);
    assert.match(renamed, /定时：cron `\* \* \* \* \*`（每分钟）/);
    assert.match(renamed, new RegExp(`/hook/${token}`));
    assert.equal((await row(id))!.webhookToken, token);

    const off = await ok({ action: "update", id, webhook: false });
    assert.match(off, /关掉了 webhook（原来的链接已经失效）/);
    assert.equal((await row(id))!.webhookToken, null);
    await fails({ action: "update", id, schedule: null }, /改完之后就没有任何触发方式了，没有修改/);
    assert.equal((await row(id))!.cron, "* * * * *");

    // 换成一次性的：cron 清掉，按新的时间排。
    await ok({ action: "update", id, schedule: { at: "2026-12-20T10:00" } });
    const once = (await row(id))!;
    assert.deepEqual([once.cron, once.cronText], [null, null]);
    assert.equal(once.nextAt?.getTime(), utc("2026-12-20T02:00:00Z"));
    assert.equal(deps.routines.scheduled().get(id), utc("2026-12-20T02:00:00Z"));
    await fails({ action: "update", id, name: "每日巡检" }, /已经有一条叫「每日巡检」/);
    await fails({ action: "update", id, schedule: { cron: "bad" } }, /有 1 段/);
    await ok({ action: "delete", id });
  });

  test("只能动自己名下的：别人的 id 和不存在的 id 一样报错", async () => {
    const [theirs] = await t.db.select().from(routines).where(eq(routines.botId, db01.id));
    await fails(
      { action: "update", id: theirs!.id, name: "x" },
      /你名下没有 id 为「.+」的例行任务。先用 list/,
    );
    await fails({ action: "delete", id: theirs!.id }, /你名下没有 id/);
    await fails({ action: "delete", id: "nope" }, /你名下没有 id 为「nope」/);
    assert.ok(await row(theirs!.id));
  });

  test("删除：清掉定时器，链接失效", async () => {
    const created = await ok({
      action: "create",
      name: "临时",
      instruction: "x",
      schedule: { cron: "0 3 * * *" },
      webhook: true,
    });
    const id = idIn(created);
    assert.ok(deps.routines.scheduled().has(id));
    const removed = await ok({ action: "delete", id });
    assert.equal(removed, `已删除例行任务「临时」（id ${id}），它的 webhook 链接已经失效。`);
    assert.equal(await row(id), undefined);
    assert.equal(deps.routines.scheduled().has(id), false);
  });

  test("团队默认时区改了：没写时区的按新时区重排，写了时区的不变", async () => {
    const all = await t.db.select().from(routines);
    const daily = all.find((r) => r.name === "每日巡检" && r.botId === hostBot.id)!;
    const newYear = all.find((r) => r.name === "跨年提醒")!;
    events.length = 0;
    await web.patch("/api/settings", { timezone: "UTC" });
    assert.equal((await row(daily.id))!.nextAt?.getTime(), utc("2026-12-15T09:00:00Z"));
    assert.equal(deps.routines.scheduled().get(daily.id), utc("2026-12-15T09:00:00Z"));
    assert.equal((await row(newYear.id))!.nextAt?.getTime(), newYear.nextAt?.getTime());
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "routines"));
    await web.patch("/api/settings", { timezone: SH });
    assert.equal((await row(daily.id))!.nextAt?.getTime(), utc("2026-12-16T01:00:00Z"));
  });

  test("到点触发：对话里是以例行任务为作者的指令，Bot 用新的会话执行；Bot 正在这个对话里忙也开新任务，不算插话", async () => {
    const created = await ok({
      action: "create",
      name: "半点报告",
      instruction: "报告负载",
      schedule: { cron: "*/30 * * * *" },
      webhook: false,
    });
    const id = idIn(created);
    const before = jobs(host).length;
    // ownJob 还在执行，同一个对话：例行任务的任务照样开出来。
    await advance(30 * 60_000);
    assert.equal(jobs(host).length, before + 1);
    const job = jobs(host).at(-1);
    assert.notEqual(job.sessionId, hostBot.chatId);
    assert.notEqual(job.jobId, ownJob);
    assert.doesNotMatch(job.prompt, /【交接】/);
    assert.match(job.prompt, /例行任务「半点报告」在你自己的对话里触发了/);

    const fired = (await row(id))!;
    assert.equal(fired.count, 1);
    assert.equal(fired.lastStatus, "running");
    assert.equal(fired.lastAt?.getTime(), utc("2026-12-15T02:00:00Z"));
    assert.equal(fired.nextAt?.getTime(), utc("2026-12-15T02:30:00Z"));
    const group1 = await byFire(hostBot.chatId, fired.lastFireId!);
    assert.deepEqual(
      group1.map((m) => m.author),
      [
        { kind: "routine", id, botId: hostBot.id, name: "半点报告", via: "schedule" },
        { kind: "bot", id: hostBot.id },
      ],
    );
    assert.equal(group1[0]!.parts[0]!.kind === "text" && group1[0]!.parts[0]!.text, "报告负载");

    say(host, job.jobId, "负载 0.3，正常");
    await settle();
    assert.equal((await row(id))!.lastStatus, "succeeded");

    // 第二次：交接里是上一次的回复。
    await advance(30 * 60_000);
    const second = jobs(host).at(-1);
    assert.match(
      second.prompt,
      /^【交接】\n这条例行任务上一次触发是在 2026-12-15 10:00（周二）（Asia\/Shanghai），下面是你那次的回复：\n\n负载 0\.3，正常/,
    );
    assert.notEqual(second.sessionId, job.sessionId);
    // 上一次还没做完时又到点：照样开始，交接里写明还没做完。
    await advance(30 * 60_000);
    const third = jobs(host).at(-1);
    assert.match(third.prompt, /那次还没做完，下面是到目前为止的回复/);
    assert.equal((await row(id))!.count, 3);
    // 更早的那次做完不改状态，状态跟着最近的一次。
    say(host, second.jobId, "第二次", "failed");
    await settle();
    assert.equal((await row(id))!.lastStatus, "running");
    say(host, third.jobId, "第三次");
    await settle();
    assert.equal((await row(id))!.lastStatus, "succeeded");
    await ok({ action: "delete", id });
  });

  test("一次性的到点触发后自动删除", async () => {
    const created = await ok({
      action: "create",
      name: "一会儿提醒",
      instruction: "提醒开会",
      schedule: { at: "2026-12-15T11:05" },
      webhook: false,
    });
    const id = idIn(created);
    events.length = 0;
    await advance(10 * 60_000);
    assert.equal(await row(id), undefined);
    assert.equal(deps.routines.scheduled().has(id), false);
    const job = jobs(host).at(-1);
    assert.match(job.prompt, /提醒开会/);
    say(host, job.jobId, "该开会了");
    await settle();
    const msgs = (await page(hostBot.chatId)).filter(
      (m) => m.author.kind === "routine" && m.author.id === id,
    );
    assert.equal(msgs.length, 1);
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "routines"));
  });

  test("群聊里指令 @ 了别的 Bot：两个都唤醒，带同一个触发标记；其中一个离线时结果是失败", async () => {
    await web.post(`/api/chats/${group.id}/messages`, { text: "@团队助手 每天叫上 db-01 报时" });
    const groupJob = jobs(host).at(-1).jobId;
    const created = await ok(
      {
        action: "create",
        name: "一起报时",
        instruction: "@db-01 和你一起报一下当前时间",
        schedule: { cron: "0 12 * * *" },
        webhook: false,
      },
      groupJob,
    );
    assert.match(created, /发到：群聊「巡检」/);
    const id = idIn(created);
    say(host, groupJob, "建好了");

    const res = await web.post<{ fireId: string }>(`/api/routines/${id}/trigger`);
    assert.equal(res.status, 200);
    const { fireId } = res.body;
    const hostJob = jobs(host).at(-1);
    const dbJob = jobs(fileServer).at(-1);
    assert.notEqual(hostJob.sessionId, group.id);
    // 被 @ 的 Bot 用它在这个群聊里的上下文。
    assert.equal(dbJob.sessionId, group.id);
    const fire = await byFire(group.id, fireId);
    assert.deepEqual(
      fire.map((m) => (m.author.kind === "routine" ? `routine:${m.author.via}` : m.author.id)),
      ["routine:manual", hostBot.id, db01.id],
    );
    assert.equal((await row(id))!.lastStatus, "running");
    say(host, hostJob.jobId, "12:00");
    await settle();
    assert.equal((await row(id))!.lastStatus, "running");
    say(fileServer, dbJob.jobId, "12:00");
    await settle();
    assert.equal((await row(id))!.lastStatus, "succeeded");

    await web.post(`/api/routines/${id}/trigger`);
    say(host, jobs(host).at(-1).jobId, "只检查了主机", "partial");
    await settle();
    assert.equal((await row(id))!.lastStatus, "running");
    say(fileServer, jobs(fileServer).at(-1).jobId, "12:01");
    await settle();
    assert.equal((await row(id))!.lastStatus, "partial");

    // db-01 的机器离线：它那条是离线提示，结果立刻是失败，主机 Bot 做完后还是失败。
    fileServer.close();
    await deps.persist.settled();
    const again = (await web.post<{ fireId: string }>(`/api/routines/${id}/trigger`)).body;
    assert.match(jobs(host).at(-1).prompt, /那次只完成了一部分.*只检查了主机/s);
    const offline = (await byFire(group.id, again.fireId)).find(
      (m) => m.author.kind === "bot" && m.author.id === db01.id,
    )!;
    assert.match(offline.parts[0]!.kind === "notice" ? offline.parts[0]!.text : "", /工作环境离线/);
    await settle();
    assert.equal((await row(id))!.lastStatus, "failed");
    say(host, jobs(host).at(-1).jobId, "12:01");
    await settle();
    assert.equal((await row(id))!.lastStatus, "failed");
    fileServer = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
  });

  test("例行任务所属的 Bot 离线：对话里是离线提示，结果是失败", async () => {
    const [mine] = await t.db.select().from(routines).where(eq(routines.botId, db01.id));
    fileServer.close();
    await deps.persist.settled();
    const { fireId } = (await web.post<{ fireId: string }>(`/api/routines/${mine!.id}/trigger`))
      .body;
    await settle();
    const fire = await byFire(group.id, fireId);
    assert.equal(fire.length, 2);
    assert.equal(fire[1]!.parts[0]!.kind, "notice");
    assert.equal((await row(mine!.id))!.lastStatus, "failed");
    fileServer = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
  });

  test("webhook：POST 的 JSON 和纯文本、GET 的查询参数原样附在指令后面，立即返回 202", async () => {
    const [alert] = await t.db.select().from(routines).where(eq(routines.name, "告警排查"));
    const url = `/hook/${alert!.webhookToken}`;
    const app = deps.http;

    const json = await app.request(`${url}?source=grafana`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ alert: "cpu high", value: 97 }),
    });
    assert.equal(json.status, 202);
    const { fireId } = (await json.json()) as { fireId: string };
    const [instruction] = await byFire(hostBot.chatId, fireId);
    assert.deepEqual(instruction!.author, {
      kind: "routine",
      id: alert!.id,
      botId: hostBot.id,
      name: "告警排查",
      via: "webhook",
    });
    const text = instruction!.parts[0]!.kind === "text" ? instruction!.parts[0]!.text : "";
    assert.equal(
      text,
      webhookText("排查告警", {
        method: "POST",
        query: [["source", "grafana"]],
        contentType: "application/json",
        body: '{"alert":"cpu high","value":97}',
      }),
    );
    assert.match(jobs(host).at(-1).prompt, /cpu high/);

    const plain = await app.request(url, { method: "POST", body: "磁盘满了" });
    assert.equal(plain.status, 202);
    assert.match(
      jobs(host).at(-1).prompt,
      /正文（text\/plain;charset=UTF-8）：\n```\n磁盘满了\n```/,
    );

    const get = await app.request(`${url}?host=db-01&level=critical`);
    assert.equal(get.status, 202);
    assert.match(jobs(host).at(-1).prompt, /GET 请求[\s\S]*- host = db-01\n- level = critical/);
    assert.equal((await row(alert!.id))!.count, 3);
  });

  test("webhook：随机串不存在 404，停用的 409，正文太大 413，HEAD 405，都不触发", async () => {
    const [alert] = await t.db.select().from(routines).where(eq(routines.name, "告警排查"));
    const app = deps.http;
    const missing = await app.request("/hook/nope", { method: "POST", body: "x" });
    assert.deepEqual([missing.status, await missing.json()], [404, { error: "没有这个 webhook" }]);

    const big = await app.request(`/hook/${alert!.webhookToken}`, {
      method: "POST",
      body: "x".repeat(WEBHOOK_BODY_MAX + 1),
    });
    assert.equal(big.status, 413);
    const head = await app.request(`/hook/${alert!.webhookToken}`, { method: "HEAD" });
    assert.equal(head.status, 405);

    await web.patch(`/api/routines/${alert!.id}`, { enabled: false });
    const disabled = await app.request(`/hook/${alert!.webhookToken}`);
    assert.equal(disabled.status, 409);
    assert.equal((await row(alert!.id))!.count, 3);
    // 停用的也可以在网页上立即触发。
    assert.equal((await web.post(`/api/routines/${alert!.id}/trigger`)).status, 200);
    assert.equal((await row(alert!.id))!.count, 4);
    await web.patch(`/api/routines/${alert!.id}`, { enabled: true });
  });

  test("webhook 的正文里写了 @Bot名 不会唤醒别的 Bot", async () => {
    await web.post(`/api/chats/${group.id}/messages`, { text: "@团队助手 给个链接" });
    const groupJob = jobs(host).at(-1).jobId;
    const created = await ok(
      { action: "create", name: "群里的钩子", instruction: "看看", webhook: true },
      groupJob,
    );
    say(host, groupJob, "好");
    const token = (await row(idIn(created)))!.webhookToken!;
    const before = jobs(fileServer).length;
    const res = await deps.http.request(`/hook/${token}`, {
      method: "POST",
      body: "@db-01 快来",
    });
    assert.equal(res.status, 202);
    assert.equal(jobs(fileServer).length, before);
    const { fireId } = (await res.json()) as TriggerResult;
    say(host, jobs(host).at(-1).jobId, "已收到群聊事件");
    await settle();
    const history = await web.get<HookEvent[]>(`/api/triggers/${idIn(created)}/events`);
    assert.equal(history.body[0]?.reply, "已收到群聊事件");
    assert.equal(history.body[0]?.id, fireId);
    assert.ok((await byFire(group.id, fireId)).some((m) => m.author.kind === "bot"));
  });

  test("事件触发：过滤后改规则重放，保留原文并独立记录 Bot 回复", async () => {
    const guest = testClient(deps.http);
    assert.equal((await guest.get("/api/triggers")).status, 401);
    const hook = (
      await web.post<Routine>("/api/triggers", {
        botId: hostBot.id,
        name: "发布通知",
        instruction: "总结发布内容",
        filter: { field: "release.action", value: "published" },
      })
    ).body;
    assert.equal(hook.chatId, hostBot.chatId);
    const path = new URL(hook.webhook!).pathname;
    const body = '{ "release": {"action":"created"} }';
    const before = jobs(host).length;
    const response = await deps.http.request(path, { method: "POST", body });
    assert.deepEqual(await response.json(), { filtered: true });
    assert.equal(jobs(host).length, before);
    const history = async () =>
      (await web.get<HookEvent[]>(`/api/triggers/${hook.id}/events`)).body;
    const first = (await history())[0]!;
    assert.equal(first.status, "filtered");
    assert.equal(first.request.body, body);
    const updated = await web.patch<Routine>(`/api/triggers/${hook.id}`, {
      filter: { field: "release.action", value: "created" },
    });
    assert.equal(updated.body.webhook, hook.webhook);
    const replay = await web.post<TriggerResult>(`/api/trigger-events/${first.id}/replay`);
    assert.equal(replay.status, 202);
    assert.equal(jobs(host).length, before + 1);
    say(host, jobs(host).at(-1).jobId, "已创建版本");
    await settle();
    const [event, original] = await history();
    assert.deepEqual(original, first);
    assert.equal(event?.replayOf, first.id);
    assert.equal(event?.id, replay.body.fireId);
    assert.equal(event?.reply, "已创建版本");
    assert.equal(event?.status, "succeeded");
    assert.equal(event?.request.body, body);
    assert.ok(
      (await byFire(hostBot.chatId, replay.body.fireId)).some((m) => m.author.kind === "bot"),
    );
    await web.delete(`/api/routines/${hook.id}`);
  });

  test("停用的到点不触发；Bot 被删后例行任务被级联删除，定时器到点时清掉", async () => {
    const daily = (await t.db.select().from(routines).where(eq(routines.botId, db01.id)))[0]!;
    // 停用：清掉定时器和下次时间。
    const off = await web.patch<{ enabled: boolean; nextAt?: number }>(
      `/api/routines/${daily.id}`,
      { enabled: false },
    );
    assert.equal(off.body.enabled, false);
    assert.equal(off.body.nextAt, undefined);
    assert.equal(deps.routines.scheduled().has(daily.id), false);
    await web.patch(`/api/routines/${daily.id}`, { enabled: true });
    assert.ok(deps.routines.scheduled().has(daily.id));

    const before = jobs(fileServer).length;
    assert.equal((await web.delete(`/api/bots/${db01.id}`)).status, 200);
    assert.equal(await row(daily.id), undefined);
    // 删 Bot 没有通知调度器，定时器还在；到点时发现不在了，丢掉。
    assert.ok(deps.routines.scheduled().has(daily.id));
    await advance(24 * 3600_000);
    assert.equal(deps.routines.scheduled().has(daily.id), false);
    assert.equal(jobs(fileServer).length, before);
    await settle();
  });

  test("server 重启：库里的例行任务重新排上，错过的一次性的停用，执行中的结果改成失败", async () => {
    const all = await t.db.select().from(routines);
    const newYear = all.find((r) => r.name === "跨年提醒")!;
    const daily = all.find((r) => r.name === "每日巡检" && r.botId === hostBot.id)!;
    await t.db.update(routines).set({ lastStatus: "running" }).where(eq(routines.id, daily.id));
    deps.routines.stop();

    // 「重启」到 2027-01-02：跨年提醒错过了。
    const later = fakeClock(utc("2027-01-02T01:30:00Z"));
    const restarted = await testDeps(t.db, { clock: later.clock });
    await restarted.routines.start();
    assert.equal((await row(newYear.id))!.enabled, false);
    assert.equal((await row(newYear.id))!.nextAt, null);
    assert.equal(restarted.routines.scheduled().has(newYear.id), false);
    assert.equal((await row(daily.id))!.lastStatus, "failed");
    // 2027-01-02 是周六，下一个工作日是 1 月 4 日。
    assert.equal(restarted.routines.scheduled().get(daily.id), utc("2027-01-04T01:00:00Z"));
    assert.equal((await row(daily.id))!.nextAt?.getTime(), utc("2027-01-04T01:00:00Z"));
    // 错过的一次性的、没有 webhook：不能再启用。
    assert.equal(await restarted.routines.setEnabled(newYear.id, true, "http://x"), "expired");
    restarted.routines.stop();
    say(host, ownJob, "都建好了");
    await settle();
  });
});

describe("例行任务维护团队文档", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("文档改名仍按 ID 汇报，移入回收站后不触发，恢复不补发，彻底删除后保持暂停", async () => {
    const time = fakeClock(T0);
    const deps = await testDeps(t.db, { clock: time.clock });
    const web = testClient(deps.http);
    const ws = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m", timezone: SH });
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "更新团队进度" });
    const job = jobs(ws).at(-1);
    const { routine } = await deps.routines.create(
      { jobId: job.jobId, botId: bot.id, machineId: "m1", sessionId: job.sessionId },
      {
        action: "create",
        name: "半小时汇报",
        instruction: "汇总最新任务进度",
        schedule: { cron: "*/30 * * * *" },
        webhook: false,
      },
    );
    const { docId } = (await deps.docs.execute(bot.id, {
      op: "create",
      document: {
        title: "进度",
        source: "# 工作概览",
        datasets: {},
        initial: {},
        formulas: {},
        actions: {},
        components: {},
        rules: {},
        summary: "",
      },
    })) as { docId: string };
    await deps.docs.execute(bot.id, { op: "bindRoutine", docId, routineId: routine.id });
    await deps.docs.execute(bot.id, {
      op: "patch",
      docId,
      expectedSeq: 1,
      idempotencyKey: "rename",
      ops: [{ op: "configure", set: { title: "每周进度" } }],
    });
    const tick = () => time.advance(30 * 60000, () => deps.routines.settled());
    const before = jobs(ws).length;
    try {
      await deps.docs.manage(docId, { op: "trash" });
      await tick();
      await tick();
      assert.equal(jobs(ws).length, before);
      await assert.rejects(deps.routines.trigger(routine.id), /暂停/);
      await deps.docs.manage(docId, { op: "restore" });
      assert.equal(jobs(ws).length, before);
      await tick();
      assert.equal(jobs(ws).length, before + 1);
      const latest = jobs(ws).at(-1);
      assert.match(JSON.stringify(latest), new RegExp(docId));
      assert.match(JSON.stringify(latest), /每周进度/);
      await deps.docs.manage(docId, { op: "trash" });
      await deps.docs.manage(docId, { op: "purge", title: "每周进度" });
      await tick();
      assert.equal(jobs(ws).length, before + 1);
      assert.equal((await deps.docs.routine(routine.id))?.paused, true);
    } finally {
      deps.routines.stop();
      for (const task of jobs(ws))
        ws.receive({ type: "done", seq: 1, jobId: task.jobId, status: "succeeded" });
      await deps.runs.settled();
      await deps.routines.settled();
    }
  });
});
