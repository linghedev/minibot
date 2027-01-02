/** 发消息时的设备选择只约束这次任务。通过同名设备、伪造调用和共享消息检查权限范围。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import type { Result } from "@minibot/protocol";
import type { Chat, Device, Message } from "@minibot/protocol/api";
import { skipWithoutDatabase } from "#testing/database.ts";
import { distributedTeam } from "./distributed.fixture.ts";

const disk = { action: "disk" } as const;
const appId = "com.apple.TextEdit";
const computer = {
  action: "computer",
  appId,
  window: "个人窗口",
  step: { kind: "observe" },
} as const;
const unavailable = { error: "设备不可用，请到「设备」页检查状态和权限。" };
const busy = { error: "当前任务尚未结束，不能更改设备范围。" };

function ids(result: Result) {
  assert.ok(result.ok, JSON.stringify(result));
  return (JSON.parse(result.content) as { id: string }[]).map((entry) => entry.id).toSorted();
}

describe("成员消息的设备权限和任务范围", { skip: skipWithoutDatabase }, () => {
  const team = distributedTeam();

  test("普通消息按设备页的设置请求操作，暂停的设备不可用，启用的操作仍需授权", async () => {
    const { pair, start, pending, decide, owner } = team();
    const mac = await pair();
    const paused = await pair();
    await mac.change(false, false, ["disk"]);
    await paused.change(false, true);
    const task = await start();
    assert.equal(task.job.deviceTargets, undefined);
    const list = await task.list();
    assert.ok(list.ok);
    assert.deepEqual(JSON.parse(list.content), [
      { id: mac.id, name: mac.name, online: true, capabilities: ["disk"] },
    ]);
    assert.equal((await task.request(paused.id, disk)()).ok, false);
    assert.equal((await task.request(mac.id, { action: "read", path: "订单.csv" })()).ok, false);
    assert.equal(paused.prepares().length + mac.prepares().length, 0);
    const result = task.request(mac.id, disk);
    const request = await pending(await mac.ready());
    assert.equal((await decide(request, owner, "deny")).status, 200);
    assert.equal((await result()).ok, false);
    assert.equal(mac.executes().length, 0);
    await task.finish();
  });

  test("选择一台不会展示或预检另一台同名设备，下一条普通消息恢复自动选择", async () => {
    const { pair, start, history, observer } = team();
    const selected = await pair();
    const hidden = await pair({ capabilities: ["disk", "computer"], computerApps: [appId] });
    const first = await start([selected.target("disk")]);
    assert.deepEqual(first.job.deviceTargets, [selected.target("disk")]);
    assert.equal(first.job.devices, true);
    assert.equal(first.job.computer, undefined);
    assert.deepEqual(ids(await first.list()), [selected.id]);
    const concealed = await first.list("computer");
    if (concealed.ok) assert.deepEqual(ids(concealed), []);
    assert.equal((await first.request(hidden.id, disk)()).ok, false);
    assert.equal((await first.request(hidden.id, computer)()).ok, false);
    assert.equal(hidden.prepares().length, 0);
    await first.finish();
    const second = await start();
    assert.equal(second.job.deviceTargets, undefined);
    assert.equal(second.job.computer, true);
    assert.deepEqual(ids(await second.list()), [selected.id, hidden.id].toSorted());
    assert.deepEqual(ids(await second.list("computer")), [hidden.id]);
    await second.finish();
    const visible = JSON.stringify([observer.sent, await history(), second.job.prompt]);
    for (const secret of [selected.id, hidden.id, hidden.name, appId, selected.policy.root])
      assert.ok(!visible.includes(secret), "私有目标不得进入共享历史和其他成员的事件");
  });

  test("选择仅工作环境后，服务端拒绝伪造的设备请求和电脑操作", async () => {
    const { pair, start } = team();
    const mac = await pair({ capabilities: ["disk", "computer"], computerApps: [appId] });
    const task = await start([]);
    assert.deepEqual(task.job.deviceTargets, []);
    assert.equal(task.job.devices, undefined);
    assert.equal(task.job.computer, undefined);
    for (const reply of [
      await task.list(),
      await task.list("computer"),
      await task.request(mac.id, disk)(),
      await task.request(mac.id, computer)(),
    ])
      assert.equal(reply.ok, false);
    assert.equal(mac.prepares().length, 0);
    await task.finish();
  });

  test("一次任务分别在两台设备执行，逐次校验审批人，一台断线时另一台仍可操作", async () => {
    const { pair, start, pending, decide, peer, bot, owner } = team();
    const first = await pair();
    const second = await pair();
    const task = await start([first.target("disk"), second.target("disk")]);
    assert.deepEqual(ids(await task.list()), [first.id, second.id].toSorted());
    for (const [index, mac] of [first, second].entries()) {
      const result = task.request(mac.id, disk);
      const request = await pending(await mac.ready());
      assert.equal(request.botId, bot.id);
      assert.equal(request.deviceId, mac.id);
      assert.equal(request.target, mac.policy.root);
      assert.equal((await decide(request, peer)).status, 404);
      assert.equal(mac.executes().length, 0);
      assert.equal((await decide(request)).status, 200);
      const execution = await mac.execute();
      assert.equal(execution.operationId, request.id);
      assert.deepEqual(execution.operation, disk);
      const available = index + 10;
      mac.respond(request.id, { kind: "disk", available, total: 100 });
      const response = await result();
      assert.ok(response.ok);
      assert.deepEqual(JSON.parse(response.content), {
        availableBytes: available,
        totalBytes: 100,
      });
      if (!index) {
        first.link.close();
        assert.equal((await task.request(first.id, disk)()).ok, false);
        assert.equal(second.prepares().length, 0);
      }
    }
    assert.deepEqual((await owner.get("/api/device-requests")).body, []);
    await task.finish();
    for (const [mac, other] of [
      [first, second],
      [second, first],
    ] as const) {
      const frames = JSON.stringify(mac.link.sent);
      for (const marker of [other.id, task.job.token, task.job.jobId, task.job.prompt])
        assert.ok(!frames.includes(marker), "设备收到其他设备或完整任务的私有字段");
    }
  });

  test("不合法、不可见和不可用的设备均在写入消息前拒绝，另一台在线也不替换", async () => {
    const { pair, owner, peer, path, history, jobs } = team();
    const good = await pair();
    const privateMac = await pair();
    const off = await pair();
    const paused = await pair();
    const disabled = await pair();
    off.link.close();
    await paused.change(false, true);
    await disabled.change(false, false, []);
    const before = await history();
    const count = jobs().length;
    for (const [deviceTargets, error] of [
      [null, "请选择设备"],
      ["x", "请选择设备"],
      [[{ ...good.target(), deviceId: "..." }], "设备编号无效"],
      [[{ deviceId: good.id, capabilities: [] }], "请至少选择一种设备操作"],
      [[good.target("read", "read")], "不能重复选择设备操作"],
      [[good.target("read"), good.target("disk")], "不能重复选择同一台设备"],
      [
        Array.from({ length: 9 }, () => ({ ...good.target(), deviceId: randomUUID() })),
        "一次最多选择 8 台设备",
      ],
    ] as const) {
      const rejected = await owner.post(path(), { text: "无效设备", deviceTargets });
      assert.deepEqual([rejected.status, rejected.body], [400, { error }]);
    }
    for (const invalid of [
      good.id,
      { deviceId: good.id },
      { deviceId: good.id, capabilities: ["missing"] },
    ])
      assert.equal(
        (await owner.post(path(), { text: "缺少有效操作", deviceTargets: [invalid] })).status,
        400,
      );
    for (const [client, deviceTargets] of [
      [peer, [privateMac.target()]],
      [peer, [{ ...good.target(), deviceId: randomUUID() }]],
      [owner, [good.target(), off.target()]],
      [owner, [paused.target()]],
      [owner, [disabled.target()]],
      [owner, [good.target("disk", "git")]],
    ] as const) {
      const response = await client.post(path(), { text: "目标不可用", deviceTargets });
      assert.deepEqual([response.status, response.body], [409, unavailable]);
    }
    assert.deepEqual(await history(), before);
    assert.equal(jobs().length, count);
    assert.equal(good.prepares().length, 0);
  });

  test("同一消息编号只能重复提交原范围，插话不能增加设备或切换到仅工作环境", async () => {
    const { pair, owner, path, workspace, jobs, task, history } = team();
    const one = await pair();
    const two = await pair();
    const input = {
      clientMessageId: randomUUID(),
      text: "盘点",
      deviceTargets: [one.target("disk")],
    };
    const first = await owner.post<Message>(path(), input);
    assert.equal(first.status, 200);
    const running = task(jobs().at(-1)!);
    const before = await history();
    assert.equal((await owner.post<Message>(path(), input)).body.id, first.body.id);
    for (const deviceTargets of [[two.target("disk")], [one.target("read")], [], undefined]) {
      const repeated = await owner.post(path(), { ...input, deviceTargets });
      assert.deepEqual(
        [repeated.status, repeated.body],
        [409, { error: "这条消息已发送，内容已变更，请核对后再发" }],
      );
    }
    const offset = workspace.sent.length;
    for (const deviceTargets of [[two.target()], [], input.deviceTargets]) {
      const steered = await owner.post(path(), { text: "更换设备", deviceTargets });
      assert.deepEqual([steered.status, steered.body], [409, busy]);
    }
    assert.deepEqual(await history(), before);
    assert.ok(
      !workspace.sent.slice(offset).some((frame) => frame.type === "steer" || frame.type === "job"),
    );
    assert.equal((await owner.post(path(), { text: "继续核对" })).status, 200);
    assert.ok(workspace.sent.slice(offset).some((frame) => frame.type === "steer"));
    assert.deepEqual(ids(await running.list()), [one.id]);
    assert.equal((await running.request(two.id, disk)()).ok, false);
    await running.finish();
  });

  test("只调换设备和操作顺序的重发不重复派发，原任务保留成员选择时的顺序", async () => {
    const { pair, owner, path, jobs, task } = team();
    const first = await pair();
    const second = await pair();
    const input = {
      clientMessageId: randomUUID(),
      text: "读取订单",
      deviceTargets: [second.target("read", "disk"), first.target("read")],
    };
    const count = jobs().length;
    const sent = await owner.post<Message>(path(), input);
    assert.equal(sent.status, 200);
    const running = task(jobs().at(-1)!);
    assert.deepEqual(running.job.deviceTargets, input.deviceTargets);
    second.link.close();
    const repeated = await owner.post<Message>(path(), {
      ...input,
      deviceTargets: [first.target("read"), second.target("disk", "read")],
    });
    assert.equal(repeated.status, 200);
    assert.equal(repeated.body.id, sent.body.id);
    assert.equal(jobs().length, count + 1);
    await running.finish();
  });

  test("群里没有接收人或部分 Bot 正忙时，不向其他 Bot 派发选机消息", async () => {
    const { pair, owner, bot, other, path, history, workspace, jobs, task } = team();
    const mac = await pair();
    const group = await owner.post<Chat>("/api/chats", {
      name: "任务讨论",
      memberBotIds: [bot.id, other.id],
    });
    const chat = group.body.id;
    const send = (text: string) =>
      owner.post(path(chat), { text, deviceTargets: [mac.target("disk")] });
    const noTarget = await send("请帮忙");
    assert.deepEqual(
      [noTarget.status, noTarget.body],
      [400, { error: "使用设备时请指定接收任务的 Bot。" }],
    );
    assert.equal((await send("@" + bot.name + " 请核对")).status, 200);
    const current = task(jobs().at(-1)!);
    const before = await history(chat);
    const offset = workspace.sent.length;
    const rejected = await send("@" + other.name + " @" + bot.name + " 请一起核对");
    assert.deepEqual([rejected.status, rejected.body], [409, busy]);
    assert.deepEqual(await history(chat), before);
    assert.ok(
      !workspace.sent.slice(offset).some((frame) => frame.type === "steer" || frame.type === "job"),
    );
    await current.finish();
  });

  test("同一群聊的两个 Bot 各自持有选机范围，取消共享后不再向同事开放", async () => {
    const { pair, owner, peer, bot, other, jobs, task, path } = team();
    const selected = await pair({ capabilities: ["disk", "computer"], computerApps: [appId] });
    const hidden = await pair();
    await selected.change(true);
    await hidden.change(true);
    const shared = (await peer.get<Device[]>("/api/devices")).body.find(
      ({ id }) => id === selected.id,
    );
    assert.ok(shared);
    assert.equal(shared.owner, undefined);
    assert.deepEqual(shared.available, ["disk"]);
    const group = await owner.post<Chat>("/api/chats", {
      name: "联合检查",
      memberBotIds: [bot.id, other.id],
    });
    assert.equal(group.status, 200);
    const count = jobs().length;
    const sent = await peer.post(path(group.body.id), {
      text: "@" + bot.name + " @" + other.name + " 请核对",
      deviceTargets: [selected.target("disk")],
    });
    assert.equal(sent.status, 200);
    const tasks = jobs()
      .slice(count)
      .map((job) => task(job));
    assert.deepEqual(tasks.map((run) => run.job.bot.id).toSorted(), [bot.id, other.id].toSorted());
    for (const run of tasks) {
      assert.equal(run.job.computer, undefined);
      assert.deepEqual(ids(await run.list()), [selected.id]);
    }
    await selected.change(false);
    for (const run of tasks) {
      const listed = await run.list();
      if (listed.ok) assert.deepEqual(ids(listed), []);
      assert.equal((await run.request(selected.id, disk)()).ok, false);
      await run.finish();
    }
    assert.equal(selected.prepares().length, 0);
  });

  test("失败重试沿用原选择并重新检查在线状态，切换模型也不能扩展范围", async () => {
    const { pair, start, owner, jobs, task, history } = team();
    const first = await pair();
    const second = await pair();
    const original = await start([first.target("disk")]);
    await original.finish("failed");
    const reply = (await history()).at(-1)!;
    const retry = "/api/messages/" + reply.id + "/retry";
    await first.change(false, false, ["read"]);
    const restricted = await owner.post(retry, { runId: original.job.jobId });
    assert.deepEqual([restricted.status, restricted.body], [409, unavailable]);
    await first.change(false);
    assert.equal(
      (await owner.post(retry, { runId: original.job.jobId, model: "faux/m2" })).status,
      200,
    );
    const retried = task(jobs().at(-1)!);
    assert.notEqual(retried.job.jobId, original.job.jobId);
    assert.equal(retried.job.model.id, "m2");
    assert.deepEqual(retried.job.deviceTargets, [first.target("disk")]);
    await retried.finish("failed");
    first.link.close();
    const count = jobs().length;
    const response = await owner.post(retry, { runId: retried.job.jobId });
    assert.deepEqual([response.status, response.body], [409, unavailable]);
    assert.equal(jobs().length, count);
    assert.equal(second.prepares().length, 0);
  });

  test("首次未派发的回复重试后，仍然不能从仅工作环境变为自动选择", async () => {
    const { pair, createBot, owner, history, path, jobs, task } = team();
    await pair();
    const unconfigured = await createBot("待配置助理");
    const sent = await owner.post(path(unconfigured.chatId), {
      text: "查看库存",
      deviceTargets: [],
    });
    assert.equal(sent.status, 200);
    const reply = (await history(unconfigured.chatId)).at(-1)!;
    assert.equal(reply.run, undefined);
    const retry = await owner.post("/api/messages/" + reply.id + "/retry", {
      runId: null,
      model: "faux/m",
    });
    assert.equal(retry.status, 200);
    const next = task(jobs().at(-1)!);
    assert.deepEqual(next.job.deviceTargets, []);
    assert.equal(next.job.devices, undefined);
    await next.finish();
  });
});
