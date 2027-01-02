/**
 * 工作环境与个人设备的完整链路。两个真实 Runner 只有各自的临时目录和合成输入，
 * 服务端使用独立 PostgreSQL、可控的定时时钟和本地模型。用不同数据排除误读工作区同名文件。
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { serve } from "@hono/node-server";
import type {
  Bot,
  Device,
  DevicePairing,
  DeviceRecord,
  DeviceRequest,
  Invite,
  Member,
  MessagePage,
  Routine,
  SignedIn,
} from "@minibot/protocol/api";
import { deviceCalls, routines, runs } from "#core/db/schema/index.ts";
import { createModels } from "#core/llm/llm.ts";
import { mountSockets } from "#core/ws/sockets.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, TEST_HOST_KEY } from "#testing/runner.ts";

const supported = process.platform === "darwin" && !!process.getuid?.();
const cli = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
const say = (text: string) => fauxAssistantMessage(fauxText(text));

async function until(check: () => boolean | Promise<boolean>, info: () => unknown) {
  const end = Date.now() + 20_000;
  while (!(await check())) {
    if (Date.now() > end) assert.fail("等待超时 " + JSON.stringify(info()).slice(-2000));
    await delay(25);
  }
}

async function stop(p: ChildProcess) {
  if (p.exitCode !== null || p.signalCode !== null) return;
  const end = once(p, "exit");
  p.kill("SIGCONT");
  p.kill("SIGTERM");
  await end;
}

describe(
  "成员设备与工作环境",
  { skip: skipWithoutDatabase || (!supported && "需要非 root 的 macOS 系统隔离") },
  () => {
    const database = useTestDatabase();
    test(
      "两个成员和两个真实 Runner：只读取一次个人销售表，设备离线后原定时日报照常执行",
      { timeout: 90_000 },
      async (t) => {
        const dir = await mkdtemp(join(await realpath(tmpdir()), "minibot-device-flow-"));
        const root = join(dir, "personal");
        const deviceHome = join(dir, "identity");
        const home = join(dir, "workspace");
        await mkdir(root, { mode: 0o700 });
        const filename = "销售数据.csv";
        const sales = join(root, filename);
        await writeFile(sales, "amount\n245\n120\n", { mode: 0o600 });
        await utimes(sales, new Date("2020-01-01"), new Date("2020-01-02"));
        const before = await stat(sales);
        const models = await createModels(join(dir, "models"));
        const faux = fauxProvider({
          provider: "faux",
          models: [{ id: "test", contextWindow: 100_000 }],
        });
        models.registerNativeProvider(faux.provider);
        let now = Date.parse("2026-12-26T10:00:00Z");
        const timers = new Map<() => void, number>();
        const app = await testDeps(database.db, {
          models,
          clock: {
            now: () => now,
            setTimer(fn, ms) {
              timers.set(fn, now + ms);
              return () => {
                timers.delete(fn);
              };
            },
          },
        });
        const server = serve({ fetch: app.http.fetch, hostname: "127.0.0.1", port: 0 });
        await once(server, "listening");
        const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
        const sockets = mountSockets(server, app);
        const children: ChildProcess[] = [];
        const output: string[] = [];
        const debug = () => [output, app.hub.running()];
        const start = (args: string[], env: Record<string, string>) => {
          const p = spawn(process.execPath, [cli, "runner", ...args], {
            env: { PATH: process.env.PATH, HOME: dir, ...env },
          });
          children.push(p);
          for (const pipe of [p.stdout, p.stderr])
            pipe.on("data", (chunk) => output.push(String(chunk)));
          return p;
        };
        t.after(async () => {
          app.routines.stop();
          await app.devices.shutdown();
          await Promise.all(children.map(stop));
          sockets.close();
          server.close();
          await app.runs.settled();
          await app.persist.settled();
          await rm(dir, { force: true, recursive: true });
        });
        const local = testClient({
          request: (path, init) => app.http.request(origin + path, init),
        });
        const other = testClient({
          request: (path, init) => app.http.request(origin + path, init),
        });
        const setup = await local.post<SignedIn>("/api/setup", {
          name: "小林",
          email: "lin@example.com",
          password: "example-password",
        });
        const invite = await local.post<Invite>("/api/invites");
        const joined = await other.post<SignedIn>("/api/invites/" + invite.body.token + "/accept", {
          name: "小周",
          email: "zhou@example.com",
          password: "another-password",
        });
        assert.equal(joined.status, 200);
        const watch = (member: Member) => {
          const browser = new FakeSocket();
          app.events.attach(browser.asWebSocket(), { sessionId: member.id, member });
          return browser.sent;
        };
        const privateEvents = watch(setup.body.member);
        const publicEvents = watch(joined.body.member);
        const launch = () =>
          start(["--server", origin, "--name", "主机", "--host"], {
            MINIBOT_HOME: home,
            MINIBOT_HOST_KEY: TEST_HOST_KEY,
          });
        const worker = launch();
        await until(() => app.hub.machines().length === 1, debug);
        await app.persist.settled();
        assert.equal(
          (await local.patch("/api/settings", { defaultModel: "faux/test", timezone: "UTC" }))
            .status,
          200,
        );
        const bot = (await local.post<Bot>("/api/bots", { name: "丞相", prompt: "" })).body;
        const assistant = (await local.post<Bot>("/api/bots", { name: "小助理", prompt: "" })).body;
        assert.equal(bot.workspace?.status, "ready");
        assert.equal(assistant.machineId, bot.machineId);
        const [daily] = await database.db
          .insert(routines)
          .values({
            botId: bot.id,
            channelId: bot.chatId,
            name: "团队日报",
            instruction: "读取工作区标记后发送日报",
            cron: "0 9 * * *",
            timezone: "UTC",
          })
          .returning();
        await app.routines.start();
        const work = join(home, "bots", bot.id, "workspace");
        await mkdir(work, { recursive: true, mode: 0o700 });
        await writeFile(join(work, filename), "amount\n9999\n");
        await writeFile(join(work, "标记.txt"), "日报保留");
        const pairing = await local.post<DevicePairing>("/api/devices/pair");
        assert.equal(pairing.status, 200);
        const connectDevice = () =>
          start(
            [
              "device",
              "--server",
              origin,
              "--root",
              root,
              "--allow",
              "read,disk,create,update,delete,command",
              "--name",
              "我的 Mac",
            ],
            { MINIBOT_DEVICE_HOME: deviceHome },
          );
        const device = connectDevice();
        device.stdin.end(pairing.body.code + "\nyes\n");
        const list = async () => (await local.get<Device[]>("/api/devices")).body;
        await until(async () => !!(await list())[0]?.online, debug);
        const [mac] = (await list()) as [Device];
        assert.deepEqual((await other.get("/api/devices")).body, []);
        const ask = "/api/chats/" + bot.chatId + "/messages";
        const chat = async () => (await other.get<MessagePage>(ask)).body.messages;
        const requests = async () =>
          (await local.get<DeviceRequest[]>("/api/device-requests")).body;
        const inputs: string[] = [];
        faux.setResponses([
          () => call("device", { action: "list" }),
          ({ messages }) => {
            const text = JSON.stringify(messages.at(-1));
            inputs.push(text);
            return text.includes(mac.id)
              ? call("device", { action: "read", deviceId: mac.id, path: filename })
              : say("未列出设备");
          },
          ({ messages }) => {
            const text = JSON.stringify(messages.at(-1));
            inputs.push(text);
            const path = text.match(/\/[^\s：]+\/device\/[a-f0-9-]+\/销售数据\.csv/)?.[0];
            return path ? call("read", { path }) : say("未能领取文件");
          },
          ({ messages }) => {
            const text = JSON.stringify(messages.at(-1));
            inputs.push(text);
            return say(text.includes("245") && text.includes("120") ? "合计 365" : "读取来源不符");
          },
          () => call("read", { path: "标记.txt" }),
          ({ messages }) =>
            say(
              JSON.stringify(messages.at(-1)).includes("日报保留") ? "次日团队日报" : "工作区不符",
            ),
          () => call("device", { action: "read", deviceId: mac.id, path: "另一份.csv" }),
          ({ messages }) =>
            say(
              JSON.stringify(messages.at(-1)).includes("没有本次可请求")
                ? "没有本次权限"
                : "错误授权",
            ),
        ]);
        assert.equal((await local.post(ask, { text: "请分析我的设备上的销售表" })).status, 200);
        await until(async () => !!(await requests()).length || !app.hub.running().length, debug);
        const [request] = await requests();
        assert.ok(request, JSON.stringify([inputs, await chat(), debug()]));
        assert.equal(request.target, sales);
        assert.equal(request.model, "faux/test");
        assert.equal(request.chatId, bot.chatId);
        assert.equal(request.memberId, setup.body.member.id);
        assert.equal((await stat(sales)).atimeMs, before.atimeMs);
        assert.equal(
          (await readdir(deviceHome)).some((name) => name.startsWith("receipt-")),
          false,
        );
        assert.deepEqual((await other.get("/api/device-requests")).body, []);
        const pending = "/api/device-requests/" + request.id;
        assert.equal((await other.get(pending)).status, 404);
        const decision = { version: request.version, decision: "allow" };
        assert.equal((await other.post(pending + "/decision", decision)).status, 404);
        assert.equal(
          (await local.post(pending + "/decision", { ...decision, path: "替换.csv" })).status,
          400,
        );
        assert.equal(
          (await local.post(pending + "/decision", { ...decision, version: "a".repeat(64) }))
            .status,
          409,
        );
        assert.equal((await requests()).length, 1);
        const approvals = await Promise.all([
          local.post(pending + "/decision", decision),
          local.post(pending + "/decision", decision),
        ]);
        assert.equal(
          approvals.filter((res) => res.status === 200).length,
          1,
          JSON.stringify(approvals),
        );
        await until(() => !app.hub.running().length, debug);
        await app.runs.settled();
        assert.match(JSON.stringify((await chat()).at(-1)), /合计 365/, JSON.stringify(inputs));
        assert.equal((await requests()).length, 0);
        const transcript = await readFile(
          join(home, "bots", bot.id, "sessions", bot.chatId + ".jsonl"),
          "utf8",
        );
        for (const secret of [mac.id, mac.name, root, pairing.body.code, request.version])
          assert.ok(!transcript.includes(secret), "任务私有字段不进入下一次的会话");
        assert.equal(
          (await readdir(deviceHome)).filter((name) => name.startsWith("receipt-")).length,
          1,
        );
        const records = (await local.get<DeviceRecord[]>("/api/devices/" + mac.id + "/records"))
          .body;
        assert.equal(records.length, 1);
        assert.equal(records[0]?.status, "succeeded");
        assert.equal(await readFile(join(work, filename), "utf8"), "amount\n9999\n");
        assert.equal(
          await readFile(join(work, "..", "device", request.id, filename), "utf8"),
          "amount\n245\n120\n",
        );
        assert.equal(await readFile(join(work, "标记.txt"), "utf8"), "日报保留");
        assert.ok(
          privateEvents.some(
            (e) => e.type === "device.request" && e.id === request.id && e.status === "waiting",
          ),
        );
        assert.ok(publicEvents.every((e) => e.type !== "device.request"));
        for (const secret of [root, filename, mac.name, pairing.body.code, request.version])
          assert.ok(!JSON.stringify(records).includes(secret));
        // 配对时本机要让操作者核对根目录和所有者，后续运行日志不能输出文件或凭证。
        for (const secret of [
          filename,
          pairing.body.code,
          request.version,
          "amount\n245",
          "amount\n9999",
        ])
          assert.ok(!output.join("").includes(secret), "不应记录配对信息和文件内容");
        for (const text of [JSON.stringify(publicEvents), JSON.stringify(await chat())]) {
          for (const secret of [root, mac.name, mac.id, pairing.body.code, request.version])
            assert.ok(!text.includes(secret), "私有信息不应出现在团队消息或公开事件中");
        }
        await stop(device);
        await until(async () => !(await list())[0]?.online, debug);
        now = Date.parse("2026-12-27T09:00:00Z");
        for (const [fire, at] of timers)
          if (at <= now) {
            timers.delete(fire);
            fire();
          }
        const report = async () =>
          (await local.get<Routine[]>("/api/bots/" + bot.id + "/routines")).body[0]!;
        await until(async () => (await report()).lastStatus === "succeeded", debug);
        assert.equal((await report()).id, daily!.id);
        assert.equal((await report()).count, 1);
        assert.match(JSON.stringify((await chat()).at(-1)), /次日团队日报/);
        assert.equal((await other.post(ask, { text: "也替我读取另一份表" })).status, 200);
        await until(() => !app.hub.running().length, debug);
        await app.runs.settled();
        assert.match(JSON.stringify((await chat()).at(-1)), /没有本次权限/);
        const all = await database.db.select().from(runs);
        assert.equal(all.length, 3);
        assert.ok(
          all.every(
            (run) =>
              run.channelId === bot.chatId &&
              run.workspaceId === bot.id &&
              run.machineId === bot.machineId,
          ),
        );
        assert.ok(
          all.some(
            (run) =>
              run.origin?.kind === "routine" &&
              run.origin.routineId === daily!.id &&
              run.origin.via === "schedule",
          ),
        );

        // 先暂停工作环境的接收进程，让设备写入并确认成功，再模拟父进程在写工具结果前中断。
        connectDevice();
        await until(async () => !!(await list())[0]?.online, debug);
        const note = join(root, "汇总.txt");
        const actions = [
          { action: "create", path: "汇总.txt", text: "创建后唯一标记" },
          { action: "update", path: "汇总.txt", text: "修改 365" },
          { action: "command", command: "df", args: ["-h", "."], cwd: "." },
          { action: "delete", path: "汇总.txt" },
        ];
        const receiptCount = async () =>
          (await readdir(deviceHome)).filter((file) => file.startsWith("receipt-")).length;
        const record = async (id: string) =>
          (await local.get<DeviceRecord[]>("/api/devices/" + mac.id + "/records")).body.find(
            (row) => row.id === id,
          );
        for (const [index, action] of actions.entries()) {
          const seen: string[] = [];
          faux.setResponses([
            () => call("device", { deviceId: mac.id, ...action }),
            ({ messages }) => {
              const answer = JSON.stringify(messages.at(-1));
              seen.push(answer);
              return say(
                answer.includes(action.action === "command" ? "使用率" : "已完成获准的文件操作")
                  ? "已核对第" + index + "步"
                  : "结果无法确认",
              );
            },
          ]);
          assert.equal((await local.post(ask, { text: "执行第" + index + "步" })).status, 200);
          await until(async () => !!(await requests()).length || !app.hub.running().length, debug);
          const [pendingAction] = await requests();
          assert.ok(pendingAction, JSON.stringify([seen, (await chat()).at(-1), debug()]));
          assert.deepEqual(pendingAction.operation, action);
          assert.equal(pendingAction.target, action.action === "command" ? root : note);
          assert.equal(await receiptCount(), index + 1);
          if (!index) {
            await assert.rejects(stat(note), { code: "ENOENT" });
            assert.ok(worker.kill("SIGSTOP"));
            await delay(50);
          }
          const job = app.hub.running()[0]!;
          const approval = await local.post(
            "/api/device-requests/" + pendingAction.id + "/decision",
            { version: pendingAction.version, decision: "allow" },
          );
          assert.equal(approval.status, 200, JSON.stringify(approval.body));
          await until(async () => (await record(pendingAction.id))?.status === "succeeded", debug);
          if (!index) {
            assert.equal(await readFile(note, "utf8"), action.text);
            const exited = once(worker, "exit");
            assert.ok(worker.kill("SIGKILL"));
            await exited;
            await until(() => !app.hub.isOnline(job.machineId), debug);
            assert.ok(app.hub.job(job.id));
            launch();
            await until(() => app.hub.isOnline(job.machineId), debug);
          }
          await until(() => !app.hub.running().length, debug);
          await app.runs.settled();
          const last = (await chat()).at(-1)!;
          assert.equal(last.run?.id, job.id);
          assert.match(
            JSON.stringify(last),
            new RegExp("已核对第" + index + "步"),
            JSON.stringify([seen, last, debug()]),
          );
          assert.equal(await receiptCount(), index + 2);
          assert.equal(
            last.parts.filter((part) => part.kind === "tool" && part.tool === "device").length,
            1,
          );
          if (index < 2) assert.equal(await readFile(note, "utf8"), action.text);
          if (!index) {
            const aliases = (await database.db.select().from(deviceCalls)).filter(
              (item) => item.operationId === pendingAction.id,
            );
            assert.equal(new Set(aliases.map((item) => item.callId)).size, 2);
          }
          if (index === 2) {
            assert.ok(!seen.join("").includes("/dev/"));
            assert.ok(!seen.join("").includes("/System/"));
          }
        }
        await assert.rejects(stat(note), { code: "ENOENT" });
        assert.equal(await readFile(sales, "utf8"), "amount\n245\n120\n");
        assert.equal(await readFile(join(work, "标记.txt"), "utf8"), "日报保留");
      },
    );
  },
);
