/** 设备浏览器与文档、仓库工具的授权测试。只操作临时库和模拟设备，不访问实际网页或个人目录。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DeviceAction, DevicePolicy } from "@minibot/protocol";
import type {
  Chat,
  Device,
  DeviceGrant,
  DeviceGrantBody,
  DeviceRecord,
} from "@minibot/protocol/api";
import { skipWithoutDatabase } from "#testing/database.ts";
import { distributedTeam } from "./distributed.fixture.ts";

const site = "https://orders.example.com";
const secondSite = "https://stock.example.com";
const page = { action: "browser", url: site + "/my-orders?q=123" } as const;
const browser = {
  capabilities: ["browser", "disk"],
  browserSites: [site, secondSite],
} satisfies Partial<DevicePolicy>;
const snippet = "回执限定内容 6421";
const text = { kind: "text", text: snippet } as const;

describe("工作环境请求设备浏览器、Git 和 Office", { skip: skipWithoutDatabase }, () => {
  const team = distributedTeam();
  function grant(version: number) {
    const { member, bot } = team();
    return {
      kind: "browser",
      version,
      botId: bot.id,
      memberId: member.id,
      machineId: bot.machineId!,
      chatId: bot.chatId,
      model: "faux/m",
      site,
      expiresAt: Date.now() + 600000,
    } satisfies DeviceGrantBody;
  }

  test("两台设备各有操作范围，即使网站已获长期授权也不能跨设备或超出本次选择", async () => {
    const { pair, owner, start } = team();
    const appId = "com.apple.TextEdit";
    const policy = {
      ...browser,
      computerApps: [appId],
      capabilities: ["browser", "disk", "read", "git", "computer"],
    } satisfies Partial<DevicePolicy>;
    const first = await pair(policy);
    const second = await pair(policy);
    const issued = await owner.post(first.api + "/grants", grant(first.version));
    assert.equal(issued.status, 200);
    const targets = [first.target("read", "disk"), second.target("browser", "computer")];
    const task = await start(targets);
    assert.deepEqual(task.job.deviceTargets, targets);
    assert.equal(task.job.computer, true);
    const list = await task.list();
    assert.ok(list.ok);
    const devices = JSON.parse(list.content) as {
      id: string;
      capabilities: string[];
      browserSites?: string[];
    }[];
    assert.equal(devices.length, 2);
    const files = devices.find(({ id }) => id === first.id);
    const desk = devices.find(({ id }) => id === second.id);
    assert.deepEqual(files?.capabilities.toSorted(), ["disk", "read"]);
    assert.equal(files?.browserSites, undefined);
    assert.deepEqual(desk?.capabilities, ["browser"]);
    assert.deepEqual(desk?.browserSites, browser.browserSites);
    const windows = await task.list("computer");
    assert.ok(windows.ok);
    assert.deepEqual(JSON.parse(windows.content), [
      { id: second.id, name: second.name, apps: [appId] },
    ]);
    for (const [deviceId, operation] of [
      [first.id, page],
      [first.id, { action: "computer", appId, window: "个人窗口", step: { kind: "observe" } }],
      [second.id, { action: "read", path: "订单.csv" }],
      [second.id, { action: "git", op: "status", cwd: "." }],
    ] as const)
      assert.equal((await task.request(deviceId, operation)()).ok, false);
    assert.equal(first.prepares().length + second.prepares().length, 0);
    await task.finish();
  });

  test("共享设备也不向同事和群聊开放登录网站；站点、端口和子域名必须精确匹配", async () => {
    const { owner, peer, bot, pair, start, pending, decide, observer, history } = team();
    const mac = await pair(browser);
    const managed = await mac.change(true);
    assert.deepEqual(managed.owner?.browserSites, [site, secondSite]);
    const shared = (await peer.get<Device[]>("/api/devices")).body.find(({ id }) => id === mac.id);
    assert.deepEqual(shared?.available, ["disk"]);
    assert.ok(!JSON.stringify(shared).includes(site));
    const group = await owner.post<Chat>("/api/chats", {
      name: "联查",
      leadBotId: bot.id,
      memberBotIds: [bot.id],
    });
    assert.equal(group.status, 200);
    for (const [user, chatId] of [
      [peer, bot.chatId],
      [owner, group.body.id],
    ] as const) {
      const current = await start([mac.target("disk")], user, chatId);
      const list = await current.list();
      assert.ok(list.ok);
      assert.doesNotMatch(list.content, /browser|orders\.example|stock\.example/);
      assert.equal((await current.request(mac.id, page)()).ok, false);
      await current.finish();
    }
    const direct = await start([mac.target("browser")]);
    const list = await direct.list();
    assert.ok(list.ok);
    assert.deepEqual(JSON.parse(list.content)[0].browserSites, [site, secondSite]);
    for (const url of ["https://sub.orders.example.com/", site + ":444/", site + ".example.com/"]) {
      assert.equal((await direct.request(mac.id, { action: "browser", url })()).ok, false);
    }
    assert.equal(mac.prepares().length, 0);
    const read = direct.request(mac.id, page);
    const card = await pending(await mac.ready(page.url));
    assert.equal(card.target, page.url);
    assert.deepEqual(card.operation, page);
    assert.equal((await decide(card, peer)).status, 404);
    assert.equal((await decide(card)).status, 200);
    const execution = await mac.execute();
    assert.deepEqual(execution.operation, page);
    mac.respond(execution.operationId, text);
    const result = await read();
    assert.ok(result.ok);
    assert.ok(result.content.includes(snippet));
    await direct.finish();
    const records = (await owner.get<DeviceRecord[]>(mac.api + "/records")).body;
    assert.equal(records.length, 1);
    assert.deepEqual(
      [records[0]!.action, records[0]!.status, records[0]!.basis],
      ["browser", "succeeded", "once"],
    );
    for (const record of [observer.sent, await history(), records])
      for (const marker of [site, secondSite, snippet, mac.policy.root, card.version])
        assert.ok(
          !JSON.stringify(record).includes(marker),
          "设备站点、操作参数或结果进入永久记录或团队事件",
        );
  });

  test("本人在设备上拒绝发送网页摘录时保留拒绝回执，并提示网站可能已经收到访问", async () => {
    const { pair, owner, start, pending, decide } = team();
    const mac = await pair(browser);
    const task = await start([mac.target("browser")]);
    const response = task.request(mac.id, page);
    const card = await pending(await mac.ready(page.url));
    assert.equal((await decide(card)).status, 200);
    const execution = await mac.execute();
    mac.respond(execution.operationId, { kind: "error", code: "denied" });
    const result = await response();
    assert.ok(!result.ok);
    assert.match(result.error, /没有同意发送网页摘录.*网站可能已收到访问/);
    assert.doesNotMatch(result.error, /未执行|orders\.example/);
    await task.finish();
    const records = (await owner.get<DeviceRecord[]>(mac.api + "/records")).body;
    assert.equal(records[0]?.status, "denied");
  });

  test("网站授权只适用于本人指定 Bot 的单聊和精确站点，撤销后拒收迟到结果", async () => {
    const { pair, owner, peer, peerId, bot, other, start, pending, decide } = team();
    const mac = await pair(browser);
    await mac.change(true);
    const grants = mac.api + "/grants";
    const group = await owner.post<Chat>("/api/chats", {
      name: "群内复核",
      memberBotIds: [bot.id],
    });
    const body = grant(mac.version);
    assert.equal((await peer.post(grants, body)).status, 404);
    for (const change of [
      { memberId: peerId },
      { chatId: group.body.id },
      { botId: other.id },
      { site: "https://other.example.com" },
      { model: "faux/m2" },
    ])
      assert.equal((await owner.post(grants, { ...body, ...change })).status, 409);
    for (const invalid of [
      "http://orders.example.com",
      site + "/private",
      "https://*.example.com",
      "https://127.0.0.1",
      "https://portal.local",
      "https://user@orders.example.com",
    ])
      assert.equal((await owner.post(grants, { ...body, site: invalid })).status, 400);
    const issued = await owner.post<DeviceGrant>(grants, {
      ...body,
      site: site.toUpperCase() + "/",
    });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.ok(issued.body.active && issued.body.kind === "browser");
    assert.equal(issued.body.site, site);
    const otherTask = await start([mac.target("browser")], owner, other.chatId);
    const fromOther = otherTask.request(mac.id, page);
    const otherCard = await pending(await mac.ready(page.url));
    assert.equal((await decide(otherCard, owner, "deny")).status, 200);
    assert.equal((await fromOther()).ok, false);
    await otherTask.finish();

    const task = await start([mac.target("browser")]);
    const different = task.request(mac.id, { action: "browser", url: secondSite });
    const newCard = await pending(await mac.ready(secondSite + "/", 1));
    assert.equal((await decide(newCard, owner, "deny")).status, 200);
    assert.equal((await different()).ok, false);
    assert.equal(mac.executes().length, 0);

    const approved = task.request(mac.id, { action: "browser", url: site.toUpperCase() });
    const prepared = await mac.ready(site + "/", 2);
    assert.deepEqual(prepared.operation, { action: "browser", url: site + "/" });
    const first = await mac.execute();
    assert.deepEqual(first.operation, prepared.operation);
    assert.deepEqual((await owner.get("/api/device-requests")).body, []);
    mac.respond(first.operationId, text);
    const result = await approved();
    assert.ok(result.ok && result.content.includes(snippet));
    const records = (await owner.get<DeviceRecord[]>(mac.api + "/records")).body;
    assert.ok(records.some((item) => item.basis === "grant" && item.status === "succeeded"));

    const inFlight = task.request(mac.id, page);
    await mac.ready(page.url, 3);
    const execute = await mac.execute(1);
    const revoke = grants + "/" + issued.body.id;
    assert.equal((await peer.delete(revoke)).status, 404);
    assert.equal((await owner.delete(revoke)).status, 200);
    mac.respond(execute.operationId, text);
    const response = await inFlight();
    assert.equal(response.ok, false);
    assert.ok(!JSON.stringify(response).includes(snippet));
    await task.finish();
  });

  test("只开放浏览器时群聊和同事无法选机，同事插话立即终止本人已获授权的读取", async () => {
    const { pair, owner, peer, bot, start, path, history, jobs } = team();
    const mac = await pair({ ...browser, capabilities: ["browser"] });
    await mac.change(true);
    const group = await owner.post<Chat>("/api/chats", {
      name: "共享核对",
      leadBotId: bot.id,
      memberBotIds: [bot.id],
    });
    const count = jobs().length;
    for (const [user, chatId] of [
      [owner, group.body.id],
      [peer, bot.chatId],
    ] as const) {
      const before = await history(chatId);
      const result = await user.post(path(chatId), {
        text: "查询订单",
        deviceTargets: [mac.target()],
      });
      assert.deepEqual(
        [result.status, result.body],
        [409, { error: "设备不可用，请到「设备」页检查状态和权限。" }],
      );
      assert.deepEqual(await history(chatId), before);
    }
    assert.equal(jobs().length, count);

    assert.equal((await owner.post(mac.api + "/grants", grant(mac.version))).status, 200);
    const task = await start([mac.target()]);
    const reading = task.request(mac.id, page);
    await mac.ready(page.url);
    const { operationId } = await mac.execute();
    assert.equal((await peer.post(path(), { text: "我也来核对" })).status, 200);
    assert.equal(jobs().length, count + 1);
    mac.respond(operationId, text);
    const result = await reading();
    assert.equal(result.ok, false);
    assert.ok(!JSON.stringify(result).includes(snippet));
    assert.equal((await task.list()).ok, false);
    assert.equal((await task.request(mac.id, page)()).ok, false);
    assert.equal(mac.prepares().length, 1);
    await task.finish();
  });

  test("换工作环境后重试沿用选机范围，原网站授权失效，切回后也不恢复", async () => {
    const { createBot, pair, owner, start, history, jobs, task, joinWorkspace, pending, decide } =
      team();
    const bot = await createBot("换机核对", "faux/m");
    const mac = await pair(browser);
    const body = { ...grant(mac.version), botId: bot.id, chatId: bot.chatId };
    const grants = mac.api + "/grants";
    assert.equal((await owner.post(grants, body)).status, 200);
    const targets = [mac.target("browser")];
    const original = await start(targets, owner, bot.chatId);
    await original.finish("failed");
    const reply = (await history(bot.chatId)).at(-1)!;
    const remoteId = "other-workspace";
    const remote = await joinWorkspace(remoteId);
    const move = (machineId: string) => owner.patch("/api/bots/" + bot.id, { machineId });
    assert.equal((await move(remoteId)).status, 200);
    assert.equal((await owner.post(grants, body)).status, 409);
    const retry = await owner.post("/api/messages/" + reply.id + "/retry", {
      runId: original.job.jobId,
    });
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(jobs(remote).length, 1);
    const rerun = task(jobs(remote)[0]!, remote);
    assert.deepEqual(rerun.job.deviceTargets, targets);
    const reading = rerun.request(mac.id, page);
    const card = await pending(await mac.ready(page.url));
    assert.equal(card.machineId, remoteId);
    assert.equal(mac.executes().length, 0);
    assert.equal((await decide(card, owner, "deny")).status, 200);
    assert.equal((await reading()).ok, false);
    await rerun.finish();
    assert.equal((await move(body.machineId)).status, 200);
    const saved = await owner.get<DeviceGrant[]>(grants);
    assert.equal(saved.body[0]?.active, false);
  });

  test("设备列表步骤结束后，不能重用工具编号申请一次新的设备操作", async () => {
    const { pair, start } = team();
    const mac = await pair();
    const task = await start([mac.target("disk")]);
    const id = "finished-list";
    assert.ok((await task.list(undefined, id)).ok);
    const result = await task.request(mac.id, { action: "disk" }, id)();
    assert.equal(result.ok, false);
    assert.equal(mac.prepares().length, 0);
    await task.finish();
  });

  test("设备迟到的成功结果在超时回调运行前也不能交给模型", async (t) => {
    const { pair, owner, start, pending, decide } = team();
    const mac = await pair({ capabilities: ["git"] });
    const task = await start([mac.target("git")]);
    const checking = task.request(mac.id, { action: "git", op: "branch", cwd: "." });
    const card = await pending(await mac.ready());
    assert.equal((await decide(card)).status, 200);
    const execution = await mac.execute();
    const now = Date.now.bind(Date);
    const offset = execution.deadline - now() + 1;
    const clock = t.mock.method(Date, "now", () => now() + offset);
    try {
      mac.respond(execution.operationId, text);
      const result = await checking();
      assert.equal(result.ok, false);
      assert.ok(!JSON.stringify(result).includes(snippet));
    } finally {
      clock.mock.restore();
    }
    await task.finish();
    const records = (await owner.get<DeviceRecord[]>(mac.api + "/records")).body;
    assert.equal(records[0]?.status, "unknown");
  });

  test("更换 Bot 的模型后，设备立即关闭旧授权下的网页确认", async () => {
    const { pair, owner, bot, start } = team();
    const mac = await pair(browser);
    assert.equal((await owner.post(mac.api + "/grants", grant(mac.version))).status, 200);
    const task = await start([mac.target("browser")]);
    const reading = task.request(mac.id, page);
    await mac.ready(page.url);
    const execution = await mac.execute();
    try {
      assert.equal((await owner.patch("/api/bots/" + bot.id, { model: "faux/m2" })).status, 200);
      assert.ok(
        mac.link.sent.some(
          (frame) => frame.type === "device.cancel" && frame.operationId === execution.operationId,
        ),
      );
      mac.respond(execution.operationId, text);
      const result = await reading();
      assert.equal(result.ok, false);
      assert.ok(!JSON.stringify(result).includes(snippet));
    } finally {
      await task.finish();
      assert.equal((await owner.patch("/api/bots/" + bot.id, { model: "faux/m" })).status, 200);
    }
  });

  test("同一台电脑并行服务两位成员和两个 Bot，撤销网站授权不影响独立的 Git 请求", async () => {
    const { pair, owner, peer, other, peerId, start, pending, decide } = team();
    const mac = await pair({ ...browser, capabilities: ["browser", "git"] });
    await mac.change(true);
    const grants = mac.api + "/grants";
    const issued = await owner.post<DeviceGrant>(grants, grant(mac.version));
    assert.equal(issued.status, 200);
    const [personal, shared] = await Promise.all([
      start([mac.target("browser")]),
      start([mac.target("git")], peer, other.chatId),
    ]);
    const reading = personal.request(mac.id, page);
    await mac.ready(page.url);
    const browserRun = await mac.execute();
    const checking = shared.request(mac.id, { action: "git", op: "branch", cwd: "." });
    const card = await pending(await mac.ready(mac.policy.root, 1));
    assert.equal(card.botId, other.id);
    assert.equal(card.memberId, peerId);
    assert.equal((await owner.delete(grants + "/" + issued.body.id)).status, 200);
    mac.respond(browserRun.operationId, text);
    const rejected = await reading();
    assert.equal(rejected.ok, false);
    assert.ok(!JSON.stringify(rejected).includes(snippet));
    assert.equal((await decide(card)).status, 200);
    const gitRun = await mac.execute(1);
    assert.equal(gitRun.operationId, card.id);
    mac.respond(gitRun.operationId, { kind: "text", text: "branch-9182" });
    const result = await checking();
    assert.ok(
      result.ok && result.content.includes("branch-9182") && !result.content.includes(snippet),
    );
    await Promise.all([personal.finish(), shared.finish()]);
  });

  test("预检回报其他网址时拒绝授权，文件读取许可也不能代替网站、Git 或 Office 审批", async () => {
    const { pair, start, owner, pending, decide } = team();
    const mac = await pair({ ...browser, capabilities: ["read", "office", "git", "browser"] });
    const body = grant(mac.version);
    const granted = await owner.post(mac.api + "/grants", {
      kind: "member",
      directory: ".",
      version: mac.version,
      botId: body.botId,
      memberId: body.memberId,
      machineId: body.machineId,
      chatId: body.chatId,
      model: body.model,
      expiresAt: body.expiresAt,
    });
    assert.equal(granted.status, 200);
    const task = await start([mac.target()]);
    const invalid = task.request(mac.id, page);
    await mac.ready(secondSite + "/");
    assert.equal((await invalid()).ok, false);
    assert.equal(mac.executes().length, 0);
    const actions: [DeviceAction, string][] = [
      [page, page.url],
      [{ action: "office", path: "表格/订单.xlsx" }, mac.policy.root + "/表格/订单.xlsx"],
      [{ action: "git", op: "status", cwd: "." }, mac.policy.root],
      [{ action: "git", op: "log", cwd: "仓库" }, mac.policy.root + "/仓库"],
      [{ action: "git", op: "branch", cwd: "仓库" }, mac.policy.root + "/仓库"],
    ];
    for (const [index, [action, target]] of actions.entries()) {
      const result = task.request(mac.id, action);
      const request = await pending(await mac.ready(target, index + 1));
      assert.deepEqual(request.operation, action);
      assert.equal(mac.executes().length, index);
      assert.equal((await decide(request)).status, 200);
      const execution = await mac.execute(index);
      assert.equal(execution.uploadToken, undefined);
      mac.respond(request.id, text);
      const reply = await result();
      assert.ok(reply.ok);
      assert.ok(reply.content.includes(snippet));
    }
    await task.finish();
  });

  test("设备不能借磁盘检查传回任意正文，Git 不能伪装文件上传", async () => {
    const { pair, start, pending, decide } = team();
    const mac = await pair({ capabilities: ["git", "disk"] });
    const task = await start([mac.target()]);
    const operations = [
      [{ action: "disk" }, text],
      [
        { action: "git", op: "log", cwd: "." },
        { kind: "file", size: 46 },
      ],
    ] as const;
    for (const [index, [action, outcome]] of operations.entries()) {
      const result = task.request(mac.id, action);
      const request = await pending(await mac.ready(mac.policy.root, index));
      assert.equal((await decide(request)).status, 200);
      const execution = await mac.execute(index);
      mac.respond(execution.operationId, outcome);
      const reply = await result();
      assert.equal(reply.ok, false);
      assert.ok(!JSON.stringify(reply).includes(snippet));
    }
    await task.finish();
  });
});
