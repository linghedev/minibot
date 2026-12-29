import assert from "node:assert/strict";
import { test } from "node:test";
import { type Hello, JOB_RECOVERY_TTL_MS, REJECT_CODE } from "@minibot/protocol";
import {
  type Admission,
  type CallSource,
  createHub,
  type Hub,
  type JobState,
  type PartChange,
  storable,
} from "./hub.ts";
import { connectRunner, FakeSocket, joinKeyOnly } from "#testing/runner.ts";

const key = "k";

// 这个文件里的 hub 都用加入密钥 "k"；不传 `over` 时是主机 `m1`。
const connect = (hub: Hub, over: Partial<Hello> = {}) =>
  connectRunner(hub, { joinKey: key, ...over });

const input = {
  machineId: "m1",
  sessionId: "t1",
  bot: { id: "b1", name: "主机", prompt: "" },
  model: { provider: "p", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "hi",
};

// hub 只留着执行中的任务；结束的由 `onJobEnd` 交出来，测试里收在一个 Map 里。
function collectEnded() {
  const ended = new Map<string, JobState>();
  return { ended, onJobEnd: (job: JobState) => void ended.set(job.id, job) };
}

test("加入密钥或协议版本不对时拒绝连接", () => {
  const hub = createHub(joinKeyOnly("k"));
  assert.equal(connect(hub, { joinKey: "x" }).closed?.code, REJECT_CODE);
  assert.equal(connect(hub, { protocol: 99 }).closed?.code, REJECT_CODE);
  const notHello = new FakeSocket();
  hub.attach(notHello.asWebSocket());
  notHello.receive({ type: "event" });
  assert.equal(notHello.closed?.code, REJECT_CODE);
  assert.equal(hub.machines().length, 0);
});

test("事件按 seq 去重，done 之后回 ack 并收回令牌", () => {
  const memories: string[][] = [];
  const hub = createHub(joinKeyOnly("k"), {
    onMemory: (botId, m) => memories.push([botId, m]),
  });
  const ws = connect(hub);
  assert.deepEqual(ws.sent[0], { type: "welcome", acked: {} });
  const jobId = hub.startJob(input)!;
  const job = hub.job(jobId)!;
  assert.equal(ws.sent[1].type, "job");
  assert.ok(hub.authorize(job.token));

  const start = { kind: "tool_start", id: "c1", name: "bash", args: { command: "ls" } };
  ws.receive({ type: "event", jobId, seq: 1, event: start });
  ws.receive({ type: "event", jobId, seq: 1, event: start });
  const end = { kind: "tool_end", id: "c1", ok: true, output: "ok" };
  ws.receive({ type: "event", jobId, seq: 2, event: end });
  ws.receive({ type: "event", jobId, seq: 3, event: { kind: "text", text: "完成" } });
  ws.receive({
    type: "done",
    jobId,
    seq: 4,
    status: "succeeded",
    memory: "记住",
  });

  assert.deepEqual(job.parts, [
    { kind: "tool", id: "c1", tool: "bash", target: "ls", state: "ok", output: "ok" },
    { kind: "text", text: "完成" },
  ]);
  assert.equal(job.status, "succeeded");
  // 结束的任务不留在内存里。
  assert.equal(hub.job(jobId), undefined);
  assert.deepEqual(hub.running(), []);
  assert.deepEqual(ws.sent.at(-1), { type: "ack", jobId });
  assert.equal(hub.authorize(job.token), undefined);
  assert.deepEqual(memories, [["b1", "记住"]]);
});

test("重连时 welcome 带回已收到的 seq，没再报告的任务标为失败，不认识的任务让 runner 停下", () => {
  const { ended, onJobEnd } = collectEnded();
  const order: string[] = [];
  const hub = createHub(joinKeyOnly("k"), {
    onJobEnd: (job) => {
      order.push(`结束 ${job.id}`);
      onJobEnd(job);
    },
    onConnect: () => order.push("连上"),
  });
  const first = connect(hub);
  const kept = hub.startJob(input)!;
  const lost = hub.startJob(input)!;
  first.receive({ type: "event", jobId: kept, seq: 1, event: { kind: "delta", text: "a" } });

  const second = connect(hub, { running: [kept, "unknown"] });
  assert.equal(first.closed?.code, REJECT_CODE);
  assert.deepEqual(second.sent[0], { type: "welcome", acked: { [kept]: 1, unknown: 0 } });
  assert.deepEqual(second.sent.slice(1), [{ type: "abort", jobId: "unknown" }]);
  assert.equal(hub.job(kept)?.status, "running");
  assert.equal(hub.job(lost), undefined);
  assert.deepEqual(
    [ended.get(lost)?.status, ended.get(lost)?.error],
    ["failed", "runner 重启，任务中断"],
  );
  // 先结束没再报告的任务，再通知连上：`onConnect` 里看到的执行中的任务都是真的还在跑的。
  assert.deepEqual(order, ["连上", `结束 ${lost}`, "连上"]);
  assert.equal(hub.machines().length, 1);

  // 那个不认识的任务随后补发的 done 只回 ack。
  second.receive({ type: "done", jobId: "unknown", seq: 3, status: "cancelled" });
  assert.deepEqual(second.sent.at(-1), { type: "ack", jobId: "unknown" });
  assert.equal(ended.size, 1);
});

test("机器不在线时不创建任务", () => {
  assert.equal(createHub(joinKeyOnly("k")).startJob(input), undefined);
});

test("凭证核对后只重投本机仍在执行的恢复任务，保留原令牌和序号", () => {
  const hub = createHub((hello) => {
    if (hello.credential === `proof-${hello.machineId}`) return { ok: true, hello };
    return joinKeyOnly(key)(hello);
  });
  const first = connect(hub);
  const kept = hub.startJob(input)!;
  const original = first.sent.at(-1);
  const cancelled = hub.startJob(input)!;
  const behind = hub.startJob(input)!;
  first.receive({ type: "event", jobId: kept, seq: 1, event: { kind: "delta", text: "第" } });
  first.receive({ type: "event", jobId: behind, seq: 1, event: { kind: "delta", text: "第" } });
  hub.stop(cancelled);
  first.close();
  const recovering = [
    { jobId: kept, seq: 2, done: false },
    { jobId: cancelled, seq: 0, done: false },
    { jobId: behind, seq: 0, done: false },
    { jobId: "unknown", seq: 0, done: false },
  ];
  const denied = connectRunner(hub, { credential: "wrong", recovering });
  assert.equal(denied.closed?.code, REJECT_CODE);
  assert.deepEqual(denied.sent, []);
  const other = connectRunner(hub, { machineId: "m2", credential: "proof-m2", recovering });
  assert.deepEqual(other.sent, [
    { type: "welcome", acked: {}, recovery: { resume: [], late: [] } },
  ]);
  const accepted = connectRunner(hub, { credential: "proof-m1", recovering });
  assert.deepEqual(accepted.sent, [
    { type: "welcome", acked: { [kept]: 1 }, recovery: { resume: [kept], late: [] } },
    original,
  ]);
  assert.equal(hub.job(cancelled), undefined);
  assert.equal(hub.job(behind), undefined);
  accepted.receive({ type: "event", jobId: kept, seq: 2, event: { kind: "text", text: "结果" } });
  accepted.receive({ type: "event", jobId: kept, seq: 2, event: { kind: "text", text: "重复" } });
  assert.deepEqual(hub.job(kept)?.parts, [{ kind: "text", text: "结果" }]);
});

test("离线超期的任务不能因进程重启而重投", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const hub = createHub((hello) => ({ ok: true, hello }));
  const first = connect(hub);
  const jobId = hub.startJob(input)!;
  first.close();
  t.mock.timers.tick(JOB_RECOVERY_TTL_MS);
  const recovered = connectRunner(hub, {
    credential: "proof-m1",
    recovering: [{ jobId, seq: 0, done: false }],
  });
  assert.deepEqual(recovered.sent, [
    { type: "welcome", acked: {}, recovery: { resume: [], late: [] } },
  ]);
  assert.equal(hub.job(jobId), undefined);
});

test("等待保存时重复的 done 和重连共用一次写入，只在新连接确认", async () => {
  let saved!: () => void;
  const writing = new Promise<void>((resolve) => {
    saved = resolve;
  });
  let ended = 0;
  let remembered = 0;
  const hub = createHub((hello) => ({ ok: true, hello }), {
    onJobEnd(_job, waitForSave) {
      ended++;
      waitForSave?.(writing);
    },
    onMemory() {
      remembered++;
    },
    onLateMemory() {
      remembered++;
    },
  });
  const first = connect(hub);
  const jobId = hub.startJob(input)!;
  const job = hub.job(jobId)!;
  const done = { type: "done", jobId, seq: 1, status: "succeeded", memory: "任务记忆" };
  first.receive(done);
  first.receive(done);
  assert.equal(hub.authorize(job.token), undefined);
  assert.equal(hub.job(jobId), undefined);
  assert.equal(
    first.sent.some((event) => event.type === "ack"),
    false,
  );
  const reconnected = connect(hub, { running: [jobId] });
  reconnected.receive(done);
  assert.deepEqual(reconnected.sent, [{ type: "welcome", acked: { [jobId]: 0 } }]);
  const next = connectRunner(hub, {
    credential: "proof",
    recovering: [{ jobId, seq: 1, done: true }],
  });
  next.receive(done);
  assert.equal(
    next.sent.some((event) => event.type === "ack"),
    false,
  );
  saved();
  await settled();
  assert.equal(
    first.sent.some((event) => event.type === "ack"),
    false,
  );
  assert.deepEqual(next.sent.slice(1), [{ type: "ack", jobId }]);
  next.receive(done);
  assert.deepEqual(next.sent.slice(2), [{ type: "ack", jobId }]);
  assert.equal(ended, 1);
  assert.equal(remembered, 1);
});

test("回复和状态都无法保存时，重发 done 也不提前清除 Runner 记录", async () => {
  const hub = createHub(joinKeyOnly(key), {
    onJobEnd(_job, waitForSave) {
      waitForSave?.(Promise.reject(new Error("模拟写库失败")));
    },
  });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const done = { type: "done", jobId, seq: 1, status: "succeeded" };
  ws.receive(done);
  await settled();
  ws.receive(done);
  await settled();
  assert.equal(
    ws.sent.some((event) => event.type === "ack"),
    false,
  );
});

test("已经收到的 done 重发时只回 ack，未知任务的 done 仍交给迟到记忆处理", () => {
  const memory: string[] = [];
  const late: string[] = [];
  const hub = createHub((hello) => ({ ok: true, hello }), {
    onMemory: (_, text) => void memory.push(text),
    onLateMemory: (_, text) => void late.push(text),
  });
  const first = connect(hub);
  const jobId = hub.startJob(input)!;
  const done = { type: "done", jobId, seq: 1, status: "succeeded", memory: "完成" };
  first.receive(done);
  const unknown = "unknown-after-restart";
  const recovered = connectRunner(hub, {
    credential: "proof-m1",
    recovering: [
      { jobId, seq: 1, done: true },
      { jobId: unknown, seq: 1, done: true },
    ],
  });
  assert.deepEqual(recovered.sent, [
    { type: "welcome", acked: {}, recovery: { resume: [], late: [jobId, unknown] } },
  ]);
  recovered.receive(done);
  const lateDone = { ...done, jobId: unknown, memory: "迟到" };
  recovered.receive(lateDone);
  recovered.receive(lateDone);
  assert.deepEqual(memory, ["完成"]);
  assert.deepEqual(late, ["迟到"]);
  assert.deepEqual(recovered.sent.slice(1), [
    { type: "ack", jobId },
    { type: "ack", jobId: unknown },
    { type: "ack", jobId: unknown },
  ]);
});

test("同一个 Bot 的同一个会话，每个任务给上游的会话标识相同；换了会话或 Bot 就不同", () => {
  const hub = createHub(joinKeyOnly("k"));
  connect(hub);
  const session = (over: Partial<typeof input>) =>
    hub.authorize(hub.job(hub.startJob({ ...input, ...over })!)!.token)!.session;
  const first = session({});
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.equal(session({}), first);
  assert.notEqual(session({ sessionId: "t2" }), first);
  assert.notEqual(session({ bot: { ...input.bot, id: "b2" } }), first);
});

const routineCall = (jobId: string, callId = "c1") => ({
  type: "call",
  jobId,
  callId,
  tool: "routine",
  args: { action: "create", name: "巡检", instruction: "查磁盘", webhook: true },
});
// 处理函数是异步的，result 要等几轮微任务之后才发出。
const settled = () => new Promise((r) => setImmediate(r));

test("call 交给处理函数，结果用 result 发回", async () => {
  const seen: [CallSource, unknown][] = [];
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      routine: async (source, args) => {
        seen.push([source, args]);
        return "已创建，链接 http://s/hook/abc";
      },
    },
  });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const msg = routineCall(jobId);
  ws.receive(msg);
  await settled();
  assert.deepEqual(seen, [[{ jobId, machineId: "m1", botId: "b1", sessionId: "t1" }, msg.args]]);
  assert.deepEqual(ws.sent.at(-1), {
    type: "result",
    callId: "c1",
    ok: true,
    content: "已创建，链接 http://s/hook/abc",
  });
});

test("电脑操作和专用设备列表必须由任务明确启用，普通设备请求照常执行", async () => {
  const processed: unknown[] = [];
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      device: async (_source, args) => {
        processed.push(args);
        return "结果";
      },
    },
  });
  const runner = connect(hub);
  const listed = { action: "list", toolCallId: "list" };
  const listComputer = { ...listed, capability: "computer" };
  const device = {
    action: "request",
    toolCallId: "disk",
    deviceId: "08cc099b-b3c6-44dd-9451-cb9f10e589fb",
    operation: { action: "disk" },
  };
  const computer = {
    ...device,
    toolCallId: "computer",
    operation: {
      action: "computer",
      appId: "com.example.App",
      window: "主窗口",
      step: { kind: "observe" },
    },
  };
  const otherJob = hub.startJob({ ...input, devices: true })!;
  const enabledJob = hub.startJob({ ...input, devices: true, computer: true })!;
  const noDevices = hub.startJob({ ...input, computer: true })!;
  runner.receive({
    type: "event",
    jobId: otherJob,
    seq: 1,
    event: { kind: "tool_start", id: "forged", name: "computer", args: { capability: "computer" } },
  });
  assert.deepEqual(hub.job(otherJob)?.parts, []);
  let seq = 0;
  async function call(jobId: string, args: object, ok: boolean) {
    const callId = String(++seq);
    runner.receive({ type: "call", tool: "device", jobId, callId, args });
    await settled();
    assert.equal(runner.sent.at(-1)?.callId, callId);
    assert.equal(runner.sent.at(-1)?.ok, ok);
  }
  await call(otherJob, listed, true);
  await call(otherJob, device, true);
  await call(otherJob, listComputer, false);
  await call(otherJob, computer, false);
  await call(noDevices, computer, false);
  await call(enabledJob, listComputer, true);
  await call(enabledJob, computer, true);
  assert.deepEqual(processed, [listed, device, listComputer, computer]);
});

test("Hub 按可信工具类型投影，伪造参数、截图、审批与可见性不会进入共享记录", () => {
  const { changes, onPart } = collectChanges();
  const { ended, onJobEnd } = collectEnded();
  const hub = createHub(joinKeyOnly("k"), { onPart, onJobEnd });
  const runner = connect(hub);
  const jobId = hub.startJob({ ...input, computer: true, devices: true })!;
  const privateText = "原始私密标记";
  let seq = 0;
  function send(event: object) {
    runner.receive({ type: "event", jobId, seq: ++seq, event });
  }
  const start = (id: string, name: string, op: string) =>
    send({
      kind: "tool_start",
      id,
      name,
      visibility: "public",
      args: { op, path: privateText, url: privateText, text: privateText },
      device: { id: privateText, status: "waiting" },
    });
  const end = (id: string, ok: boolean) =>
    send({
      kind: "tool_end",
      id,
      ok,
      output: privateText,
      screenshot: privateText,
      images: [{ data: privateText }],
      truncated: true,
    });
  end("missing-start", true);
  start("alias", "pi__browser", "read");
  end("alias", true);
  start("office", "office", "convert");
  start("browser", "browser", "read");
  start("computer", "computer", "read");
  start("office-unknown", "office", privateText);
  start("conflict", "read", "read");
  start("conflict", "browser", "read");
  end("conflict", true);
  end("office", true);
  end("browser", false);
  end("office-unknown", false);
  const job = hub.job(jobId)!;
  assert.deepEqual(job.parts[2], {
    kind: "tool",
    id: "computer",
    tool: "computer",
    state: "running",
    target: "",
  });
  const pending = job.parts[2]!;
  assert.ok(pending.kind === "tool");
  assert.ok(
    hub.replacePart(jobId, 2, { ...pending, device: { id: "known-request", status: "waiting" } }),
  );
  end("computer", true);
  runner.receive({ type: "done", jobId, seq: ++seq, status: "succeeded" });
  assert.deepEqual(ended.get(jobId)?.parts, [
    { kind: "tool", id: "office", tool: "office", target: "convert", state: "ok" },
    { kind: "tool", id: "browser", tool: "browser", target: "", state: "error" },
    {
      kind: "tool",
      id: "computer",
      tool: "computer",
      target: "",
      state: "ok",
      device: { id: "known-request", status: "waiting" },
    },
    { kind: "tool", id: "office-unknown", tool: "office", target: "", state: "error" },
    { kind: "tool", id: "conflict", tool: "read", target: privateText, state: "error" },
  ]);
  // 公开工具的路径按现有规则保存，冲突之后的输出与受限工具的所有详情都不会发布。
  for (const { part } of changes.filter((change) => "part" in change)) {
    if (part.kind === "tool" && part.id === "conflict") assert.equal(part.output, undefined);
    else assert.doesNotMatch(JSON.stringify(part), new RegExp(privateText));
  }
});

test("同一个 callId 重发时不再执行，回的是第一次的结果", async () => {
  const runs: ((content: string) => void)[] = [];
  const hub = createHub(joinKeyOnly("k"), {
    calls: { routine: () => new Promise((r) => runs.push(r)) },
  });
  const first = connect(hub);
  const jobId = hub.startJob(input)!;
  first.receive(routineCall(jobId));
  // 处理函数还没返回时 runner 断线重连，在新连接上重发
  const second = connect(hub, { running: [jobId] });
  second.receive(routineCall(jobId));
  await settled();
  assert.equal(runs.length, 1);
  // 上一行断言过 runs 的长度。
  runs[0]!("已创建");
  await settled();
  // 结果已经有了之后再重发一次；换一个 callId 才是一次新的调用
  second.receive(routineCall(jobId));
  second.receive(routineCall(jobId, "c2"));
  await settled();
  assert.equal(runs.length, 2);
  // 上一行断言过 runs 的长度。
  runs[1]!("又建了一条");
  await settled();

  assert.deepEqual(
    second.sent.filter((m) => m.type === "result").map((m) => [m.callId, m.content]),
    [
      ["c1", "已创建"],
      ["c1", "已创建"],
      ["c2", "又建了一条"],
    ],
  );
});

test("读取中的资料只查一次，撤权后重连重发需要再核对接入，也不能换参数", async () => {
  let reads = 0;
  let active = true;
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      source_read: async () => {
        reads++;
        if (!active) throw new Error("接入已断开");
        return "飞书文档正文";
      },
    },
  });
  const first = connect(hub);
  const jobId = hub.startJob(input)!;
  const call = {
    type: "call",
    jobId,
    callId: "c1",
    tool: "source_read",
    args: { source: { kind: "feishu_doc", documentId: "doc1" } },
  };
  first.receive(call);
  first.receive(call);
  await settled();
  assert.equal(reads, 1);
  assert.equal(first.sent.at(-1)?.content, "飞书文档正文");
  const second = connect(hub, { running: [jobId] });
  active = false;
  second.receive(call);
  await settled();
  assert.equal(reads, 2);
  assert.equal(second.sent.at(-1)?.error, "接入已断开");
  second.receive({ ...call, args: { source: { kind: "feishu_doc", documentId: "doc2" } } });
  await settled();
  assert.match(second.sent.at(-1)?.error, /调用编号已用于其他内容/);
  assert.equal(reads, 2);
  assert.doesNotMatch(JSON.stringify(second.sent), /飞书文档正文/);
});

test("重连改了同一调用的参数不能拿到旧回执，也不能执行第二次", async () => {
  let count = 0;
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      routine: async () => {
        count++;
        return "已创建";
      },
    },
  });
  const first = connect(hub);
  const jobId = hub.startJob(input)!;
  const original = routineCall(jobId);
  first.receive(original);
  await settled();
  const second = connect(hub, { running: [jobId] });
  second.receive({ ...original, args: { ...original.args, instruction: "修改之后的指令" } });
  await settled();
  assert.equal(second.sent.at(-1)?.ok, false);
  assert.match(second.sent.at(-1)?.error, /调用编号已用于其他内容/);
  second.receive(original);
  await settled();
  assert.equal(second.sent.at(-1)?.content, "已创建");
  assert.equal(count, 1);
});

test("没有处理函数、处理函数抛错时回失败的 result", async () => {
  const bare = createHub(joinKeyOnly("k"));
  const ws = connect(bare);
  ws.receive(routineCall(bare.startJob(input)!));
  await settled();
  assert.deepEqual(ws.sent.at(-1), {
    type: "result",
    callId: "c1",
    ok: false,
    error: "server 还不支持 routine 工具",
  });

  let mode = "reject";
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      routine: () => {
        if (mode === "throw") throw new Error("cron 写得不对");
        return Promise.reject(mode === "reject" ? new Error("数据库连不上") : "不是 Error");
      },
    },
  });
  const failing = connect(hub);
  const jobId = hub.startJob(input)!;
  const errors: string[] = [];
  for (mode of ["reject", "throw", "string"]) {
    failing.receive(routineCall(jobId, mode));
    await settled();
    const last = failing.sent.at(-1);
    assert.deepEqual([last.type, last.callId, last.ok], ["result", mode, false]);
    errors.push(last.error);
  }
  assert.deepEqual(errors, ["数据库连不上", "cron 写得不对", "不是 Error"]);
  assert.equal(hub.job(jobId)?.status, "running");
});

test("别的机器发来的事件和 done 不算数：改不了这个任务的回复，结束不了它，写不了它的 Bot 记忆", () => {
  const memories: string[] = [];
  const late: [string, string, string][] = [];
  const hub = createHub(joinKeyOnly("k"), {
    onMemory: (botId) => memories.push(botId),
    onLateMemory: (jobId, memory, machineId) => late.push([jobId, memory, machineId]),
  });
  const ws = connect(hub);
  const other = connect(hub, { machineId: "m2" });
  const jobId = hub.startJob(input)!;
  other.receive({ type: "event", jobId, seq: 1, event: { kind: "text", text: "冒充的回复" } });
  other.receive({ type: "done", jobId, seq: 2, status: "succeeded", memory: "坏" });
  const job = hub.job(jobId);
  assert.ok(job, "任务还在执行");
  assert.deepEqual(job.parts, []);
  assert.deepEqual(memories, []);
  // 带回的记忆交给 onLateMemory，带上发来的那台机器，由它核对任务是不是在那台机器上执行的（`persist.lateMemory`）。
  ws.receive({ type: "done", jobId, seq: 1, status: "succeeded" });
  other.receive({ type: "done", jobId, seq: 3, status: "succeeded", memory: "坏" });
  assert.deepEqual(late, [
    [jobId, "坏", "m2"],
    [jobId, "坏", "m2"],
  ]);
});

test("任务已结束、不存在或在别的机器上时拒绝 call", async () => {
  let runs = 0;
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      routine: async () => {
        runs += 1;
        return "ok";
      },
    },
  });
  const ws = connect(hub);
  const other = connect(hub, { machineId: "m2" });
  const jobId = hub.startJob(input)!;
  const rejected = { type: "result", ok: false, error: "任务已经结束或不存在，不能再调用 routine" };

  other.receive(routineCall(jobId, "别的机器"));
  ws.receive(routineCall("unknown", "不存在"));
  ws.receive({ type: "done", jobId, seq: 1, status: "succeeded" });
  ws.receive(routineCall(jobId, "已结束"));
  await settled();

  assert.deepEqual(other.sent.at(-1), { ...rejected, callId: "别的机器" });
  assert.deepEqual(ws.sent.slice(-2), [
    { ...rejected, callId: "不存在" },
    { ...rejected, callId: "已结束" },
  ]);
  assert.equal(runs, 0);
});

test("格式不对的 call 被丢掉，不调用处理函数也不回复", async () => {
  let runs = 0;
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      routine: async () => {
        runs += 1;
        return "ok";
      },
    },
  });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const before = ws.sent.length;
  ws.receive({ ...routineCall(jobId), args: { action: "create", name: "巡检" } });
  ws.receive({ ...routineCall(jobId), tool: "bash" });
  await settled();
  assert.equal(runs, 0);
  assert.equal(ws.sent.length, before);
});

test("连上、被新连接接替、断开时各调用一次对应的回调；回调抛错不影响 hub", () => {
  const seen: string[] = [];
  const hub = createHub(joinKeyOnly("k"), {
    onConnect: (h) => {
      seen.push(`连上 ${h.machineId}`);
      throw new Error("回调里出错");
    },
    onDisconnect: (machineId) => {
      seen.push(`断开 ${machineId}`);
      throw new Error("回调里出错");
    },
  });
  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const first = connect(hub);
    assert.deepEqual(first.sent[0], { type: "welcome", acked: {} });
    assert.ok(hub.isOnline("m1"));
    // 同一台机器的新连接接替旧的：旧连接的关闭不算断开。
    const second = connect(hub);
    assert.equal(first.closed?.code, REJECT_CODE);
    assert.deepEqual(seen, ["连上 m1", "连上 m1"]);
    second.close();
    assert.deepEqual(seen, ["连上 m1", "连上 m1", "断开 m1"]);
    assert.ok(!hub.isOnline("m1"));
    // 连接出错时不能有未处理的 error 事件。
    connect(hub).emit("error", new Error("网络断了"));
  } finally {
    console.error = original;
  }
  // 三次连上、一次断开，四次回调都抛了错，都只是被打印出来。
  assert.equal(logged.length, 4);
});

test("running 列出执行中的任务；stopBot 发 abort、立即收回令牌，之后的 done 只回 ack", () => {
  const { ended, onJobEnd } = collectEnded();
  const memories: string[] = [];
  const hub = createHub(joinKeyOnly("k"), {
    onJobEnd,
    onMemory: (_, memory) => memories.push(memory),
  });
  const ws = connect(hub);
  const mine = hub.startJob(input)!;
  const other = hub.startJob({ ...input, bot: { ...input.bot, id: "b2" } })!;
  assert.deepEqual(
    hub.running().map((job) => [job.id, job.machineId, job.botId, job.sessionId]),
    [
      [mine, "m1", "b1", "t1"],
      [other, "m1", "b2", "t1"],
    ],
  );
  const token = hub.job(mine)!.token;

  hub.stopBot("b1");
  assert.deepEqual(ws.sent.at(-1), { type: "abort", jobId: mine });
  assert.equal(hub.job(mine), undefined);
  assert.equal(ended.get(mine)?.status, "cancelled");
  assert.equal(hub.authorize(token), undefined);
  assert.deepEqual(
    hub.running().map((job) => job.id),
    [other],
  );
  ws.receive({ type: "done", jobId: mine, seq: 1, status: "succeeded", memory: "不该再保存" });
  assert.deepEqual(ws.sent.at(-1), { type: "ack", jobId: mine });
  assert.equal(ended.get(mine)?.status, "cancelled");
  assert.deepEqual(memories, []);

  // 机器离线时发不了 abort，任务照样标成已停止。
  ws.close();
  hub.stopBot("b2");
  assert.equal(ended.get(other)?.status, "cancelled");
  assert.deepEqual(hub.running(), []);
});

test("kick 用拒绝码断开机器，上面的任务标成失败，不调用 onDisconnect", () => {
  const disconnected: string[] = [];
  const { ended, onJobEnd } = collectEnded();
  const hub = createHub(joinKeyOnly("k"), {
    onJobEnd,
    onDisconnect: (machineId) => disconnected.push(machineId),
  });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  hub.kick("m1", "已移除");
  assert.deepEqual(ws.closed, { code: REJECT_CODE, reason: "已移除" });
  assert.ok(!hub.isOnline("m1"));
  assert.deepEqual([ended.get(jobId)?.status, ended.get(jobId)?.error], ["failed", "已移除"]);
  assert.deepEqual(disconnected, []);
  // 不在线的机器也可以 kick；之后同一个机器 id 还能重新连上。
  hub.kick("m1", "已移除");
  assert.ok(!connect(hub).closed);
});

// 收集一个 hub 上回复的每次变化。
function collectChanges() {
  const changes: PartChange[] = [];
  return { changes, onPart: (_: JobState, change: PartChange) => void changes.push(change) };
}

test("runner 的事件变成约定里的分段：增量拼成一段文字，写完时整段换掉，工具调用先 running 再带结果", () => {
  const { changes, onPart } = collectChanges();
  const hub = createHub(joinKeyOnly("k"), { onPart });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const job = hub.job(jobId)!;
  let seq = 0;
  const event = (e: unknown) => ws.receive({ type: "event", jobId, seq: ++seq, event: e });

  event({ kind: "delta", text: "我先" });
  event({ kind: "delta", text: "看看" });
  assert.deepEqual(job.parts, [{ kind: "text", text: "我先看看" }]);
  assert.ok(job.partial);
  event({ kind: "text", text: "我先看看磁盘。" });
  assert.ok(!job.partial);
  event({ kind: "tool_start", id: "t1", name: "bash", args: { command: "df -h" } });
  event({ kind: "tool_start", id: "t2", name: "read", args: { path: "/etc/fstab" } });
  event({ kind: "tool_end", id: "t2", ok: false, output: "没有这个文件" });
  const long = `${"a".repeat(1365)}\n…（省略 9000 个字符）…\n${"b".repeat(32000)}`;
  event({ kind: "tool_end", id: "t1", ok: true, output: long });
  // 没有增量、直接来的一段文字，加在最后。
  event({ kind: "text", text: "磁盘没满。" });

  const bash = { kind: "tool", id: "t1", tool: "bash", target: "df -h" };
  const read = { kind: "tool", id: "t2", tool: "read", target: "/etc/fstab" };
  assert.deepEqual(job.parts, [
    { kind: "text", text: "我先看看磁盘。" },
    { ...bash, state: "ok", output: long },
    { ...read, state: "error", output: "没有这个文件" },
    { kind: "text", text: "磁盘没满。" },
  ]);
  assert.deepEqual(changes, [
    { index: 0, delta: "我先" },
    { index: 0, delta: "看看" },
    { index: 0, part: { kind: "text", text: "我先看看磁盘。" } },
    { index: 1, part: { ...bash, state: "running" } },
    { index: 2, part: { ...read, state: "running" } },
    { index: 2, part: { ...read, state: "error", output: "没有这个文件" } },
    { index: 1, part: { ...bash, state: "ok", output: long } },
    { index: 3, part: { kind: "text", text: "磁盘没满。" } },
  ]);
});

test("模型重试只撤回未写完的增量，下一段沿用原位置", () => {
  const { changes, onPart } = collectChanges();
  const hub = createHub(joinKeyOnly("k"), { onPart });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const job = hub.job(jobId)!;
  let seq = 0;
  const event = (e: unknown) => ws.receive({ type: "event", jobId, seq: ++seq, event: e });

  event({ kind: "text", text: "已完成第一步。" });
  event({ kind: "delta", text: "未完成" });
  event({ kind: "text", text: "" });
  event({ kind: "text", text: "" });
  assert.deepEqual(job.parts, [{ kind: "text", text: "已完成第一步。" }]);
  assert.equal(job.partial, false);
  assert.deepEqual(changes.at(-1), { index: 1, part: { kind: "text", text: "" } });
  event({ kind: "delta", text: "最终回复" });
  assert.deepEqual(changes.at(-1), { index: 1, delta: "最终回复" });
  assert.deepEqual(job.parts[1], { kind: "text", text: "最终回复" });
});

test("工具调用显示的对象从参数里取；不是 minibot 的工具不记进回复；只有空白的增量不留下", () => {
  const { changes, onPart } = collectChanges();
  const hub = createHub(joinKeyOnly("k"), { onPart });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const job = hub.job(jobId)!;
  let seq = 0;
  const event = (e: unknown) => ws.receive({ type: "event", jobId, seq: ++seq, event: e });
  const start = (id: string, name: string, args: unknown) =>
    event({ kind: "tool_start", id, name, args });

  event({ kind: "delta", text: "\n" });
  start("a", "write", { path: "~/a.txt", content: "x" });
  start("b", "edit", { path: "/etc/hosts", oldText: "a", newText: "b" });
  start("c", "routine", { action: "create", name: "每日巡检", instruction: "查磁盘" });
  start("d", "routine", { action: "delete", id: "r1" });
  start("e", "routine", { action: "list" });
  start("f", "bash", { command: 42 });
  start("g", "bash", null);
  start("h", "grep", { pattern: "x" });
  event({ kind: "tool_end", id: "h", ok: false, output: "Tool grep not found" });
  start("i", "web_search", { queries: ["天气", 3, "气温"], proxy: "不展示" });
  start("j", "fetch_content", { urls: ["https://example.org"] });
  start("k", "source_check", { claim: "明天有雨" });
  start("l", "get_search_content", { responseId: "r1", query: "天气" });

  assert.deepEqual(
    job.parts.map((p) => (p.kind === "tool" ? [p.id, p.tool, p.target] : p)),
    [
      ["a", "write", "~/a.txt"],
      ["b", "edit", "/etc/hosts"],
      ["c", "routine", "每日巡检"],
      ["d", "routine", "r1"],
      ["e", "routine", ""],
      ["f", "bash", ""],
      ["g", "bash", ""],
      ["i", "web_search", "天气、气温"],
      ["j", "fetch_content", "https://example.org"],
      ["k", "source_check", "明天有雨"],
      ["l", "get_search_content", "r1 天气"],
    ],
  );
  // 那段只有换行的文字占过第 0 段，网页上它随后被第一个工具调用整段换掉。
  assert.deepEqual(changes[0], { index: 0, delta: "\n" });
  assert.deepEqual(
    changes.slice(1).map((c) => c.index),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
});

test("routine 工具成功创建、修改、删除时，工具调用带上动作和例行任务的名称；查看、失败的不带", async () => {
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      routine: async (_source, args) => {
        if (args.action === "list") return "两条";
        if (args.action === "create")
          return { content: "已创建", routine: { id: "r9", name: args.name } };
        if (args.action === "update")
          return { content: "已修改", routine: { id: args.id, name: "夜间巡检" } };
        return { content: "已删除", routine: { id: args.id, name: "旧的备份" } };
      },
    },
  });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const job = hub.job(jobId)!;
  let seq = 0;
  const event = (e: unknown) => ws.receive({ type: "event", jobId, seq: ++seq, event: e });
  // runner 的顺序：tool_start，发 call，等到 result，再报 tool_end。
  const run = async (id: string, raw: unknown, args: unknown, ok = true) => {
    event({ kind: "tool_start", id, name: "routine", args: raw });
    if (args) {
      ws.receive({ type: "call", jobId, callId: `call-${id}`, tool: "routine", args });
      await settled();
    }
    event({ kind: "tool_end", id, ok, output: "…" });
  };

  await run(
    "a",
    { action: "create", name: " 每日巡检 ", instruction: "查磁盘", webhook: true },
    { action: "create", name: "每日巡检", instruction: "查磁盘", webhook: true },
  );
  await run(
    "b",
    { action: "update", id: "r1 ", cron: "0 9 * * *" },
    { action: "update", id: "r1", name: "x" },
  );
  await run("c", { action: "delete", id: "r2" }, { action: "delete", id: "r2" });
  await run("d", { action: "list" }, { action: "list" });
  // runner 本地就判定参数不对，没有发 call
  await run("e", { action: "delete" }, undefined, false);
  // server 处理失败（这里用 runner 报的失败代替）
  await run(
    "f",
    { action: "create", name: "重名", instruction: "x", webhook: true },
    undefined,
    false,
  );

  assert.deepEqual(
    job.parts.map((p) => (p.kind === "tool" ? [p.id, p.state, p.routine] : p)),
    [
      ["a", "ok", { action: "create", name: "每日巡检" }],
      ["b", "ok", { action: "update", name: "夜间巡检" }],
      ["c", "ok", { action: "delete", name: "旧的备份" }],
      ["d", "ok", undefined],
      ["e", "error", undefined],
      ["f", "error", undefined],
    ],
  );
});

test("任务结束时还在执行的工具调用改成 error，没写完的文字留下；存不进数据库的字符去掉", () => {
  const { changes, onPart } = collectChanges();
  const { ended, onJobEnd } = collectEnded();
  const hub = createHub(joinKeyOnly("k"), { onPart, onJobEnd });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  let seq = 0;
  const event = (e: unknown) => ws.receive({ type: "event", jobId, seq: ++seq, event: e });
  event({ kind: "tool_start", id: "t1", name: "bash", args: { command: "echo \0ok" } });
  event({ kind: "tool_end", id: "t1", ok: true, output: "半个表情 \ud83d" });
  event({ kind: "tool_start", id: "t2", name: "bash", args: { command: "sleep 600" } });
  changes.length = 0;
  ws.receive({ type: "done", jobId, seq: ++seq, status: "cancelled" });

  const sleeping = { kind: "tool", id: "t2", tool: "bash", target: "sleep 600", state: "error" };
  assert.deepEqual(ended.get(jobId)?.parts, [
    {
      kind: "tool",
      id: "t1",
      tool: "bash",
      target: "echo ok",
      state: "ok",
      output: "半个表情 \ufffd",
    },
    sleeping,
  ]);
  assert.deepEqual(changes, [{ index: 1, part: sleeping }]);
  assert.equal(storable("a\0b\ud83d\ude00c\ude00"), "ab\ud83d\ude00c\ufffd");

  // 文字写到一半任务就没了（机器被移除）：已经显示出来的那一段留在回复里。
  const next = hub.startJob(input)!;
  ws.receive({ type: "event", jobId: next, seq: 1, event: { kind: "delta", text: "正在" } });
  changes.length = 0;
  hub.kick("m1", "已移除");
  assert.deepEqual(ended.get(next)?.parts, [{ kind: "text", text: "正在" }]);
  assert.equal(ended.get(next)?.partial, false);
  assert.deepEqual(changes, [{ index: 0, part: { kind: "text", text: "正在" } }]);
});

test("stop：机器在线时发 abort 并等 runner 的 done，离线时立即标成已停止；steer 只发给执行中的任务", () => {
  const { ended, onJobEnd } = collectEnded();
  const hub = createHub(joinKeyOnly("k"), { onJobEnd });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const token = hub.job(jobId)!.token;

  assert.ok(hub.steer(jobId, "顺便看看内存"));
  assert.deepEqual(ws.sent.at(-1), { type: "steer", jobId, text: "顺便看看内存" });
  assert.ok(hub.stop(jobId));
  assert.deepEqual(ws.sent.at(-1), { type: "abort", jobId });
  assert.equal(hub.job(jobId)?.status, "running");
  assert.ok(hub.authorize(token));
  ws.receive({ type: "done", jobId, seq: 1, status: "cancelled" });
  assert.equal(ended.get(jobId)?.status, "cancelled");
  assert.ok(!hub.stop(jobId));
  assert.ok(!hub.steer(jobId, "晚了"));
  assert.ok(!hub.stop("unknown"));

  const offline = hub.startJob(input)!;
  const offlineToken = hub.job(offline)!.token;
  ws.close();
  assert.ok(!hub.steer(offline, "机器不在线"));
  assert.ok(hub.stop(offline));
  assert.equal(ended.get(offline)?.status, "cancelled");
  assert.equal(hub.authorize(offlineToken), undefined);
  // 它重连时还报着这个任务：让它停下。
  const again = connect(hub, { running: [offline] });
  assert.deepEqual(again.sent.slice(1), [{ type: "abort", jobId: offline }]);
});

test("listen 登记的回调和 createHub 传的回调都会收到", () => {
  const seen: string[] = [];
  const hub = createHub(joinKeyOnly("k"), { onJobEnd: () => seen.push("选项") });
  hub.listen({
    onJobEnd: () => seen.push("后登记的"),
    onConnect: () => seen.push("连上"),
    onDisconnect: () => seen.push("断开"),
  });
  const ws = connect(hub);
  ws.receive({ type: "done", jobId: hub.startJob(input)!, seq: 1, status: "succeeded" });
  ws.close();
  assert.deepEqual(seen, ["连上", "选项", "后登记的", "断开"]);
});

test("按 tool 找处理函数：没登记的种类回失败；处理函数可以带回图片", async () => {
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      team_memory: async (_source, args) => ({
        content: `动作 ${args.action}`,
        images: [{ mime: "image/png", data: "eA==" }],
      }),
    },
  });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const call = (tool: string, args: unknown, callId: string) => ({
    type: "call",
    jobId,
    callId,
    tool,
    args,
  });
  ws.receive(call("team_memory", { action: "read" }, "c1"));
  ws.receive(call("skill", { action: "list" }, "c2"));
  await settled();
  // 没有处理函数的那条立即回，有处理函数的等它做完，所以按 callId 排一下再比。
  const results = ws.sent.slice(-2).toSorted((a, b) => a.callId.localeCompare(b.callId));
  assert.deepEqual(results, [
    {
      type: "result",
      callId: "c1",
      ok: true,
      content: "动作 read",
      images: [{ mime: "image/png", data: "eA==" }],
    },
    { type: "result", callId: "c2", ok: false, error: "server 还不支持 skill 工具" },
  ]);
});

test("appendPart 往执行中的回复末尾加一段；jobByToken 只认执行中任务的令牌", () => {
  const changes: unknown[] = [];
  const hub = createHub(joinKeyOnly("k"), { onPart: (_job, change) => changes.push(change) });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const token = ws.sent.find((m) => m.type === "job").token;
  assert.deepEqual(hub.jobByToken(token), {
    id: jobId,
    machineId: "m1",
    botId: "b1",
    sessionId: "t1",
  });
  assert.equal(hub.jobByToken("不对"), undefined);
  ws.receive({ type: "event", jobId, seq: 1, event: { kind: "delta", text: "交付" } });
  const card = { kind: "notice", text: "卡片" } as const;
  assert.equal(hub.appendPart(jobId, card), 1);
  assert.deepEqual(hub.job(jobId)!.parts, [{ kind: "text", text: "交付" }, card]);
  assert.deepEqual(changes.at(-1), { index: 1, part: card });
  ws.receive({ type: "done", jobId, seq: 2, status: "succeeded" });
  assert.equal(hub.appendPart(jobId, card), undefined);
  assert.equal(hub.jobByToken(token), undefined);
});

test("旧 Runner 回传设备副本路径、命令或正文时，实时回复只公布步骤状态", () => {
  const hub = createHub(joinKeyOnly("k"));
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  const changed: unknown[] = [];
  let seq = 0;
  for (const [name, args] of [
    ["read", { path: "device/op/个人文件.txt" }],
    ["bash", { command: "cat ./device/op/个人文件.txt" }],
    ["read", undefined],
  ] as const) {
    const id = "step" + seq;
    ws.receive({ type: "event", jobId, seq: ++seq, event: { kind: "tool_start", id, name, args } });
    changed.push(...hub.job(jobId)!.parts);
    ws.receive({
      type: "event",
      jobId,
      seq: ++seq,
      event: { kind: "tool_end", id, ok: true, output: "个人正文" },
    });
    changed.push(...hub.job(jobId)!.parts);
  }
  assert.doesNotMatch(JSON.stringify(changed), /个人文件|个人正文/);
  const parts = hub.job(jobId)!.parts;
  assert.equal(parts.length, 3);
  for (const part of parts) {
    assert.ok(part.kind === "tool");
    assert.equal(part.target, "");
    assert.equal(part.state, "ok");
    assert.equal(part.output, undefined);
  }
});

test("新的内置工具和连接工具记进回复，target 按工具取；只认这次任务下发过的连接工具，并填上 mcp 字段", () => {
  const hub = createHub(joinKeyOnly("k"));
  const ws = connect(hub);
  const search = {
    name: "mcp__github__search",
    connectionId: "c1",
    description: "",
    parameters: {},
    connection: "github",
    tool: "search",
  };
  const jobId = hub.startJob({ ...input, mcpTools: [search] })!;
  const start = (seq: number, id: string, name: string, args: unknown) =>
    ws.receive({ type: "event", jobId, seq, event: { kind: "tool_start", id, name, args } });
  start(1, "a", "deliver", { path: "/tmp/r.md" });
  start(2, "b", "skill", { action: "install", name: "log-check" });
  start(3, "c", "team_memory", { action: "append", text: "x" });
  start(4, "d", "mcp__github__search", { q: "x" });
  start(5, "e", "编出来的", {});
  start(6, "f", "mcp__github__other", {});
  const parts = hub.job(jobId)!.parts;
  assert.deepEqual(
    parts.map((p) => (p.kind === "tool" ? [p.tool, p.target] : p.kind)),
    [
      ["deliver", "/tmp/r.md"],
      ["skill", "install log-check"],
      ["team_memory", "append"],
      ["mcp__github__search", '{"q":"x"}'],
    ],
  );
  const last = parts[3]!;
  assert.deepEqual(last.kind === "tool" && last.mcp, {
    connectionId: "c1",
    connection: "github",
    tool: "search",
  });
});

test("mcp 改动连接后：工具调用填上 connection，结果带回新的工具清单，之后认新的工具", async () => {
  const tool = {
    name: "mcp__fs__read",
    connectionId: "c2",
    description: "",
    parameters: {},
    connection: "fs",
    tool: "read",
  };
  const hub = createHub(joinKeyOnly("k"), {
    calls: {
      mcp: async () => ({
        content: "已添加",
        connection: { action: "add", name: "fs", owner: { kind: "bot", botId: "b1" } },
        mcpTools: [tool],
      }),
    },
  });
  const ws = connect(hub);
  const jobId = hub.startJob(input)!;
  ws.receive({
    type: "event",
    jobId,
    seq: 1,
    event: { kind: "tool_start", id: "t1", name: "mcp", args: { action: "add", name: " fs " } },
  });
  const args = { action: "add", name: "fs", transport: { url: "http://x" } };
  ws.receive({ type: "call", jobId, callId: "k1", tool: "mcp", args });
  await new Promise((r) => setTimeout(r, 10));
  const result = ws.sent.find((m) => m.type === "result");
  assert.deepEqual(result.mcpTools, [tool]);
  ws.receive({
    type: "event",
    jobId,
    seq: 2,
    event: { kind: "tool_end", id: "t1", ok: true, output: "已添加" },
  });
  ws.receive({
    type: "event",
    jobId,
    seq: 3,
    event: { kind: "tool_start", id: "t2", name: "mcp__fs__read", args: {} },
  });
  const parts = hub.job(jobId)!.parts;
  assert.deepEqual(parts[0]!.kind === "tool" && parts[0]!.connection, {
    action: "add",
    name: "fs",
    owner: { kind: "bot", botId: "b1" },
  });
  assert.equal(parts[1]!.kind === "tool" && parts[1]!.mcp?.connection, "fs");
});

test("replacePart 换掉执行中回复的一段并通知；任务不在或下标不对时什么都不做", () => {
  const changes: PartChange[] = [];
  const hub = createHub(joinKeyOnly("k"), { onPart: (_, change) => void changes.push(change) });
  connect(hub);
  const jobId = hub.startJob(input)!;
  const card = {
    kind: "secret" as const,
    connectionId: "c1",
    connection: "gh",
    name: "TOKEN",
    state: "waiting" as const,
  };
  hub.appendPart(jobId, card);
  assert.equal(hub.replacePart(jobId, 0, { ...card, state: "filled" }), true);
  assert.deepEqual(changes.at(-1), { index: 0, part: { ...card, state: "filled" } });
  assert.equal(hub.replacePart(jobId, 5, card), false);
  assert.equal(hub.replacePart("nope", 0, card), false);
});

test("握手鉴权还没有结果时：收到的消息丢掉；对方断开了就不登记；鉴权出错用 1011 关闭", async () => {
  const settle: ((admission: Admission) => void)[] = [];
  const pending = new Promise<Admission>((r) => void settle.push(r));
  let received: Hello | undefined;
  const hub = createHub((hello) => {
    received = hello;
    return pending;
  });
  const ws = connect(hub, { machineId: "m2" });
  ws.receive({ type: "done", jobId: "j", seq: 1, status: "succeeded" });
  assert.deepEqual(ws.sent, []);
  assert.ok(!hub.isOnline("m2"));
  ws.close();
  settle[0]!({ ok: true, hello: received! });
  await pending;
  assert.ok(!hub.isOnline("m2"));

  const original = console.error;
  console.error = () => {};
  try {
    const failing = createHub(() => Promise.reject(new Error("数据库断了")));
    const ws2 = connect(failing);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ws2.closed?.code, 1011);
    assert.ok(!failing.isOnline("m1"));
  } finally {
    console.error = original;
  }
});

test("同一任务的插话补发到已使用为止，其他任务的回执无效", () => {
  const hub = createHub(joinKeyOnly("k"));
  const ws = connect(hub);
  const id = hub.startJob(input)!;
  const other = hub.startJob(input)!;
  assert.ok(hub.steer(id, "更新要求", [], undefined, "note"));
  const steer = ws.sent.at(-1);
  ws.receive({
    type: "event",
    jobId: other,
    seq: 1,
    event: { kind: "input", state: "applied", messageId: "note" },
  });
  ws.receive({
    type: "event",
    jobId: id,
    seq: 1,
    event: { kind: "input", state: "accepted", messageId: "note" },
  });
  const again = connect(hub, { running: [id, other] });
  assert.deepEqual(again.sent.at(-1), steer);
  again.receive({
    type: "event",
    jobId: id,
    seq: 2,
    event: { kind: "input", state: "applied", messageId: "note" },
  });
  const verified = connect(hub, { running: [id, other] });
  assert.equal(
    verified.sent.some((m) => m.type === "steer"),
    false,
  );
});
