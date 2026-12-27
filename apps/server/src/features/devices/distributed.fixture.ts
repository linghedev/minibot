/**
 * 分布式设备的契约测试。成员走 HTTP 接口，工作环境和个人电脑分别使用模拟连接。
 * 每个文件有独立的临时库。用例结束时解绑本次设备，避免别的用例看到残留的离线设备。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  PROTOCOL_VERSION,
  deviceServerSchema,
  jobSchema,
  resultSchema,
  type DeviceAction,
  type DeviceCapability,
  type DeviceOutcome,
  type DevicePolicy,
  type DeviceServerMessage,
  type Job,
  type JobEvent,
  type TaskDeviceTarget,
} from "@minibot/protocol";
import type {
  Bot,
  Device,
  DevicePairing,
  DeviceRequest,
  Invite,
  Message,
  MessagePage,
  SignedIn,
} from "@minibot/protocol/api";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

const origin = "http://127.0.0.1";
type Client = ReturnType<typeof testClient>;
type Prepare = Extract<DeviceServerMessage, { type: "device.prepare" }>;
type Execute = Extract<DeviceServerMessage, { type: "device.execute" }>;

async function until<T>(get: () => T | Promise<T>, reason: string): Promise<NonNullable<T>> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = await get();
    if (value != null) return value;
    assert.ok(Date.now() < deadline, "等待超时：" + reason);
    await delay(5);
  }
}

async function setup(app: TestDeps) {
  const client = () =>
    testClient({ request: (path, init) => app.http.request(origin + path, init) });
  const owner = client();
  const peer = client();
  const password = "test-distributed";
  const created = await owner.post<SignedIn>("/api/setup", {
    name: "林",
    email: "lin@example.com",
    password,
  });
  assert.equal(created.status, 200);
  const member = created.body.member;
  const invite = await owner.post<Invite>("/api/invites");
  const joined = await peer.post<SignedIn>("/api/invites/" + invite.body.token + "/accept", {
    name: "周",
    email: "zhou@example.com",
    password,
  });
  assert.equal(joined.status, 200);
  const observer = new FakeSocket();
  const session = await app.authenticate(joined.setCookie[0]!.split(";")[0]!);
  assert.ok(session);
  app.events.attach(observer.asWebSocket(), session);
  const workspace = await joinRunner(app.hub);
  await app.persist.settled();
  const extraWorkspaces = new Set<FakeSocket>();
  async function joinWorkspace(machineId: string) {
    const runner = await joinRunner(app.hub, { machineId, name: "另一个工作环境", host: false });
    extraWorkspaces.add(runner);
    await app.persist.settled();
    return runner;
  }
  const createBot = async (name: string, model?: string) => {
    const response = await owner.post<Bot>("/api/bots", { name, model });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const bot = await createBot("订单助理", "faux/m");
  const other = await createBot("库存助理", "faux/m");
  const path = (chatId = bot.chatId) => "/api/chats/" + chatId + "/messages";
  const history = async (chatId = bot.chatId) =>
    (await peer.get<MessagePage>(path(chatId))).body.messages;
  const cleanup = new Map<string, FakeSocket>();

  async function pair(options: Partial<DevicePolicy> = {}) {
    const id = randomUUID();
    const policy: DevicePolicy = {
      root: "/private/专用目录-" + id,
      capabilities: ["disk", "read"],
      version: "d".repeat(64),
      ...options,
    };
    const pairing = await owner.post<DevicePairing>("/api/devices/pair");
    assert.equal(pairing.status, 200);
    const code = pairing.body.code;
    const link = new FakeSocket();
    cleanup.set(id, link);
    app.deviceIdentity.attach(link.asWebSocket());
    const sent = () => link.sent.map((frame) => deviceServerSchema.parse(frame));
    link.receive({ type: "device.pair", protocol: PROTOCOL_VERSION, code });
    const preview = await until(
      () => sent().find((item) => item.type === "device.owner"),
      "设备预览",
    );
    assert.equal(preview.ownerId, member.id);
    // 多台设备使用同名，只有编号能确定操作目标。
    const name = "用于核账的同名电脑";
    link.receive({
      type: "device.hello",
      protocol: PROTOCOL_VERSION,
      code,
      deviceId: id,
      os: "darwin",
      name,
      policy,
    });
    const welcome = await until(
      () => sent().find((item) => item.type === "device.welcome"),
      "配对",
    );
    assert.equal(welcome.deviceId, id);
    assert.equal(welcome.ownerId, member.id);
    let version = 1;
    const api = "/api/devices/" + id;
    const prepares = () => sent().filter((item) => item.type === "device.prepare");
    const executes = () => sent().filter((item) => item.type === "device.execute");
    function checkDestination(frame: Prepare | Execute) {
      assert.equal(frame.deviceId, id);
      assert.equal(
        frame.browserAccess?.ownerId,
        frame.operation.action === "browser" ? member.id : undefined,
      );
    }
    return {
      id,
      name,
      api,
      link,
      policy,
      prepares,
      executes,
      target(...capabilities: DeviceCapability[]): TaskDeviceTarget {
        return {
          deviceId: id,
          capabilities: capabilities.length ? capabilities : policy.capabilities,
        };
      },
      get version() {
        return version;
      },
      async change(shared: boolean, paused = false, enabled = policy.capabilities) {
        const result = await owner.patch<Device>(api, { shared, paused, enabled, version });
        assert.equal(result.status, 200, JSON.stringify(result.body));
        version = result.body.owner!.version;
        return result.body;
      },
      async ready(target = policy.root, index = 0): Promise<Prepare> {
        const prepare = await until(() => prepares()[index], "预检操作");
        checkDestination(prepare);
        link.receive({
          type: "device.prepared",
          operationId: prepare.operationId,
          target,
          fingerprint: "f".repeat(64),
          ok: true,
        });
        return prepare;
      },
      async execute(index = 0): Promise<Execute> {
        const execute = await until(() => executes()[index], "执行操作");
        checkDestination(execute);
        return execute;
      },
      respond(operationId: string, outcome: DeviceOutcome) {
        link.receive({ type: "device.result", operationId, outcome });
      },
    };
  }
  async function pending(prepare: Prepare) {
    return until(
      async () =>
        (await owner.get<DeviceRequest[]>("/api/device-requests")).body.find(
          (request) => request.id === prepare.operationId,
        ),
      "成员审批",
    );
  }
  function decide(request: DeviceRequest, user = owner, decision: "allow" | "deny" = "allow") {
    return user.post("/api/device-requests/" + request.id + "/decision", {
      version: request.version,
      decision,
    });
  }

  const jobs = (runner = workspace) =>
    runner.sent
      .filter((message) => message.type === "job")
      .map((message) => jobSchema.parse(message));
  function task(job: Job, runner = workspace) {
    const jobId = job.jobId;
    let seq = 0;
    const report = (event: JobEvent) => runner.receive({ type: "event", jobId, seq: ++seq, event });
    function tool(
      args:
        | { action: "request"; deviceId: string; operation: DeviceAction }
        | { action: "list"; capability?: "computer" },
      toolCallId: string = randomUUID(),
    ) {
      const callId = randomUUID();
      const computer =
        args.action === "list"
          ? args.capability === "computer"
          : args.operation.action === "computer";
      report({ kind: "tool_start", name: computer ? "computer" : "device", id: toolCallId, args });
      runner.receive({
        type: "call",
        jobId,
        callId,
        tool: "device",
        args: { ...args, toolCallId },
      });
      return async () => {
        const reply = resultSchema.parse(
          await until(
            () => runner.sent.find((item) => item.type === "result" && item.callId === callId),
            "设备工具结果",
          ),
        );
        report({
          kind: "tool_end",
          id: toolCallId,
          ok: reply.ok,
          output: reply.ok ? reply.content : reply.error,
        });
        return reply;
      };
    }
    return {
      job,
      list: (capability?: "computer", toolCallId?: string) =>
        tool({ action: "list", ...(capability && { capability }) }, toolCallId)(),
      request: (deviceId: string, operation: DeviceAction, toolCallId?: string) =>
        tool({ action: "request", deviceId, operation }, toolCallId),
      async finish(status: "succeeded" | "failed" = "succeeded") {
        runner.receive({
          type: "done",
          jobId,
          seq: ++seq,
          status,
          ...(status === "failed" && { error: "模型无响应" }),
        });
        await app.runs.settled();
      },
    };
  }
  async function start(
    deviceTargets?: TaskDeviceTarget[],
    user: Client = owner,
    chatId = bot.chatId,
  ) {
    const count = jobs().length;
    const sent = await user.post<Message>(path(chatId), { text: "核对订单", deviceTargets });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const next = jobs()
      .slice(count)
      .filter((job) => job.sessionId === chatId);
    assert.equal(next.length, 1);
    return task(next[0]!);
  }
  return {
    owner,
    peer,
    member,
    peerId: joined.body.member.id,
    observer,
    workspace,
    joinWorkspace,
    bot,
    other,
    createBot,
    path,
    history,
    pair,
    pending,
    decide,
    jobs,
    task,
    start,
    async reset() {
      app.hub.stopJobs(app.hub.running().map((job) => job.id));
      for (const [id, socket] of cleanup) {
        if (!socket.closed) socket.close();
        await owner.delete("/api/devices/" + id);
      }
      cleanup.clear();
      for (const runner of extraWorkspaces) runner.close();
      extraWorkspaces.clear();
      await app.devices.shutdown();
      await app.runs.settled();
      observer.sent.length = 0;
    },
    async close() {
      observer.close();
      workspace.close();
      app.routines.stop();
      await app.persist.settled();
    },
  };
}

/** 在 describe 内注册一次。每个用例拿到同一团队，设备和权限在用例结束时撤销。 */
export function distributedTeam() {
  let team: Awaited<ReturnType<typeof setup>>;
  after(async () => team?.close());
  const database = useTestDatabase();
  before(async () => {
    team = await setup(await testDeps(database.db));
  });
  afterEach(async () => team?.reset());
  return () => team;
}
