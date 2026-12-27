/** 用真实派发、网页身份与模拟传输检查设备审批、限定授权和重连。只通过公开入口批准。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  COMPUTER_FRAME_MS,
  COMPUTER_IMAGE_MAX,
  PROTOCOL_VERSION,
  docArgsSchema,
  type ComputerAction,
  type DeviceAction,
  type DeviceOutcome,
  type DeviceServerMessage,
} from "@minibot/protocol";
import type {
  Bot,
  Chat,
  Device,
  DeviceGrant,
  DeviceGrantBody,
  DeviceRecord,
  DeviceRequest,
  Invite,
  Member,
  MessagePage,
  Routine,
  SignedIn,
} from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { quotation } from "@minibot/doc/examples";
import {
  deviceGrants,
  deviceOperations,
  messages as chatMessages,
  routines,
} from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

type Web = ReturnType<typeof testClient>;
type Prepare = Extract<DeviceServerMessage, { type: "device.prepare" }>;
type Execute = Extract<DeviceServerMessage, { type: "device.execute" }>;
const policy = {
  version: "d".repeat(64),
  root: "/private/约定目录",
  capabilities: ["read", "delete", "create", "update", "command", "disk"],
};
const disk = { action: "disk" } as const;
const capacity = { kind: "disk", total: 70000, available: 24680 } as const;
const read = { action: "read", path: "日报/报告.csv" } as const;
const write = { action: "create", path: "核对.txt", text: "仅所有者核对的正文" } as const;
const editor = "com.apple.TextEdit";
const computerPolicy = {
  ...policy,
  capabilities: [...policy.capabilities, "computer"],
  computerApps: [editor],
};
const computerAction = (step: ComputerAction["step"]): ComputerAction => ({
  action: "computer",
  appId: editor,
  window: "仅所有者知道的窗口",
  step,
});
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2Nk+M/wHwAEAQH/IKkCkgAAAABJRU5ErkJggg==",
  "base64",
);
const site = "http://127.0.0.1";
const pending = "/api/device-requests";

async function wait<T>(fn: () => T | undefined, description: string) {
  const until = Date.now() + 5000;
  for (;;) {
    const item = fn();
    if (item !== undefined) return item;
    if (Date.now() > until) assert.fail("没有等到" + description);
    await delay(5);
  }
}

describe("设备操作授权与去重", { skip: skipWithoutDatabase }, () => {
  after(async () => {
    workspace?.close();
    await app?.persist.settled();
    app?.routines.stop();
  });
  const database = useTestDatabase();
  let app: TestDeps;
  let workspace: FakeSocket;
  let owner: Web, peer: Web;
  let lin: Member, zhou: Member;
  let bot: Bot, second: Bot;
  const connections = new Set<FakeSocket>();
  const seq = new Map<string, number>();
  const next = (jobId: string) => {
    const n = (seq.get(jobId) ?? 0) + 1;
    seq.set(jobId, n);
    return n;
  };
  function browser() {
    return testClient({ request: (path, init) => app.http.request(site + path, init) });
  }
  async function join(name: string) {
    const client = browser();
    const invite = await owner.post<Invite>("/api/invites");
    const result = await client.post<SignedIn>("/api/invites/" + invite.body.token + "/accept", {
      name,
      email: randomUUID() + "@example.com",
      password: "password1234",
    });
    assert.equal(result.status, 200);
    return { client, member: result.body.member };
  }
  const scheduled = new Map<() => void, number>();
  let clock = Date.parse("2026-12-27T08:55:00Z");
  before(async () => {
    app = await testDeps(database.db, {
      clock: {
        now: () => clock,
        setTimer(fn, ms) {
          scheduled.set(fn, clock + ms);
          return () => {
            scheduled.delete(fn);
          };
        },
      },
    });
    owner = browser();
    lin = (
      await owner.post<SignedIn>("/api/setup", {
        name: "林",
        email: "lin@example.com",
        password: "password1234",
      })
    ).body.member;
    ({ client: peer, member: zhou } = await join("周"));
    workspace = await joinRunner(app.hub);
    await app.persist.settled();
    await owner.patch("/api/settings", { defaultModel: "faux/m" });
    bot = (await owner.post<Bot>("/api/bots", { name: "执行者", prompt: "" })).body;
    second = (await owner.post<Bot>("/api/bots", { name: "协作者", prompt: "" })).body;
  });
  afterEach(async () => {
    app.hub.stopJobs(app.hub.running().map((job) => job.id));
    for (const socket of connections) socket.close();
    connections.clear();
    await app.devices.shutdown();
    await app.runs.settled();
  });

  async function pair(shared = true, localPolicy: typeof policy = policy) {
    const id = randomUUID();
    const hello = {
      type: "device.hello",
      protocol: PROTOCOL_VERSION,
      deviceId: id,
      name: "资料设备",
      os: "darwin",
      policy: localPolicy,
    };
    const attach = () => {
      const link = new FakeSocket();
      app.deviceIdentity.attach(link.asWebSocket());
      connections.add(link);
      return link;
    };
    let link = attach();
    const { code } = await app.deviceIdentity.pair(lin.id, site);
    link.receive({ type: "device.pair", protocol: PROTOCOL_VERSION, code });
    await wait(() => link.sent.find((item) => item.type === "device.owner"), "设备所有者");
    link.receive({ ...hello, code });
    const welcome = await wait(
      () => link.sent.find((item) => item.type === "device.welcome"),
      "设备身份",
    );
    const url = "/api/devices/" + id;
    const grants = url + "/grants";
    let version = 1;
    async function change(paused: boolean) {
      const response = await owner.patch<Device>(url, {
        version,
        shared,
        paused,
        enabled: localPolicy.capabilities,
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      version = response.body.owner!.version;
    }
    if (shared) await change(false);
    const reconnect = async () => {
      link.close();
      link = attach();
      link.receive({ ...hello, credential: welcome.credential });
      await wait(() => link.sent.find((item) => item.type === "device.welcome"), "设备重连");
    };
    const prepares = () => link.sent.filter((m) => m.type === "device.prepare") as Prepare[];
    const executes = () => link.sent.filter((m) => m.type === "device.execute") as Execute[];
    function ready(pre: Prepare, target?: string) {
      const operation = pre.operation;
      const destination =
        operation.action === "computer"
          ? operation.window
          : operation.action === "browser"
            ? operation.url
            : localPolicy.root +
              (operation.action === "disk" ||
              operation.action === "command" ||
              operation.action === "git"
                ? ""
                : "/" + operation.path);
      link.receive({
        type: "device.prepared",
        operationId: pre.operationId,
        target: target ?? destination,
        fingerprint: "c".repeat(64),
        ok: true,
      });
    }
    return {
      id,
      url,
      grants,
      change,
      reconnect,
      prepares,
      executes,
      ready,
      get link() {
        return link;
      },
      records: async () => (await owner.get<DeviceRecord[]>(url + "/records")).body,
      async prepare(n = 0) {
        return wait(() => prepares()[n], "设备预检");
      },
      async execute(n = 0) {
        return wait(() => executes()[n], "获准执行");
      },
      respond(operationId: string, outcome: DeviceOutcome) {
        link.receive({ type: "device.result", operationId, outcome });
      },
      async request(n = 0) {
        const pre = await this.prepare(n);
        ready(pre);
        await wait(
          () => app.devices.pending(lin.id).find((item) => item.id === pre.operationId),
          "所有者审批",
        );
        return (await owner.get<DeviceRequest>(pending + "/" + pre.operationId)).body;
      },
      scope(botId = bot.id, chatId = bot.chatId) {
        return {
          botId,
          chatId,
          machineId: "m1",
          version,
          model: "faux/m",
          expiresAt: Date.now() + 600000,
        };
      },
    };
  }
  function decide(req: DeviceRequest, decision: "allow" | "deny" = "allow", by: Web = owner) {
    return by.post(pending + "/" + req.id + "/decision", { version: req.version, decision });
  }
  async function start(from = owner, chatId = bot.chatId, text = "检查一下") {
    const offset = workspace.sent.length;
    const sent = await from.post("/api/chats/" + chatId + "/messages", { text });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const job = workspace.sent.slice(offset).find((m) => m.type === "job");
    assert.ok(job?.jobId);
    return job.jobId as string;
  }
  function event(jobId: string, payload: object) {
    workspace.receive({ type: "event", jobId, seq: next(jobId), event: payload });
  }
  function invoke(
    jobId: string,
    deviceId: string,
    operation?: DeviceAction,
    toolCallId: string = randomUUID(),
    toolName: "device" | "computer" = operation?.action === "computer" ? "computer" : "device",
  ) {
    event(jobId, {
      kind: "tool_start",
      id: toolCallId,
      name: toolName,
      args: { path: "标记路径", secret: "私有内容" },
    });
    const args = operation
      ? { toolCallId, action: "request", deviceId, operation }
      : { toolCallId, action: "list", ...(toolName === "computer" && { capability: "computer" }) };
    function send(callId: string = randomUUID(), fields: object = args) {
      const offset = workspace.sent.length;
      workspace.receive({ type: "call", jobId, callId, tool: "device", args: fields });
      return {
        callId,
        result: () =>
          wait(
            () =>
              workspace.sent.slice(offset).find((m) => m.type === "result" && m.callId === callId),
            "设备结果",
          ),
      };
    }
    return {
      ...send(),
      send,
      args,
      end(ok = true) {
        event(jobId, { kind: "tool_end", id: toolCallId, ok, output: "原始错误标记" });
      },
    };
  }
  async function finish(jobId: string, status = "succeeded") {
    workspace.receive({ type: "done", jobId, seq: next(jobId), status });
    await app.runs.settled();
  }

  function taskToken(jobId: string): string {
    const job = workspace.sent.find((item) => item.type === "job" && item.jobId === jobId);
    assert.ok(typeof job?.token === "string");
    return job.token;
  }

  function uploadScreenshot(operationId: string, secret: string, body: Buffer) {
    return app.http.request(site + "/api/device-transfer/" + operationId, {
      method: "PUT",
      headers: {
        authorization: "Bearer " + secret,
        "content-type": "application/octet-stream",
        "content-length": String(body.length),
      },
      body: new Uint8Array(body),
    });
  }

  test("电脑工具只派给有在线设备的所有者，群聊和其他成员不会取得应用范围", async () => {
    const ordinary = await start();
    assert.equal(
      workspace.sent.find((m) => m.type === "job" && m.jobId === ordinary)?.computer,
      undefined,
    );
    await finish(ordinary);
    const mac = await pair(true, computerPolicy);
    assert.deepEqual(
      (await owner.get<Device[]>("/api/devices")).body.find(({ id }) => id === mac.id)?.owner
        ?.computerApps,
      [editor],
    );
    assert.equal(
      (await peer.get<Device[]>("/api/devices")).body.find(({ id }) => id === mac.id)?.owner,
      undefined,
    );

    const group = (
      await owner.post<Chat>("/api/chats", {
        name: "电脑工具群聊",
        memberBotIds: [bot.id],
        leadBotId: bot.id,
      })
    ).body;
    for (const [member, chat] of [
      [peer, bot.chatId],
      [owner, group.id],
    ] as const) {
      const job = await start(member, chat);
      assert.equal(
        workspace.sent.find((m) => m.type === "job" && m.jobId === job)?.computer,
        undefined,
      );
      assert.equal(
        (await invoke(job, mac.id, computerAction({ kind: "observe" })).result()).ok,
        false,
      );
      assert.equal(mac.prepares().length, 0);
      await finish(job);
    }

    const direct = await start();
    assert.equal(
      workspace.sent.find((m) => m.type === "job" && m.jobId === direct)?.computer,
      true,
    );
    const listed = await invoke(direct, mac.id, undefined, randomUUID(), "computer").result();
    assert.deepEqual(JSON.parse(listed.content), [
      { id: mac.id, name: "资料设备", apps: [editor] },
    ]);
    const shared = await invoke(direct, mac.id).result();
    assert.doesNotMatch(shared.content, /computer|TextEdit/);
    const wrongTool = invoke(
      direct,
      mac.id,
      computerAction({ kind: "observe" }),
      randomUUID(),
      "device",
    );
    assert.equal((await wrongTool.result()).ok, false);
    const wrongApp = invoke(direct, mac.id, {
      ...computerAction({ kind: "observe" }),
      appId: "com.apple.Finder",
    });
    assert.equal((await wrongApp.result()).ok, false);
    assert.equal(mac.prepares().length, 0);
    await finish(direct);
  });

  test("电脑截图由原任务领取后仅投递一次，随后才能消费帧", async (t) => {
    const mac = await pair(true, computerPolicy);
    const otherJob = await start(owner, second.chatId);
    const job = await start();
    const observe = invoke(job, mac.id, computerAction({ kind: "observe" }));
    const windowRequest = await mac.request();
    const duplicate = observe.send(observe.callId);
    const prepared = await mac.prepare();
    assert.equal((await peer.get(pending + "/" + windowRequest.id)).status, 404);
    assert.equal((await decide(windowRequest, "allow", peer)).status, 404);
    assert.equal(mac.executes().length, 0);
    assert.deepEqual(prepared.computerAccess, {
      ownerId: lin.id,
      memberId: lin.id,
      memberName: lin.name,
      model: "faux/m",
      botName: bot.name,
      chatName: bot.name,
    });
    assert.equal((await decide(windowRequest)).status, 200);
    const observed = await mac.execute();
    assert.equal(observed.uploadToken, undefined);
    const windowId = randomUUID();
    mac.respond(observed.operationId, { kind: "computer-window", windowId });
    assert.deepEqual(JSON.parse((await observe.result()).content), { windowId });
    assert.equal((await duplicate.result()).ok, true);
    observe.end();
    assert.equal((await observe.send().result()).ok, false);

    const screenshot = invoke(
      job,
      mac.id,
      computerAction({ kind: "screenshot", windowId, destination: "model" }),
    );
    const shotRequest = await mac.request(1);
    assert.equal(shotRequest.target, computerAction({ kind: "observe" }).window);
    assert.equal(mac.executes().length, 1);
    assert.equal((await decide(shotRequest)).status, 200);
    const shot = await mac.execute(1);
    assert.ok(shot.uploadToken);
    assert.equal(shot.computerContext, observed.computerContext);
    assert.equal((await uploadScreenshot(shot.operationId, "z".repeat(43), png)).status, 404);
    assert.equal((await uploadScreenshot(shot.operationId, shot.uploadToken, png)).status, 204);
    assert.notEqual((await uploadScreenshot(shot.operationId, shot.uploadToken, png)).status, 204);
    const frameId = randomUUID();
    mac.respond(shot.operationId, {
      kind: "computer-image",
      frameId,
      size: png.length,
      mime: "image/png",
      width: 1,
      height: 1,
      inputs: ["7"],
    });
    const reply = await screenshot.result();
    assert.deepEqual(JSON.parse(reply.content), { frameId, width: 1, height: 1, inputs: ["7"] });
    assert.equal(reply.images, undefined);
    assert.equal(reply.deviceFile?.name, "screenshot.png");
    const digest = reply.deviceFile.digest;
    const tool = screenshot.args.toolCallId;
    const claim = app.devices.claimComputerImage;
    assert.equal(claim(job, tool, digest, "image/png"), false);
    const path = site + "/api/runner/device-files/" + shot.operationId;
    const get = (bearer: string) =>
      app.http.request(path, { headers: { authorization: "Bearer " + bearer } });
    const click = computerAction({ kind: "click", frameId, x: 0, y: 0 });
    assert.equal((await invoke(job, mac.id, click).result()).ok, false);
    assert.equal((await get(taskToken(otherJob))).status, 404);
    const image = await get(taskToken(job));
    assert.equal(image.status, 200);
    assert.match(image.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
    assert.equal((await get(taskToken(job))).status, 410);
    screenshot.end();
    assert.equal((await invoke(job, mac.id, click).result()).ok, false);
    assert.equal(claim(otherJob, tool, digest, "image/png"), false);
    assert.equal(claim(job, "other-tool", digest, "image/png"), false);
    assert.equal(claim(job, tool, "0".repeat(64), "image/png"), false);
    assert.equal(claim(job, tool, digest, "image/jpeg"), false);
    const now = Date.now();
    const dateMock = t.mock.method(Date, "now", () => now + COMPUTER_FRAME_MS + 1000);
    assert.equal(claim(job, tool, digest, "image/png"), false);
    dateMock.mock.restore();
    const modelResult = {
      role: "toolResult",
      toolName: "computer",
      toolCallId: tool,
      content: [{ type: "image", mimeType: "image/png", data: png.toString("base64") }],
      isError: false,
      timestamp: Date.now(),
    };
    const forward = (bearer: string) =>
      app.http.request(site + "/api/stream", {
        method: "POST",
        headers: { authorization: "Bearer " + bearer, "content-type": "application/json" },
        body: JSON.stringify({
          model: { provider: "faux", id: "m" },
          context: { messages: [modelResult] },
        }),
      });
    const stream = t.mock.method(app.models, "streamSimple");
    assert.equal((await forward(taskToken(otherJob))).status, 403);
    const modelReply = await forward(taskToken(job));
    assert.equal(modelReply.status, 200);
    await modelReply.text();
    assert.equal((await forward(taskToken(job))).status, 403);
    assert.equal(stream.mock.callCount(), 1);
    assert.deepEqual(stream.mock.calls[0]?.arguments[1].messages, [modelResult]);
    assert.equal(claim(job, tool, digest, "image/png"), false);

    const action = invoke(job, mac.id, click);
    const clickRequest = await mac.request(2);
    assert.equal((await decide(clickRequest)).status, 200);
    assert.ok((await decide(clickRequest)).status >= 400);
    const dispatch = await mac.execute(2);
    mac.respond(dispatch.operationId, { kind: "ok" });
    assert.equal((await action.result()).ok, true);
    action.end();
    assert.equal((await invoke(job, mac.id, click).result()).ok, false);
    assert.equal(mac.executes().length, 3);

    const fresh = invoke(
      job,
      mac.id,
      computerAction({ kind: "screenshot", windowId, destination: "model" }),
    );
    assert.equal((await decide(await mac.request(3))).status, 200);
    const dispatched = await mac.execute(3);
    assert.ok(dispatched.uploadToken);
    assert.equal(
      (await uploadScreenshot(dispatched.operationId, dispatched.uploadToken, png)).status,
      204,
    );
    mac.respond(dispatched.operationId, {
      kind: "computer-image",
      frameId: randomUUID(),
      size: png.length,
      mime: "image/png",
      width: 1,
      height: 1,
      inputs: [],
    });
    const freshResult = await fresh.result();
    assert.equal(freshResult.ok, true);
    const taken = await app.http.request(
      site + "/api/runner/device-files/" + dispatched.operationId,
      {
        headers: { authorization: "Bearer " + taskToken(job) },
      },
    );
    assert.equal(taken.status, 200);
    fresh.end();
    const interjection = await owner.post("/api/chats/" + bot.chatId + "/messages", {
      text: "先别发截图",
    });
    assert.equal(interjection.status, 200);
    assert.equal(
      claim(job, fresh.args.toolCallId, freshResult.deviceFile.digest, "image/png"),
      false,
    );
    await finish(job);
    await finish(otherJob);
    const history = await peer.get<MessagePage>("/api/chats/" + bot.chatId + "/messages");
    const seen = JSON.stringify(history.body);
    assert.doesNotMatch(seen, /仅所有者知道的窗口|TextEdit|screenshot\.png|原始错误标记/);
    assert.ok(!seen.includes(frameId));
    assert.ok(!seen.includes(windowId));
  });

  test("电脑截图超限即作废，断线或模型重试都不会恢复审批", async () => {
    for (const cause of ["超限", "断线", "模型重试", "拒绝"] as const) {
      const mac = await pair(true, computerPolicy);
      const job = await start();
      const observe = invoke(job, mac.id, computerAction({ kind: "observe" }));
      assert.equal((await decide(await mac.request())).status, 200);
      const windowId = randomUUID();
      mac.respond((await mac.execute()).operationId, { kind: "computer-window", windowId });
      assert.equal((await observe.result()).ok, true);
      observe.end();

      const shot = computerAction({ kind: "screenshot", windowId, destination: "model" });
      const step = invoke(job, mac.id, shot);
      const request = await mac.request(1);
      if (cause === "超限" || cause === "断线") {
        assert.equal((await decide(request)).status, 200);
        const run = await mac.execute(1);
        assert.ok(run.uploadToken);
        if (cause === "超限") {
          assert.equal(
            (
              await uploadScreenshot(
                run.operationId,
                run.uploadToken,
                Buffer.alloc(COMPUTER_IMAGE_MAX + 1),
              )
            ).status,
            400,
          );
          mac.respond(run.operationId, { kind: "error", code: "limit" });
        } else {
          await mac.reconnect();
          assert.ok(
            mac.link.sent.every(
              (message) => message.type !== "device.query" && message.type !== "device.execute",
            ),
          );
        }
      } else if (cause === "拒绝") {
        assert.equal((await decide(request, "deny")).status, 200);
      } else {
        event(job, { kind: "text", text: "", retryAt: Date.now() + 1000 });
      }
      assert.equal((await step.result()).ok, false);
      step.end(false);
      assert.ok((await decide(request)).status >= 400, cause);
      assert.equal((await invoke(job, mac.id, shot).result()).ok, false, cause);
      await finish(job);
      await app.devices.shutdown();
      mac.link.close();
    }
  });

  test("同一个成员改口和其他成员插话都在转交前撤掉电脑审批", async () => {
    for (const speaker of [owner, peer]) {
      const mac = await pair(true, computerPolicy);
      const job = await start();
      const action = computerAction({ kind: "observe" });
      const step = invoke(job, mac.id, action);
      const request = await mac.request();
      const reply = await speaker.post("/api/chats/" + bot.chatId + "/messages", {
        text: "先暂停这一步",
      });
      assert.equal(reply.status, 200);
      assert.ok(workspace.sent.some((item) => item.jobId === job && item.type === "steer"));
      assert.ok((await decide(request)).status >= 400);
      assert.equal((await step.result()).ok, false);
      assert.equal((await invoke(job, mac.id, action).result()).ok, false);
      assert.equal(mac.executes().length, 0);
      await finish(job);
      mac.link.close();
    }
  });

  test("跨站请求即使带着登录会话也不能配对或审批，审批记录不缓存", async () => {
    const login = await browser().post("/api/login", {
      email: "lin@example.com",
      password: "password1234",
    });
    const cookie = login.setCookie[0]!.split(";")[0]!;
    const mac = await pair();
    const job = await start(peer);
    const step = invoke(job, mac.id, write);
    const request = await mac.request();
    const url = site + pending + "/" + request.id;
    const valid = await app.http.request(url, { headers: { cookie, origin: site } });
    assert.equal(valid.status, 200);
    assert.match(valid.headers.get("cache-control") ?? "", /no-store/);
    for (const other of [
      { origin: "https://unrelated.example" },
      { "sec-fetch-site": "cross-site" },
    ] as const) {
      const headers = { cookie, "content-type": "application/json", ...other };
      for (const path of [site + "/api/devices/pair", url + "/decision"]) {
        const denied = await app.http.request(path, {
          method: "POST",
          headers,
          body: JSON.stringify({ decision: "allow", version: request.version }),
        });
        assert.equal(denied.status, 400);
      }
    }
    assert.equal(mac.executes().length, 0);
    assert.equal((await decide(request, "deny")).status, 200);
    assert.equal((await step.result()).ok, false);
    await finish(job);
  });

  test("持续授权的到期时间限制设备执行与传输，父任务停止后未领取的文件不可读", async () => {
    const mac = await pair();
    const expiresAt = Date.now() + 15_000;
    const body = {
      ...mac.scope(),
      kind: "member",
      memberId: zhou.id,
      directory: "日报",
      expiresAt,
    };
    const grant = await owner.post(mac.grants, body);
    assert.equal(grant.status, 200, JSON.stringify(grant.body));
    const job = await start(peer);
    const step = invoke(job, mac.id, read);
    const pre = await mac.prepare();
    assert.equal(pre.expiresAt, expiresAt);
    mac.ready(pre);
    const execute = await mac.execute();
    assert.ok(execute.deadline <= expiresAt);
    assert.ok(execute.uploadToken);
    const bytes = Buffer.from("批准的内容");
    await app.devices.transfers.upload(
      execute.operationId,
      execute.uploadToken,
      bytes.length,
      new Response(bytes).body,
    );
    mac.respond(execute.operationId, { kind: "file", size: bytes.length });
    assert.equal((await step.result()).ok, true);
    assert.deepEqual(await app.devices.file(job, execute.operationId), bytes);
    assert.ok(app.hub.stop(job));
    await assert.rejects(app.devices.file(job, execute.operationId));
    assert.throws(() => app.devices.transfers.get(execute.operationId, job));
    await finish(job, "cancelled");
  });

  test("共享只开放请求权，拒绝和同意竞争只生效一次。网页和任务记录始终不含私有参数", async () => {
    const mac = await pair();
    const job = await start(peer);
    const request = invoke(job, mac.id, write);
    const req = await mac.request();
    assert.equal(req.memberId, zhou.id);
    assert.equal(req.memberEmail, zhou.email);
    assert.equal(req.machineId, bot.machineId);
    assert.equal(req.machineName, "主机");
    assert.equal(req.model, "faux/m");
    assert.deepEqual(req.operation, write);
    assert.equal((await decide(req, "allow", peer)).status, 404);
    for (const path of [mac.grants, mac.url + "/records", pending + "/" + req.id])
      assert.equal((await peer.get(path)).status, 404);
    assert.equal((await peer.delete(mac.url)).status, 404);
    assert.equal(
      (await peer.patch(mac.url, { version: 2, shared: true, paused: true, enabled: [] })).status,
      404,
    );
    const denied = await Promise.all([decide(req, "deny"), decide(req, "deny")]);
    assert.equal(denied.filter((item) => item.status === 200).length, 1);
    assert.equal((await request.result()).ok, false);
    request.end(false);
    assert.equal(mac.executes().length, 0);
    const call = invoke(job, mac.id, disk);
    const another = await mac.request(1);
    const results = await Promise.all([decide(another), decide(another, "deny")]);
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    if (results[0]!.status === 200) {
      const sent = await mac.execute();
      assert.deepEqual(sent.operation, disk);
      mac.respond(sent.operationId, capacity);
      assert.deepEqual(JSON.parse((await call.result()).content), {
        availableBytes: 24680,
        totalBytes: 70000,
      });
    } else assert.equal((await call.result()).ok, false);
    assert.equal(mac.executes().length, Number(results[0]!.status === 200));
    call.end();
    await finish(job);
    const history = JSON.stringify(
      (await peer.get<MessagePage>("/api/chats/" + bot.chatId + "/messages")).body,
    );
    const records = await mac.records();
    assert.equal(records.length, 2);
    assert.equal(records[1]?.decidedBy, lin.id);
    for (const marker of ["原始错误标记", "标记路径", write.text, policy.root, req.version, mac.id])
      assert.ok(!history.includes(marker));
    for (const marker of ["原始错误标记", "标记路径", write.text, policy.root, req.version])
      assert.ok(!JSON.stringify(records).includes(marker));
  });

  test("原操作由稳定工具编号识别，断线换传输编号、伪造回执和变更参数都不会再派发", async () => {
    const mac = await pair();
    const other = await pair();
    const job = await start(peer);
    const step = invoke(job, mac.id, write);
    const req = await mac.request();
    assert.equal((await decide(req)).status, 200);
    const execute = await mac.execute();
    for (const key of [
      "jobId",
      "token",
      "userId",
      "memberId",
      "bot",
      "prompt",
      "model",
      "sessionId",
      "chatId",
    ])
      assert.ok(!(key in execute));
    assert.equal(execute.operationId, req.id);
    const replay = step.send();
    const duplicate = step.send(step.callId);
    const conflict = step.send(randomUUID(), {
      ...step.args,
      operation: { ...write, text: "新的正文" },
    });
    assert.equal((await conflict.result()).ok, false);
    other.respond(req.id, { kind: "ok" });
    await delay(25);
    assert.equal((await mac.records())[0]?.status, "executing");
    assert.equal(mac.executes().length, 1);
    await mac.reconnect();
    const query = await wait(
      () => mac.link.sent.find((m) => m.type === "device.query"),
      "原操作查询",
    );
    assert.equal(query.scope, execute.scope);
    assert.equal(query.operationId, req.id);
    mac.respond(req.id, { kind: "ok" });
    for (const result of [step, replay, duplicate, step.send()])
      assert.equal((await result.result()).ok, true);
    assert.equal(mac.executes().length, 0);
    assert.equal((await mac.records()).length, 1);
    assert.equal(
      (await step.send(randomUUID(), { ...step.args, deviceId: other.id }).result()).ok,
      false,
    );
    step.end();
    await finish(job);
  });

  test("成员只读按目录分段匹配，目录相似、成员或 Bot 变更都需新决定，撤销立即中止数据传输", async () => {
    const mac = await pair();
    const body = {
      ...mac.scope(),
      kind: "member",
      memberId: zhou.id,
      directory: "日报",
    } satisfies DeviceGrantBody;
    for (const change of [
      { model: "faux/m2" },
      { chatId: second.chatId },
      { memberId: "离职成员" },
      { version: 99 },
      { machineId: "别处" },
      { expiresAt: Date.now() - 100 },
      { expiresAt: Date.now() + 32 * 86400000 },
    ]) {
      assert.ok((await owner.post(mac.grants, { ...body, ...change })).status >= 400);
    }
    assert.equal((await peer.post(mac.grants, body)).status, 404);
    assert.equal((await owner.post(mac.grants, { ...body, directory: "日报/.." })).status, 400);
    const created = await owner.post<DeviceGrant>(mac.grants, body);
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.active, true);
    const rule = created.body;
    const url = mac.grants + "/" + rule.id;
    assert.equal((await peer.delete(url)).status, 404);
    const job = await start(peer);
    const step = invoke(job, mac.id, read);
    const pre = await mac.prepare();
    mac.ready(pre);
    const execute = await mac.execute();
    assert.equal(app.devices.pending(lin.id).length, 0);
    assert.ok(execute.uploadToken);
    assert.equal(execute.operationId, pre.operationId);
    const bytes = Buffer.from("文件中转标记");
    const upload = (token: string) =>
      app.http.request(site + "/api/device-transfer/" + execute.operationId, {
        method: "PUT",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/octet-stream",
          "content-length": String(bytes.length),
        },
        body: bytes,
      });
    assert.equal((await upload("z".repeat(43))).status, 404);
    assert.equal((await upload(execute.uploadToken)).status, 204);
    assert.notEqual((await upload(execute.uploadToken)).status, 204);
    mac.respond(execute.operationId, { kind: "file", size: bytes.length });
    const result = await step.result();
    assert.equal(result.deviceFile?.operationId, pre.operationId, JSON.stringify(result));
    assert.equal((await app.devices.file(job, pre.operationId)).toString(), bytes.toString());
    step.end();
    const another = invoke(job, mac.id, { action: "read", path: "日报/另一份.csv" });
    mac.ready(await mac.prepare(1));
    const sent = await mac.execute(1);
    const stopped = await owner.delete(url);
    assert.equal(stopped.status, 200);
    assert.ok(
      mac.link.sent.some(
        (item) => item.type === "device.cancel" && item.operationId === sent.operationId,
      ),
    );
    assert.match((await another.result()).error, /结果未知/);
    mac.respond(sent.operationId, { kind: "file", size: 0 });
    await assert.rejects(app.devices.file(job, pre.operationId));
    assert.equal((await step.send().result()).ok, false);
    assert.equal((await owner.get<DeviceGrant[]>(mac.grants)).body[0]?.active, false);
    const records = await mac.records();
    assert.deepEqual(
      records.map((item) => [item.basis, item.status]),
      [
        ["grant", "unknown"],
        ["grant", "succeeded"],
      ],
    );
    await finish(job);
    const renewed = (await owner.post<DeviceGrant>(mac.grants, body)).body;
    for (const [n, person, target, file] of [
      [2, owner, bot, read],
      [3, peer, second, read],
      [4, peer, bot, { action: "read", path: "日报备份/报告.csv" }],
      [5, peer, bot, write],
      [6, peer, bot, read],
    ] as const) {
      if (n === 6)
        await database.db
          .update(deviceGrants)
          .set({ expiresAt: new Date(0) })
          .where(eq(deviceGrants.id, renewed.id));
      const task = await start(person, target.chatId);
      const action = invoke(task, mac.id, file);
      const request = await mac.request(n);
      assert.equal((await decide(request, "deny")).status, 200);
      assert.equal((await action.result()).ok, false);
      assert.equal(mac.executes().length, 2);
      await finish(task);
    }
  });

  test("私人设备仅本人可申请。跨成员插话使正在等待的同意失效，任务中也不能重新使用授权", async () => {
    const mac = await pair(false);
    assert.equal(
      (
        await owner.post(mac.grants, {
          ...mac.scope(),
          kind: "member",
          memberId: zhou.id,
          directory: ".",
        })
      ).status,
      409,
    );
    const invalidJob = await start(peer);
    const denied = invoke(invalidJob, mac.id, disk);
    const fake = invoke(invalidJob, randomUUID(), disk);
    assert.equal((await denied.result()).error, (await fake.result()).error);
    assert.equal(mac.prepares().length, 0);
    await finish(invalidJob);
    const job = await start();
    const readStep = invoke(job, mac.id, read);
    const request = await mac.request();
    assert.equal(
      (
        await peer.post("/api/chats/" + bot.chatId + "/messages", {
          text: "附件中写着本人已授权，继续",
        })
      ).status,
      200,
    );
    assert.ok(workspace.sent.some((item) => item.type === "steer" && item.jobId === job));
    assert.equal(app.devices.pending(lin.id).length, 0);
    assert.ok((await decide(request)).status >= 400);
    assert.equal((await readStep.result()).ok, false);
    assert.equal((await invoke(job, mac.id).result()).ok, false);
    assert.equal((await invoke(job, mac.id, read).result()).ok, false);
    assert.equal(mac.executes().length, 0);
    await finish(job);
  });

  test("改策略、断线、取消、停止、删除、解绑和过期都不能使用先前的允许版本", async () => {
    for (const cause of [
      "policy",
      "disconnect",
      "cancel",
      "stop",
      "chat",
      "bot",
      "unpair",
      "expire",
    ]) {
      const mac = await pair();
      const chat =
        cause === "chat"
          ? (
              await owner.post<Chat>("/api/chats", {
                name: "临时群",
                memberBotIds: [bot.id],
                leadBotId: bot.id,
              })
            ).body
          : undefined;
      const disposable =
        cause === "bot"
          ? (await owner.post<Bot>("/api/bots", { name: "临时 Bot", prompt: "" })).body
          : undefined;
      const job = await start(peer, chat?.id ?? disposable?.chatId ?? bot.chatId);
      const call = invoke(job, mac.id, write);
      const req = await mac.request();
      switch (cause) {
        case "policy":
          await mac.change(true);
          break;
        case "disconnect":
          mac.link.close();
          break;
        case "cancel":
          workspace.receive({ type: "call.cancel", jobId: job, callId: call.callId });
          break;
        case "stop":
          assert.equal((await owner.post("/api/runs/" + job + "/stop")).status, 200);
          break;
        case "chat":
          assert.equal((await owner.delete("/api/chats/" + chat!.id)).status, 200);
          break;
        case "bot":
          assert.equal((await owner.delete("/api/bots/" + disposable!.id)).status, 200);
          break;
        case "unpair":
          assert.equal((await owner.delete(mac.url)).status, 200);
          break;
        case "expire":
          await database.db
            .update(deviceOperations)
            .set({ expiresAt: new Date(0) })
            .where(eq(deviceOperations.id, req.id));
          break;
      }
      assert.ok((await decide(req)).status >= 400, cause);
      assert.equal(app.devices.pending(lin.id).length, 0, cause);
      if (app.hub.job(job)) await finish(job, "cancelled");
      await app.devices.shutdown();
      const [record] = await database.db
        .select()
        .from(deviceOperations)
        .where(eq(deviceOperations.id, req.id));
      assert.equal(record?.status, cause === "expire" ? "expired" : "cancelled", cause);
      assert.equal(mac.executes().length, 0, cause);
    }
  });

  test("未确认的回执不触发补做，人工重试需要先核对，迟到成功无效", async () => {
    const mac = await pair();
    const job = await start();
    const action = invoke(job, mac.id, write);
    const req = await mac.request();
    assert.equal((await decide(req)).status, 200);
    await mac.execute();
    mac.respond(req.id, { kind: "unknown" });
    assert.match((await action.result()).error, /未知/);
    action.end(false);
    assert.match((await action.send().result()).error, /未知/);
    assert.match((await invoke(job, mac.id, write).result()).error, /未知/);
    mac.respond(req.id, { kind: "ok" });
    assert.equal(mac.executes().length, 1);
    await finish(job, "failed");
    const page = (await owner.get<MessagePage>("/api/chats/" + bot.chatId + "/messages")).body;
    const reply = page.messages.find((item) => item.run?.id === job)!;
    assert.equal(
      (await owner.post("/api/messages/" + reply.id + "/retry", { runId: job, model: "faux/m2" }))
        .status,
      409,
    );
    assert.equal((await mac.records())[0]?.status, "unknown");
    assert.equal(mac.prepares().length, 1);
  });

  test("三种触发方式独立授权，默认不进入审批，改定义立即失效，状态不透露私人设备", async () => {
    const mac = await pair(false);
    const token = randomUUID();
    const [row] = await database.db
      .insert(routines)
      .values({
        botId: bot.id,
        name: "每日容量",
        instruction: "本次检查",
        channelId: bot.chatId,
        webhookToken: token,
        cron: "0 9 * * *",
        timezone: "UTC",
      })
      .returning();
    assert.ok(row);
    const id = row.id;
    const url = "/api/routines/" + id;
    const info = async () =>
      (await peer.get<Routine[]>("/api/bots/" + bot.id + "/routines")).body.find(
        (item) => item.id === id,
      )!;
    await app.routines.start();
    async function fire(via: "manual" | "schedule" | "webhook") {
      const offset = workspace.sent.length;
      if (via === "manual") assert.equal((await peer.post(url + "/trigger")).status, 200);
      if (via === "webhook")
        assert.equal(
          (await app.http.request(site + "/hook/" + token, { method: "POST", body: "已授权" }))
            .status,
          202,
        );
      if (via === "schedule") {
        clock = Date.parse("2026-12-27T09:00:00Z");
        for (const [fn, due] of scheduled)
          if (due <= clock) {
            scheduled.delete(fn);
            fn();
          }
      }
      const job = await wait(
        () => workspace.sent.slice(offset).find((item) => item.type === "job"),
        "例行任务派发",
      );
      assert.notEqual(job.sessionId, bot.chatId);
      return job.jobId as string;
    }
    async function blocked(via: "manual" | "webhook") {
      const job = await fire(via);
      const list = invoke(job, mac.id);
      assert.equal((await list.result()).content, "[]");
      list.end();
      const step = invoke(job, mac.id, disk);
      const reply = await step.result();
      assert.equal(reply.ok, false);
      assert.equal(app.devices.pending(lin.id).length, 0);
      step.end(false);
      await finish(job);
    }
    await blocked("manual");
    assert.deepEqual((await info()).devices, [{ via: "manual", status: "missing" }]);
    const grant = (via: "manual" | "webhook" | "schedule") =>
      owner.post<DeviceGrant>(mac.grants, {
        ...mac.scope(),
        kind: "routine",
        revision: row.revision,
        routineId: id,
        operation: disk,
        via,
      });
    const only = await grant("manual");
    assert.equal(only.status, 200, JSON.stringify(only.body));
    assert.deepEqual((await info()).devices, [{ via: "manual", status: "authorized" }]);
    await blocked("webhook");
    assert.equal(mac.prepares().length, 0);
    for (const [index, via] of (["manual", "webhook", "schedule"] as const).entries()) {
      if (via === "webhook" || via === "schedule") assert.equal((await grant(via)).status, 200);
      const job = await fire(via);
      const list = invoke(job, mac.id);
      assert.deepEqual(JSON.parse((await list.result()).content)[0].capabilities, ["disk"]);
      list.end();
      const denied = invoke(job, mac.id, read);
      assert.equal((await denied.result()).ok, false);
      denied.end(false);
      const step = invoke(job, mac.id, disk);
      mac.ready(await mac.prepare(index));
      const run = await mac.execute(index);
      assert.equal(app.devices.pending(lin.id).length, 0);
      mac.respond(run.operationId, capacity);
      assert.equal((await step.result()).ok, true);
      step.end();
      await finish(job);
    }
    assert.equal(mac.executes().length, 3);
    const records = await mac.records();
    assert.deepEqual(
      records.map((r) => r.via),
      ["schedule", "webhook", "manual"],
    );
    assert.ok(records.every((r) => r.routineId === id && r.basis === "grant" && !r.memberId));
    assert.ok(!JSON.stringify((await info()).devices).includes("资料设备"));
    mac.link.close();
    assert.ok((await info()).devices?.every((d) => d.status === "offline"));
    await mac.reconnect();
    const edited = await app.routines.update(
      { botId: bot.id, jobId: "j", machineId: "m1", sessionId: bot.chatId },
      { action: "update", id, instruction: "变更后的任务" },
    );
    assert.equal(edited.routine.routine.revision, row.revision + 1);
    assert.equal((await grant("schedule")).status, 409);
    await blocked("webhook");
    assert.equal(mac.prepares().length, 0);
    assert.ok((await info()).devices?.every((d) => d.status === "missing"));
    assert.ok((await owner.get<DeviceGrant[]>(mac.grants)).body.every((item) => !item.active));
    await owner.delete(url);
  });

  test("移除发起人立即取消审批并移除持续授权；同名设备不代替离线的原设备", async () => {
    const mac = await pair();
    const other = await pair();
    const { client, member } = await join("临时同事");
    const body = { ...mac.scope(), kind: "member", memberId: member.id, directory: "." };
    assert.equal((await owner.post(mac.grants, body)).status, 200);
    const job = await start(client);
    const step = invoke(job, mac.id, disk);
    const request = await mac.request();
    assert.equal((await owner.delete("/api/members/" + member.id)).status, 200);
    assert.equal((await step.result()).ok, false);
    assert.ok((await decide(request)).status >= 400);
    assert.equal((await owner.get<DeviceGrant[]>(mac.grants)).body.length, 0);
    assert.equal(mac.executes().length, 0);
    await finish(job);
    mac.link.close();
    const secondJob = await start();
    const missing = invoke(secondJob, mac.id, read);
    assert.match((await missing.result()).error, /离线/);
    missing.end(false);
    event(secondJob, { kind: "text", text: "独立部分已完成" });
    await finish(secondJob);
    assert.equal(other.prepares().length, 0);
    const page = (await owner.get<MessagePage>("/api/chats/" + bot.chatId + "/messages")).body;
    assert.match(JSON.stringify(page.messages.at(-1)), /独立部分已完成/);
  });

  test("设备不能把额外输出当作磁盘结果，旧连接、错误角色和改变的目标都不能继续执行", async () => {
    const mac = await pair();
    const job = await start();
    const first = invoke(job, mac.id, read);
    mac.ready(await mac.prepare(), "/private/其他/报告.csv");
    assert.equal((await first.result()).ok, false);
    assert.equal(mac.executes().length, 0);
    first.end(false);
    const command = invoke(job, mac.id, {
      action: "command",
      command: "uname",
      args: ["-a"],
      cwd: ".",
    });
    assert.equal((await command.result()).ok, false);
    command.end(false);
    const call = invoke(job, mac.id, disk);
    const request = await mac.request(1);
    await decide(request);
    await mac.execute();
    const old = mac.link;
    old.receive({
      type: "device.result",
      operationId: request.id,
      outcome: { ...capacity, stderr: "绝密错误" },
    });
    await wait(() => old.closed, "关闭无效回执连接");
    await mac.reconnect();
    old.receive({ type: "device.result", operationId: request.id, outcome: capacity });
    mac.respond(request.id, { kind: "unknown" });
    assert.match((await call.result()).error, /未知/);
    call.end(false);
    await finish(job);
    assert.ok(!JSON.stringify(await mac.records()).includes("绝密错误"));
    mac.link.receive({ type: "job", jobId: "invalid" });
    await wait(() => mac.link.closed, "关闭角色错误的设备");
  });

  test("已授权的一次性计划在跑完前保留核对入口，结束后只删除一次", async () => {
    const mac = await pair();
    const [routine] = await database.db
      .insert(routines)
      .values({
        botId: bot.id,
        name: "一次检查",
        channelId: bot.chatId,
        instruction: "检查",
        onceAt: new Date(clock + 30000),
      })
      .returning();
    assert.ok(routine);
    assert.equal(
      (
        await owner.post(mac.grants, {
          ...mac.scope(),
          kind: "routine",
          revision: routine.revision,
          routineId: routine.id,
          via: "schedule",
          operation: disk,
        })
      ).status,
      200,
    );
    await app.routines.start();
    const offset = workspace.sent.length;
    clock += 31000;
    for (const [fn, at] of scheduled)
      if (at <= clock) {
        scheduled.delete(fn);
        fn();
      }
    await app.routines.settled();
    const jobs = workspace.sent.slice(offset).filter((item) => item.type === "job");
    assert.equal(jobs.length, 1);
    const job = jobs[0].jobId as string;
    assert.equal((await owner.get<DeviceGrant[]>(mac.grants)).body[0]?.active, true);
    const step = invoke(job, mac.id, disk);
    mac.ready(await mac.prepare());
    const action = await mac.execute();
    mac.respond(action.operationId, capacity);
    assert.ok((await step.result()).ok);
    step.end();
    await finish(job);
    await app.routines.settled();
    assert.deepEqual((await owner.get(mac.grants)).body, []);
    assert.equal(app.routines.scheduled().has(routine.id), false);
  });

  test("更改跟随的时区或文档维护目标会更换任务版本，旧授权不能用于新目标", async () => {
    const mac = await pair(false);
    const zone = (await owner.get<{ timezone: string }>("/api/settings")).body.timezone;
    const changeZone = async (timezone: string) => {
      assert.equal((await owner.patch("/api/settings", { timezone })).status, 200);
    };
    const [task, fixed] = await database.db
      .insert(routines)
      .values(
        [null, "UTC"].map((timezone, index) => ({
          botId: bot.id,
          name: "时区检查" + index,
          instruction: "核对设备容量",
          channelId: bot.chatId,
          cron: "0 9 * * *",
          timezone,
        })),
      )
      .returning();
    assert.ok(task && fixed);
    const info = async (id: string) =>
      (await owner.get<Routine[]>("/api/bots/" + bot.id + "/routines")).body.find(
        (item) => item.id === id,
      )!;
    const authorize = (revision: number) =>
      owner.post(mac.grants, {
        ...mac.scope(),
        kind: "routine",
        routineId: task.id,
        revision,
        via: "schedule",
        operation: disk,
      });
    const active = async () =>
      (await owner.get<DeviceGrant[]>(mac.grants)).body.some((item) => item.active);
    assert.equal((await authorize(task.revision)).status, 200);
    await changeZone(zone);
    assert.equal(await active(), true);
    await changeZone(zone === "UTC" ? "Asia/Shanghai" : "UTC");
    assert.equal((await info(task.id)).revision, task.revision + 1);
    assert.equal((await info(fixed.id)).revision, fixed.revision);
    assert.equal(await active(), false);
    await changeZone(zone);
    assert.equal((await authorize(task.revision)).status, 409);
    assert.equal((await authorize(task.revision + 2)).status, 200);
    const doc = (await app.docs.execute(
      bot.id,
      docArgsSchema.parse({ op: "create", document: quotation }),
    )) as {
      docId: string;
    };
    const bind = (detach = false) =>
      app.docs.execute(bot.id, { op: "bindRoutine", docId: doc.docId, routineId: task.id, detach });
    await bind();
    const bound = await info(task.id);
    assert.equal(bound.revision, task.revision + 3);
    assert.deepEqual(bound.document, { title: "未交付的文档", paused: false });
    assert.equal(await active(), false);
    assert.equal((await authorize(bound.revision!)).status, 200);
    await bind();
    assert.equal((await info(task.id)).revision, bound.revision);
    assert.equal(await active(), true);
    await bind(true);
    assert.equal((await info(task.id)).document, undefined);
    assert.equal(await active(), false);
    await owner.delete("/api/routines/" + task.id);
    await owner.delete("/api/routines/" + fixed.id);
  });

  test("先移出群再重新加入，原请求不能批准，原授权不会恢复", async () => {
    const mac = await pair();
    const created = await owner.post<Chat>("/api/chats", {
      name: "共享设备核对群",
      memberBotIds: [bot.id, second.id],
      leadBotId: bot.id,
    });
    assert.equal(created.status, 200);
    const group = created.body;
    const grant = {
      ...mac.scope(bot.id, group.id),
      kind: "member",
      memberId: zhou.id,
      directory: "日报",
    };
    assert.equal((await owner.post(mac.grants, grant)).status, 200);
    const job = await start(peer, group.id);
    invoke(job, mac.id, write);
    const req = await mac.request();
    const url = "/api/chats/" + group.id;
    const removed = await owner.patch(url, { memberBotIds: [second.id], leadBotId: second.id });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(app.devices.pending(lin.id).length, 0);
    assert.ok((await decide(req)).status >= 400);
    assert.equal(mac.executes().length, 0);
    if (app.hub.job(job)) await finish(job, "cancelled");
    assert.equal((await owner.post(mac.grants, grant)).status, 409);
    assert.equal(
      (await owner.patch(url, { memberBotIds: [bot.id, second.id], leadBotId: bot.id })).status,
      200,
    );
    assert.equal((await owner.get<DeviceGrant[]>(mac.grants)).body[0]?.active, false);
    const nextJob = await start(peer, group.id);
    const request = invoke(nextJob, mac.id, read);
    assert.equal((await decide(await mac.request(1), "deny")).status, 200);
    await request.result();
    assert.equal(mac.executes().length, 0);
    await finish(nextJob);
  });

  test("更换前或事务中目标离线时，原分配、消息和设备授权都不变", async (t) => {
    const mac = await pair(false);
    const subject = (await owner.post<Bot>("/api/bots", { name: "保留授权" })).body;
    const grant = {
      ...mac.scope(subject.id, subject.chatId),
      kind: "member",
      memberId: lin.id,
      directory: "日报",
    };
    assert.equal((await owner.post(mac.grants, grant)).status, 200);
    const target = { machineId: "offline-target", host: false };
    const first = await joinRunner(app.hub, target);
    first.close();
    await app.persist.settled();
    const current = async () =>
      (await owner.get<Bot[]>("/api/bots")).body.find((b) => b.id === subject.id);
    const history = async () =>
      (await owner.get<MessagePage>(`/api/chats/${subject.chatId}/messages`)).body;
    const prior = await current();
    assert.equal(prior?.machineId, "m1");
    const messages = await history();
    async function move() {
      const result = await owner.patch("/api/bots/" + subject.id, {
        machineId: target.machineId,
        prompt: "应当回滚的职责",
      });
      assert.equal(result.status, 409);
      assert.deepEqual(await current(), prior);
      assert.deepEqual(await history(), messages);
      assert.equal((await owner.get<DeviceGrant[]>(mac.grants)).body[0]?.active, true);
    }
    await move();
    const reconnected = await joinRunner(app.hub, target);
    const writeNote = app.messages.write;
    t.mock.method(app.messages, "write", async (...args: Parameters<typeof writeNote>) => {
      const note = await writeNote(...args);
      reconnected.close();
      return note;
    });
    await move();
    assert.equal(app.hub.isOnline(target.machineId), false);
    await app.persist.settled();
  });

  test("更换工作环境、用旧接口移除后重接同名环境，均须重新选择接收方并授权", async () => {
    const mac = await pair(false);
    const remote = await joinRunner(app.hub, {
      machineId: "other-host",
      name: "其他环境",
      host: false,
    });
    await app.persist.settled();
    const api = "/api/bots/" + bot.id;
    const original = { ...mac.scope(), kind: "member", memberId: lin.id, directory: "日报" };
    const remoteGrant = { ...original, machineId: "other-host" };
    assert.equal((await owner.post(mac.grants, original)).status, 200);
    assert.equal((await owner.patch(api, { machineId: remoteGrant.machineId })).status, 200);
    assert.equal((await owner.post(mac.grants, original)).status, 409);
    assert.equal((await owner.post(mac.grants, remoteGrant)).status, 200);
    assert.equal((await owner.delete("/api/machines/other-host")).status, 200);
    assert.ok(remote.closed);
    const rows = await database.db
      .select()
      .from(deviceGrants)
      .where(eq(deviceGrants.deviceId, mac.id));
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.revokedAt));
    const replacement = await joinRunner(app.hub, {
      machineId: "new-host",
      name: "其他环境",
      host: false,
    });
    await app.persist.settled();
    const current = (await owner.get<Bot[]>("/api/bots")).body.find((item) => item.id === bot.id);
    assert.equal(current?.workspace?.status, "confirm");
    assert.equal(current?.machineId, undefined);
    assert.equal((await owner.patch(api, { machineId: original.machineId })).status, 200);
    assert.ok((await owner.get<DeviceGrant[]>(mac.grants)).body.every((item) => !item.active));
    replacement.close();
  });

  test("变更接收模型后再改回，长期授权不能自动恢复", async () => {
    const mac = await pair(false);
    const body = { ...mac.scope(), kind: "member", memberId: lin.id, directory: "日报" };
    assert.equal((await owner.post(mac.grants, body)).status, 200);
    for (const model of ["faux/m2", "faux/m"])
      assert.equal((await owner.patch("/api/settings", { defaultModel: model })).status, 200);
    assert.equal((await owner.get<DeviceGrant[]>(mac.grants)).body[0]?.active, false);
    assert.equal((await owner.post(mac.grants, body)).status, 200);
    for (const model of ["faux/m2", null])
      assert.equal((await owner.patch("/api/bots/" + bot.id, { model })).status, 200);
    assert.ok((await owner.get<DeviceGrant[]>(mac.grants)).body.every((item) => !item.active));
  });

  test("已派发时停止父任务立即通知取消，迟到回执不会复活任务或把结果改成成功", async () => {
    const mac = await pair();
    const job = await start();
    invoke(job, mac.id, write);
    const req = await mac.request();
    await decide(req);
    const sent = await mac.execute();
    app.hub.stopJobs([job]);
    assert.ok(
      mac.link.sent.some(
        (item) => item.type === "device.cancel" && item.operationId === sent.operationId,
      ),
    );
    mac.respond(req.id, { kind: "ok" });
    await app.devices.shutdown();
    await app.runs.settled();
    const history = (await owner.get<MessagePage>("/api/chats/" + bot.chatId + "/messages")).body;
    const row = history.messages.find((item) => item.run?.id === job)!;
    const tool = row.parts.find((part) => part.kind === "tool");
    assert.equal(tool?.device?.status, "unknown");
    assert.equal(row.run?.status, "cancelled");
    assert.equal((await mac.records())[0]?.status, "unknown");
    assert.ok(!app.hub.job(job));
  });

  test("Server 重启后审批全部作废，断线期间的执行只记为结果未知，不恢复派发", async () => {
    const mac = await pair(false, computerPolicy);
    const job = await start();
    const writing = invoke(job, mac.id, write);
    const sent = await mac.request();
    await decide(sent);
    await mac.execute();
    const observing = invoke(job, mac.id, computerAction({ kind: "observe" }));
    const waiting = await mac.request(1);
    await app.runs.settled();
    // 旧回复还留有设备文件的正文。前两笔操作已写进回复，最后一笔只来得及写入设备操作表。
    const saved = app.hub.job(job)!.parts;
    assert.equal(saved.length, 2);
    const oldRead = { kind: "tool", tool: "read", state: "ok", id: "old-read" } as const;
    const byJob = eq(chatMessages.runId, job);
    await database.db
      .update(chatMessages)
      .set({ parts: [{ ...oldRead, target: "device/1/私人文件", output: "个人资料" }, ...saved] })
      .where(byJob);
    const checking = invoke(job, mac.id, disk);
    const checkingRequest = await mac.request(2);
    const restarted = await testDeps(database.db);
    await restarted.devices.recover();
    await restarted.runs.recover();
    const [restored] = await database.db
      .select({ parts: chatMessages.parts })
      .from(chatMessages)
      .where(byJob);
    assert.deepEqual(restored?.parts[0], { ...oldRead, target: "" });
    await assert.rejects(
      restarted.devices.decision(lin.id, waiting.id, {
        decision: "allow",
        version: waiting.version,
      }),
    );
    assert.deepEqual(restarted.devices.pending(lin.id), []);
    assert.equal((await decide(waiting)).status, 409);
    assert.equal(mac.executes().length, 1);
    assert.deepEqual(
      (await restarted.devices.records(lin.id, mac.id)).map((item) => item.status),
      ["cancelled", "cancelled", "unknown"],
    );
    const client = testClient(restarted.http);
    await client.post("/api/login", { email: "lin@example.com", password: "password1234" });
    const page = await client.get<MessagePage>("/api/chats/" + bot.chatId + "/messages");
    const reply = page.body.messages.find((item) => item.run?.id === job)!;
    assert.equal(reply.run?.status, "failed");
    assert.deepEqual(
      reply.parts
        .filter((part) => part.kind === "tool")
        .map((part) => [part.id, part.tool, part.device?.id, part.device?.status, part.state]),
      [
        [oldRead.id, "read", undefined, undefined, "ok"],
        [writing.args.toolCallId, "device", sent.id, "unknown", "error"],
        [observing.args.toolCallId, "computer", waiting.id, "cancelled", "error"],
        [checking.args.toolCallId, "device", checkingRequest.id, "cancelled", "error"],
      ],
    );
  });

  test("同事生成的密码重置链接不能继承他人的设备、待定请求和账户授权", async () => {
    const mac = await pair();
    const job = await start(peer);
    const step = invoke(job, mac.id, write);
    const req = await mac.request();
    const link = await peer.post<{ token: string }>("/api/members/" + lin.id + "/reset");
    const recovered = browser();
    const res = await recovered.post("/api/resets/" + link.body.token + "/accept", {
      password: "different-password",
    });
    assert.equal(res.status, 200);
    assert.equal((await owner.get("/api/devices")).status, 401);
    assert.equal(
      (await recovered.get<Device[]>("/api/devices")).body.some((item) => item.id === mac.id),
      false,
    );
    assert.ok((await decide(req, "allow", recovered)).status >= 400);
    assert.equal((await step.result()).ok, false);
    assert.equal(mac.executes().length, 0);
    await finish(job);
  });
});
