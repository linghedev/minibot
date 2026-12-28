/**
 * 用本地 workerd 载入实际网关，R2 换成内存桶，禁止网络和 Turso 连接。
 * 服务端只把 WSS 的传输替换成私有 Unix 套接字，挑战签名、动态加载和 RPC 都经过真实代码。
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import type { HostedApp, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { starterProject } from "#testing/app-project.ts";
import { testClient } from "#testing/client.ts";
import { useTestDatabase, skipWithoutDatabase } from "#testing/database.ts";
import { createLocalStorage } from "#features/apps/storage/local.ts";
import { createWorkerdRuntime } from "#features/apps/runtime/workerd.ts";
import { AppError } from "#core/errors.ts";
import { createCloudflareBackend } from "./backend.ts";

const url = "https://gateway.invalid";
const token = randomBytes(32).toString("hex");

const fixture = `
import gateway from "./worker.mjs";
const bucket = new Map();
const STORE = {
  async get(key) { return bucket.has(key) ? new Response(bucket.get(key)) : null; },
  async put(key, body, opts) {
    if (!opts?.onlyIf || !bucket.has(key)) bucket.set(key, body);
  },
  async list({prefix}) {
    return {objects: [...bucket.keys()].filter(key => key.startsWith(prefix)).map(key => ({key}))};
  },
  async delete(keys) {
    for (const key of Array.isArray(keys) ? keys : [keys]) bucket.delete(key);
  },
};
export default {
  fetch(request, env) {
    return gateway.fetch(request, { ...env, STORE });
  }
};
`;

async function localGateway(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "mb-cf-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const template = new URL("../../../../../../deploy/apps-cloudflare/", import.meta.url);
  const files = ["worker.mjs", "channel.mjs", "runtime.mjs", "storage.mjs"];
  for (const file of files) await copyFile(new URL(file, template), join(dir, file));
  await writeFile(join(dir, "fixture.js"), fixture);
  await writeFile(
    join(dir, "stub.js"),
    'export function createClient() { throw new Error("测试禁止外部连接"); }',
  );
  const modules = files
    .map((file) => '(name = "' + file + '", esModule = embed "' + file + '")')
    .join(",");
  await writeFile(
    join(dir, "main.capnp"),
    `
    using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (
      services = [
        (name = "internet", network = (allow = [])),
        (name = "gateway", worker = (
          compatibilityDate = "2026-12-01",
          modules = [
            (name = "fixture.js", esModule = embed "fixture.js"),
            (name = "@tursodatabase/serverless/compat", esModule = embed "stub.js"),
            ${modules}
          ],
          bindings = [
            (name = "MINIBOT_TOKEN", text = "${token}"),
            (name = "LOADER", workerLoader = (limits = (memoryMb = 64)))
          ]
        ))
      ],
      sockets = [(name = "web", address = "unix:cf.sock", http = (), service = "gateway")]
    );`,
  );
  const binary: string = createRequire(import.meta.url)("workerd").default;
  const child = spawn(binary, ["serve", "--experimental", "--control-fd=3", "main.capnp"], {
    cwd: dir,
    env: {},
    stdio: ["ignore", "ignore", "pipe", "pipe"],
  });
  const ended = once(child, "close");
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await ended;
  });
  let diagnostics = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    diagnostics += chunk.toString();
  });
  await Promise.race([
    once(child.stdio[3]!, "data", { signal: AbortSignal.timeout(8000) }),
    ended.then(() => {
      throw new Error("测试网关未启动 " + diagnostics);
    }),
  ]);
  const connect = (endpoint: URL, clientNonce: string) => {
    assert.equal(endpoint.href, "wss://gateway.invalid/v1/apps");
    return new WebSocket("ws+unix://" + join(dir, "cf.sock") + ":" + endpoint.pathname, {
      headers: { "x-minibot-nonce": clientNonce },
      perMessageDeflate: false,
    });
  };
  const cloud = createCloudflareBackend({ url, token }, connect);
  t.after(() => cloud.runtime.close());
  t.after(() => cloud.storage.close());
  return { ...cloud, connect };
}

describe("本地和网关间切换", { skip: skipWithoutDatabase }, () => {
  const database = useTestDatabase();
  test("切换执行器后预览和正式版本共用新环境，各自使用原来的 Turso 库", async (t) => {
    const cloud = await localGateway(t);
    const root = await mkdtemp(join(tmpdir(), "mb-app-switch-"));
    const deps = await testDeps(database.db, {
      hosting: {
        providers: [
          {
            id: "local",
            name: "本地运行",
            open: () => ({ runtime: createWorkerdRuntime(), storage: createLocalStorage(root) }),
          },
          { id: "cloudflare", name: "Cloudflare", open: () => cloud },
        ],
      },
    });
    t.after(async () => {
      await deps.apps.close();
      await rm(root, { recursive: true, force: true });
    });
    const web = testClient(deps.http);
    const user = (
      await web.post<SignedIn>("/api/setup", {
        name: "小林",
        email: "switch@example.test",
        password: "switch runtimes",
      })
    ).body.member;
    const { id } = await deps.apps.create(
      user,
      { slug: "test", name: "测试" },
      starterProject("测试"),
    );
    const base = "/api/apps/" + id;
    const move = (
      from: string,
      to: string,
      activeVersion: number | null,
      previewVersion: number | null,
    ) => web.patch<HostedApp>(base + "/runtime", { from, to, activeVersion, previewVersion });
    async function run(preview: boolean, title?: string) {
      const result = await deps.apps.run(
        user,
        id,
        preview,
        new Request(
          "https://app.invalid/api/tasks",
          title
            ? {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ title }),
              }
            : {},
        ),
      );
      assert.equal(result.status, 200);
      return ((await result.json()) as { title: string }[]).map((item) => item.title);
    }
    assert.deepEqual(await run(true, "草稿"), ["草稿"]);
    assert.equal((await move("local", "cloudflare", 1, null)).status, 409);
    const changed = await move("local", "cloudflare", null, 1);
    assert.equal(changed.status, 200);
    assert.equal(changed.body.backend, "cloudflare");
    assert.equal(changed.body.storageBackend, "local");
    assert.deepEqual(await run(true), ["草稿"]);
    assert.equal((await web.post(base + "/publish", { version: 1 })).status, 200);
    assert.deepEqual(await run(false), []);
    assert.deepEqual(await run(false, "云端写入"), ["云端写入"]);
    assert.equal((await move("cloudflare", "local", 1, null)).status, 200);
    assert.deepEqual(await run(false, "本地写入"), ["本地写入", "云端写入"]);
    assert.equal((await move("local", "cloudflare", 1, null)).status, 200);
    assert.deepEqual(await run(false), ["本地写入", "云端写入"]);
    assert.equal((await web.delete(base)).status, 200);
  });
});

test("网关拒绝明文、带凭证的地址和过短的配对密钥", () => {
  for (const invalid of [
    "http://localhost",
    "https://a:b@host",
    url + "?token=123",
    url + "#x",
    url + "/path",
  ])
    assert.throws(() => createCloudflareBackend({ url: invalid, token }), /HTTPS/);
  assert.throws(() => createCloudflareBackend({ url, token: "weak" }), /32 个字符/);
});

test(
  "云端应用通过单次连接回调，隔离用户、应用和版本，关闭后不可再用",
  { timeout: 25000 },
  async (t) => {
    const cloud = await localGateway(t);
    const release = {
      appId: "first",
      version: "1",
      code: `
      let seen = 0;
      export default {
        async fetch(request, env) {
          const data = await request.text();
          const [user, stored] = await Promise.all([env.AUTH.currentUser(), env.KV.get("name")]);
          let denied = false;
          try { await fetch("https://example.invalid/"); } catch { denied = true; }
          return Response.json({ user, stored, seen: ++seen, data, denied, headers: [...request.headers] }, {
            status: 201, headers: { "set-cookie": "bad=1", "x-minibot-secret": "hidden" },
          });
        }
      };
    `,
    };
    const wrong = createCloudflareBackend({ url, token: "z".repeat(64) }, cloud.connect);
    await assert.rejects(wrong.prepare(release), /凭证无效/);
    await wrong.runtime.close();
    await wrong.storage.close();
    await Promise.all([cloud.prepare(release), cloud.prepare(release)]);
    await cloud.storage.invoke("first", "KV.put", ["name", { value: "甲" }]);
    await cloud.storage.invoke("second", "KV.put", ["name", { value: "乙" }]);
    const run = async (member: string) => {
      const response = await cloud.runtime.run({
        ...release,
        cacheScope: member,
        request: new Request("https://test.invalid/api", {
          method: "POST",
          body: "请求内容",
          headers: {
            authorization: "forbidden",
            cookie: "forbidden",
            "x-minibot-account": "forbidden",
          },
        }),
        invoke: async (op, args) =>
          op === "AUTH.currentUser" ? member : cloud.storage.invoke("first", op, args),
      });
      assert.equal(response.status, 201);
      assert(!response.headers.has("set-cookie"));
      assert(!response.headers.has("x-minibot-secret"));
      const json = await response.json();
      assert.equal(json.user, member);
      assert.equal(json.data, "请求内容");
      assert.equal(json.denied, true);
      assert.deepEqual(json.stored, { value: "甲" });
      assert(!JSON.stringify(json.headers).includes("forbidden"));
      return json.seen;
    };
    assert.equal(await run("alice"), 1);
    assert.equal(await run("bob"), 1);
    assert.equal(await run(""), 1);
    assert.equal(await run(""), 1);
    const modified = await cloud.runtime.run({
      ...release,
      version: "2",
      code: 'export default {fetch() {return new Response("新版")}}',
      request: new Request("https://test.invalid/api"),
      invoke: async () => null,
    });
    assert.equal(await modified.text(), "新版");
    await assert.rejects(
      cloud.storage.invoke("first", "DB.execute", ["ATTACH 'a' AS b"]),
      /应用 SQL/,
    );
    await assert.rejects(cloud.storage.invoke("../other", "KV.get", ["name"]), /编号/);
    await cloud.undeploy("first");
    assert.deepEqual(await cloud.storage.invoke("first", "KV.get", ["name"]), { value: "甲" });
    assert.equal(await run("bob"), 1);
    await cloud.storage.remove("first");
    assert.equal(await cloud.storage.invoke("first", "KV.get", ["name"]), null);
    assert.deepEqual(await cloud.storage.invoke("second", "KV.get", ["name"]), { value: "乙" });
    await cloud.runtime.close();
    await assert.rejects(cloud.prepare(release), /网关不可用/);
  },
);

test(
  "云端能力只对当前请求有效，应用报错不会泄露源码，移除时中止等待",
  { timeout: 25000 },
  async (t) => {
    const { runtime } = await localGateway(t);
    const release = {
      appId: "isolated",
      version: "1",
      request: new Request("https://test.invalid/api"),
    };
    const malformed = await runtime.run({
      ...release,
      code: `export default {async fetch(request,env){
      const result=[];
      for (const action of [()=>env.AUTH.currentUser(1),()=>env.KV.get("unknown"),()=>env.KV.get("denied")]){
        try { await action() }catch(error){ result.push(error.message); }
      }
      return Response.json(result);
    }}`,
      invoke: async (_operation, args) => {
        if (Array.isArray(args) && args[0] === "denied")
          throw new AppError("invalid", "权限已撤销");
        throw new Error("内部信息不能发给应用");
      },
    });
    assert.deepEqual(await malformed.json(), [
      "应用调用参数不合法",
      "调用应用能力失败",
      "权限已撤销",
    ]);
    const failure = await runtime.run({
      ...release,
      code: 'export default {fetch(){throw new Error("私有内容")}}',
      invoke: async () => null,
    });
    assert.equal(failure.status, 500);
    assert.deepEqual(await failure.json(), { error: "应用执行失败" });
    let started!: () => void;
    let stopped!: () => void;
    const invoked = new Promise<void>((resolve) => {
      started = resolve;
    });
    const ended = new Promise<void>((resolve) => {
      stopped = resolve;
    });
    const call = runtime.run({
      ...release,
      code: "export default {async fetch(req,env){return Response.json(await env.AUTH.currentUser())}}",
      invoke: async () => {
        started();
        await ended;
        return "不再使用";
      },
    });
    const rejected = assert.rejects(call, /网关不可用/);
    await invoked;
    try {
      await runtime.evict?.(release.appId);
      await rejected;
    } finally {
      stopped();
    }
  },
);
