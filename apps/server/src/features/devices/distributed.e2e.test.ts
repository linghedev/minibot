/**
 * 同一个真实工作环境依次使用两台已配对的设备。三个 Runner 只接触临时目录和本地测试服务，
 * 使用模拟模型核对设备列表、实际传入工作区的内容和 Git 工具结果。
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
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
  DeviceRequest,
  Invite,
  MessagePage,
  TaskDeviceTarget,
} from "@minibot/protocol/api";
import { createModels } from "#core/llm/llm.ts";
import { mountSockets } from "#core/ws/sockets.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { useTestDatabase, skipWithoutDatabase } from "#testing/database.ts";
import { FakeSocket, TEST_HOST_KEY } from "#testing/runner.ts";

const cli = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));
const git = [
  "/Library/Developer/CommandLineTools/usr/bin/git",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
].find((path) => existsSync(path));
const supported = process.platform === "darwin" && !!process.getuid?.();
const skip =
  skipWithoutDatabase ||
  (!supported && "需要非 root 的 macOS 系统隔离") ||
  (!git && "需要系统 Git");
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
const say = (text: string) => fauxAssistantMessage(fauxText(text));

async function stop(process: ChildProcess) {
  if (process.exitCode !== null || process.signalCode !== null) return;
  const end = once(process, "exit");
  process.kill("SIGTERM");
  const timer = setTimeout(() => process.kill("SIGKILL"), 3000);
  try {
    await end;
  } finally {
    clearTimeout(timer);
  }
}

describe("多台设备端到端", { skip }, () => {
  const database = useTestDatabase();
  test(
    "成员先指定一台查询，再让同一 Bot 从两台电脑分别读取文件和 Git 状态",
    { timeout: 90_000 },
    async (t) => {
      const home = await mkdtemp(join(await realpath(tmpdir()), "minibot-distributed-"));
      const workspace = join(home, "workspace");
      const models = await createModels(join(home, "models"));
      const faux = fauxProvider({
        provider: "faux",
        models: [{ id: "sample", contextWindow: 100000 }],
      });
      models.registerNativeProvider(faux.provider);
      const app = await testDeps(database.db, { models });
      const server = serve({ fetch: app.http.fetch, hostname: "127.0.0.1", port: 0 });
      await once(server, "listening");
      const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
      const sockets = mountSockets(server, app);
      const processes: ChildProcess[] = [];
      t.after(async () => {
        await app.devices.shutdown();
        await Promise.all(processes.map(stop));
        sockets.close();
        server.close();
        await app.runs.settled();
        await app.persist.settled();
        await rm(home, { recursive: true, force: true });
      });
      const output: string[] = [];
      function launch(args: string[], env: Record<string, string>) {
        const child = spawn(process.execPath, [cli, "runner", ...args], {
          env: { HOME: home, PATH: process.env.PATH, ...env },
        });
        for (const channel of [child.stdout, child.stderr])
          channel.on("data", (chunk) => output.push(String(chunk)));
        processes.push(child);
        return child;
      }
      async function wait(ready: () => Promise<boolean> | boolean) {
        const limit = Date.now() + 20000;
        while (!(await ready())) {
          if (
            Date.now() >= limit ||
            processes.some((child) => child.exitCode !== null || child.signalCode !== null)
          )
            assert.fail("等待 Runner 超时或进程已结束 " + output.join("").slice(-1500));
          await delay(20);
        }
      }
      const client = () =>
        testClient({ request: (path, init) => app.http.request(origin + path, init) });
      const web = client();
      const setup = await web.post("/api/setup", {
        name: "林",
        email: "lin@example.com",
        password: "example-password",
      });
      assert.equal(setup.status, 200);
      const peer = client();
      const invite = await web.post<Invite>("/api/invites");
      const joined = await peer.post("/api/invites/" + invite.body.token + "/accept", {
        name: "周",
        email: "zhou@example.com",
        password: "example-password",
      });
      assert.equal(joined.status, 200);
      const observer = new FakeSocket();
      t.after(() => observer.close());
      const session = await app.authenticate(joined.setCookie[0]!.split(";")[0]!);
      assert.ok(session);
      app.events.attach(observer.asWebSocket(), session);
      launch(["--server", origin, "--name", "主机", "--host"], {
        MINIBOT_HOME: workspace,
        MINIBOT_HOST_KEY: TEST_HOST_KEY,
      });
      await wait(() => app.hub.machines().length === 1);
      await app.persist.settled();
      const bot = (await web.post<Bot>("/api/bots", { name: "执行者", model: "faux/sample" })).body;
      const path = "/api/chats/" + bot.chatId + "/messages";
      const chat = async () => (await web.get<MessagePage>(path)).body.messages;
      const devices = async () => (await web.get<Device[]>("/api/devices")).body;
      const requests = async () => (await web.get<DeviceRequest[]>("/api/device-requests")).body;
      async function pair(name: string, allow: string) {
        const root = join(home, name);
        const state = root + "-identity";
        await mkdir(root, { mode: 0o700 });
        const { code } = (await web.post<DevicePairing>("/api/devices/pair")).body;
        const child = launch(
          ["device", "--server", origin, "--name", name, "--root", root, "--allow", allow],
          {
            MINIBOT_DEVICE_HOME: state,
          },
        );
        child.stdin.end(code + "\nyes\n");
        await wait(async () => (await devices()).some((item) => item.online && item.name === name));
        const device = (await devices()).find((item) => item.name === name)!;
        return { id: device.id, name, state, root };
      }

      const sales = await pair("销售资料设备", "read,disk");
      const repo = await pair("仓库设备", "git,disk");
      const salesRead: TaskDeviceTarget = { deviceId: sales.id, capabilities: ["read"] };
      const repoGit: TaskDeviceTarget = { deviceId: repo.id, capabilities: ["git"] };
      const filename = "订单.csv";
      const marker = "order-7394";
      const pendingFile = "pending-delivery-2718.md";
      await writeFile(join(sales.root, filename), marker, { mode: 0o600 });
      execFileSync(git!, ["init", "--quiet", "--template=", "--initial-branch=main", repo.root], {
        env: { HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      });
      await writeFile(join(repo.root, pendingFile), "未提交", { mode: 0o600 });
      const seen: string[] = [];
      faux.setResponses([
        () => call("device", { action: "list" }),
        ({ messages }) => {
          seen.push(JSON.stringify(messages.at(-1)));
          return say("已检查可用设备");
        },
        () => call("device", { action: "list" }),
        ({ messages }) => {
          seen.push(JSON.stringify(messages.at(-1)));
          return call("device", { action: "read", deviceId: sales.id, path: filename });
        },
        ({ messages }) => {
          const delivered = JSON.stringify(messages.at(-1)).match(
            /\/[^\s：]+\/device\/[a-f0-9-]+\/订单\.csv/u,
          )?.[0];
          return delivered ? call("read", { path: delivered }) : say("未收到文件");
        },
        ({ messages }) => {
          seen.push(JSON.stringify(messages.at(-1)));
          return call("bash", { command: "cat */*/*.csv; grep -r order- ." });
        },
        ({ messages }) => {
          seen.push(JSON.stringify(messages.at(-1)));
          return call("device", { action: "git", op: "status", cwd: ".", deviceId: repo.id });
        },
        ({ messages }) => {
          seen.push(JSON.stringify(messages.at(-1)));
          return say("已完成核对");
        },
      ]);
      assert.equal(
        (await web.post(path, { text: "可用的电脑", deviceTargets: [repoGit] })).status,
        200,
      );
      await wait(() => !app.hub.running().length);
      await app.runs.settled();
      assert.ok(seen[0]?.includes(repo.id) && !seen[0].includes(sales.id));
      assert.equal(
        (await web.post(path, { text: "核对销售记录与仓库", deviceTargets: [salesRead, repoGit] }))
          .status,
        200,
      );
      for (const [device, action] of [
        [sales, "read"],
        [repo, "git"],
      ] as const) {
        await wait(async () => (await requests()).length > 0 || !app.hub.running().length);
        const [request] = await requests();
        assert.ok(request, JSON.stringify([seen, (await chat()).at(-1), output]));
        assert.equal(request.deviceId, device.id);
        assert.equal(request.operation.action, action);
        const allowed = await web.post("/api/device-requests/" + request.id + "/decision", {
          decision: "allow",
          version: request.version,
        });
        assert.equal(allowed.status, 200);
      }
      await wait(() => !app.hub.running().length);
      await app.runs.settled();
      assert.ok(seen[1]?.includes(repo.id) && seen[1].includes(sales.id));
      for (const list of seen.slice(0, 2)) assert.doesNotMatch(list, /disk/);
      assert.ok(seen[2]?.includes(marker));
      assert.match(seen[3]!, /"toolName":"bash"/);
      assert.doesNotMatch(seen[3]!, /订单\.csv|order-7394/);
      assert.ok(seen[4]?.includes(pendingFile), seen[4]);
      const shared = await peer.get<MessagePage>(path);
      assert.equal(shared.status, 200);
      const found = await peer.get("/api/chats/search?q=" + marker);
      assert.equal(found.status, 200);
      assert.ok(!JSON.stringify(found.body).includes(marker));
      const transcript = await readFile(
        join(workspace, "bots", bot.id, "sessions", bot.chatId + ".jsonl"),
        "utf8",
      );
      const records = {
        本人历史: JSON.stringify(await chat()),
        同事历史: JSON.stringify(shared.body.messages),
        同事实时事件: JSON.stringify(observer.sent),
        工作环境会话: transcript,
      };
      const leaks: string[] = [];
      for (const [location, record] of Object.entries(records)) {
        assert.match(record, /已完成核对/, location);
        for (const privateField of [
          sales.id,
          sales.name,
          repo.id,
          repo.name,
          filename,
          marker,
          pendingFile,
        ])
          if (record.includes(privateField)) leaks.push(location + "包含" + privateField);
      }
      assert.deepEqual(leaks, []);
      for (const device of [sales, repo]) {
        const receipts = (await readdir(device.state)).filter((name) =>
          name.startsWith("receipt-"),
        );
        assert.equal(receipts.length, 1);
        const receipt = await readFile(join(device.state, receipts[0]!), "utf8");
        for (const secret of [marker, pendingFile]) assert.ok(!receipt.includes(secret));
      }
    },
  );
});
