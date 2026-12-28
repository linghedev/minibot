/**
 * 通过执行器公开接口跑 npm 安装的真实 workerd。测试只给内存中的回调，
 * 不需要外部网络、数据库、账号或云端凭证。
 */
import assert from "node:assert/strict";
import { type ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { AppError } from "#core/errors.ts";
import type { RuntimeInput } from "./runtime.ts";
import { createWorkerdRuntime } from "./workerd.ts";

const url = "https://app.test/api/list?p=2";
const plain = 'export default {fetch() {return new Response("正常")}}';

function input(changes: Partial<RuntimeInput> = {}): RuntimeInput {
  return {
    appId: "demo",
    version: "1",
    code: plain,
    request: new Request(url),
    invoke: async () => null,
    ...changes,
  };
}

function runtimeFor(t: TestContext) {
  const runtime = createWorkerdRuntime();
  t.after(() => runtime.close());
  return runtime;
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

test("应用能收到原请求和二进制正文，身份、内部凭证和设置 Cookie 的响应头不转交", async (t) => {
  const runtime = runtimeFor(t);
  const request = new Request(url, {
    method: "PATCH",
    headers: {
      authorization: "secret",
      cookie: "session=test",
      "x-minibot-member": "forged",
      "x-minibot-ticket": "forged",
      "x-note": "note",
    },
    body: Uint8Array.of(0, 255, 128),
  });
  const res = await runtime.run(
    input({
      request,
      code: `export default {
      async fetch(req) {
        return Response.json({
          url: req.url, method: req.method, note: req.headers.get("x-note"),
          secret: ["cookie","authorization","x-minibot-member","x-minibot-ticket"].map(h => req.headers.get(h)),
          body: [...new Uint8Array(await req.arrayBuffer())],
        }, {status: 201, headers: {"set-cookie":"forged", "x-note":"done"}});
      }
    }`,
    }),
  );
  assert.equal(res.status, 201);
  assert.equal(res.headers.get("x-note"), "done");
  assert.equal(res.headers.get("set-cookie"), null);
  assert.deepEqual(await res.json(), {
    url,
    method: "PATCH",
    note: "note",
    secret: [null, null, null, null],
    body: [0, 255, 128],
  });
  const empty = await runtime.run(
    input({ code: "export default {fetch(){return new Response(null, {status:204})}}" }),
  );
  assert.equal(empty.status, 204);
  assert.equal(empty.body, null);
  const redirect = await runtime.run(
    input({
      code: 'export default {fetch(){return Response.redirect("https://app.test/moved",303)}}',
    }),
  );
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.get("location"), "https://app.test/moved");
});

test("所有绑定都用位置参数，回调的 JSON 值和空结果逐次传回应用", async (t) => {
  const runtime = runtimeFor(t);
  const expected = [
    ["DB.execute", ["SELECT 1"]],
    ["DB.batch", [["SELECT 1", { sql: "SELECT ?", args: [2] }]]],
    ["DB.execute", [{ sql: "SELECT ?", args: [42] }]],
    ["KV.get", ["k"]],
    ["KV.put", ["k", { value: 23 }]],
    ["KV.delete", ["k"]],
    ["FILES.get", ["file"]],
    ["FILES.put", ["file", "内容"]],
    ["FILES.delete", ["file"]],
    ["AUTH.currentUser", []],
    ["BOT.invoke", ["bot", "消息"]],
    ["AI.generate", [{ prompt: "生成" }]],
    ["HTTP.fetch", ["https://app.test/"]],
    ["HTTP.fetch", ["https://app.test/", { method: "POST" }]],
    ["NOTIFY.send", [{ text: "通知" }]],
  ];
  const calls: unknown[] = [];
  const res = await runtime.run(
    input({
      code: `export default {
      async fetch(req, env) {
        const values = [];
        for (const [operation, args] of ${JSON.stringify(expected)}) {
          const [name, method] = operation.split(".");
          values.push(await env[name][method](...args));
        }
        return Response.json(values);
      }
    }`,
      async invoke(operation, args) {
        calls.push([operation, args]);
        return operation === "NOTIFY.send" ? undefined : { operation, args };
      },
    }),
  );
  assert.deepEqual(calls, expected);
  assert.deepEqual(
    await res.json(),
    expected.map(([operation, args]) => (operation === "NOTIFY.send" ? null : { operation, args })),
  );
});

test("响应流开始写入后仍能用当前请求的绑定，直到整条响应读完", async (t) => {
  const runtime = runtimeFor(t);
  const res = await runtime.run(
    input({
      code: `export default {
      fetch(req,env) {
        const encoder = new TextEncoder();
        return new Response(new ReadableStream({
          start(controller) { controller.enqueue(encoder.encode("成员")); },
          async pull(controller) {
            const user = await env.AUTH.currentUser();
            controller.enqueue(encoder.encode(user.name));
            controller.close();
          }
        }));
      }
    }`,
      async invoke() {
        return { name: "小明" };
      },
    }),
  );
  assert.equal(await res.text(), "成员小明");
});

test("并发首次启动只建一个进程，同一应用各请求和版本都不共享全局变量或回调", async (t) => {
  const children: ChildProcess[] = [];
  function spawned(message: unknown) {
    children.push((message as { process: ChildProcess }).process);
  }
  subscribe("child_process", spawned);
  t.after(() => {
    unsubscribe("child_process", spawned);
  });
  const runtime = runtimeFor(t);
  assert.equal(children.length, 0);
  const code = `let last;
    export default {
      async fetch(req, env) {
        const previous = last;
        last = env;
        const user = await env.AUTH.currentUser();
        return Response.json([previous === undefined, user, await last.KV.get(user)]);
      }
    };`;
  const barrier = gate();
  let entered = 0;
  const entries = ["a", "a", "b", "c"];
  const results = await Promise.all(
    entries.map(async (appId, i) => {
      const user = "member-" + i;
      const response = await runtime.run(
        input({
          appId,
          code,
          async invoke(op, args) {
            if (op === "AUTH.currentUser") {
              if (++entered === entries.length) barrier.open();
              await barrier.wait;
              return user;
            }
            return [user, args];
          },
        }),
      );
      return response.json();
    }),
  );
  for (const [i, result] of results.entries()) {
    const user = "member-" + i;
    assert.deepEqual(result, [true, user, [user, [user]]]);
  }
  const invalid = await runtime.run(
    input({
      code: 'export default {fetch(){return new Response("data",{headers:{"x-too-long":"x".repeat(20000)}})}}',
    }),
  );
  assert.equal(invalid.status, 500);
  const next = await runtime.run(input({ appId: "a", version: "2", code: plain }));
  assert.equal(await next.text(), "正常");
  assert.equal(children.length, 1);
  assert.match(children[0]!.spawnfile, /workerd$/);
  const exited = once(children[0]!, "close");
  await runtime.close();
  await exited;
  await assert.rejects(runtime.run(input()), /执行器不可用/);
});

test("应用无法直接联网、读取宿主或绕过回调的操作和参数校验", async (t) => {
  const runtime = runtimeFor(t);
  const calls: string[] = [];
  const res = await runtime.run(
    input({
      code: `import { env as bindings } from "cloudflare:workers";
      import { connect } from "cloudflare:sockets";
      export default {
        async fetch(req, env) {
          const results = [];
          for (const action of [
            () => fetch("http://127.0.0.1:1/"),
            () => connect("127.0.0.1:1").opened,
            () => import("node:fs"),
            () => bindings.MINIBOT.invoke("unknown", []),
            () => bindings.MINIBOT.invoke("AUTH.currentUser", { appId: "other" }),
            () => env.AUTH.currentUser("other"),
          ]) {
            try { await action(); results.push("成功"); } catch (error) { results.push(error.message); }
          }
          return Response.json({results, globals: [typeof require, typeof process], keys: Object.keys(bindings)});
        }
      }`,
      async invoke(op) {
        calls.push(op);
      },
    }),
  );
  const output = (await res.json()) as { results: string[]; globals: string[]; keys: string[] };
  assert.deepEqual(output.keys, ["MINIBOT"]);
  assert.deepEqual(output.globals, ["undefined", "undefined"]);
  assert.match(output.results[0]!, /not permitted/);
  assert.match(output.results[1]!, /not permitted/);
  assert.notEqual(output.results[2], "成功");
  assert.deepEqual(output.results.slice(3), Array(3).fill("应用调用参数不合法"));
  assert.deepEqual(calls, []);
});

test("应用可捕获业务错误，内部错误和源码不泄露，失败不影响下一次调用", async (t) => {
  const runtime = runtimeFor(t);
  const response = await runtime.run(
    input({
      code: `export default {
      async fetch(req,env) {
        const errors = [];
        for (const k of ["known", "unknown"]) {
          try {await env.KV.get(k)} catch (e) {errors.push(e.message)}
        }
        return Response.json(errors);
      }
    }`,
      async invoke(_op, args) {
        if (Array.isArray(args) && args[0] === "known") throw new AppError("invalid", "键名无效");
        throw new Error("内部错误不应传递");
      },
    }),
  );
  assert.deepEqual(await response.json(), ["键名无效", "调用应用能力失败"]);
  for (const code of ["export default", "export default {fetch(){throw new Error('私有消息')}}"]) {
    const failed = await runtime.run(input({ code }));
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { error: "应用执行失败" });
  }
  assert.equal(await (await runtime.run(input())).text(), "正常");
});

test("移除应用和调用方取消都能终止等待中的请求，不影响同进程的其他应用", async (t) => {
  const runtime = runtimeFor(t);
  for (const mode of ["evict", "abort"]) {
    const started = gate();
    const finish = gate();
    const cancel = new AbortController();
    const pending = runtime.run(
      input({
        request: new Request(url, { signal: cancel.signal }),
        code: "export default {async fetch(req,env){return Response.json(await env.KV.get('key'))}}",
        async invoke() {
          started.open();
          await finish.wait;
          return "迟到的结果";
        },
      }),
    );
    await started.wait;
    if (mode === "evict") await runtime.evict!("demo");
    else cancel.abort();
    await assert.rejects(pending, mode === "evict" ? /应用已移除/ : /Abort/);
    finish.open();
    assert.equal(await (await runtime.run(input({ appId: "other" }))).text(), "正常");
  }
});

test("限制代码、请求和响应字节数以及单次请求的调用次数", async (t) => {
  const runtime = runtimeFor(t);
  await assert.rejects(
    runtime.run(input({ code: " ".repeat(2 * 1024 * 1024 + 1) })),
    /后端代码不能超过/,
  );
  const request = new Request(url, { method: "POST", body: new Uint8Array(512 * 1024 + 1) });
  await assert.rejects(runtime.run(input({ request })), /应用请求不能超过/);
  const large =
    "export default {fetch(){return new Response(new Uint8Array(2 * 1024 * 1024 + 1))}}";
  await assert.rejects(runtime.run(input({ code: large })), /应用响应不能超过/);
  let calls = 0;
  const response = await runtime.run(
    input({
      code: `export default {async fetch(req,env){
      try {for (let i=0; i<65; ++i) await env.AUTH.currentUser()} catch (e) {return new Response(e.message)}
      return new Response("未限制");
    }}`,
      async invoke() {
        calls++;
      },
    }),
  );
  assert.equal(await response.text(), "应用调用次数过多");
  assert.equal(calls, 64);
});

test("并发上限从启动前开始计算，关闭时撤销全部请求且允许重复关闭", async (t) => {
  const runtime = runtimeFor(t);
  const started = gate();
  const finish = gate();
  const code =
    "export default {async fetch(req,env){return Response.json(await env.AUTH.currentUser())}}";
  const runs = Array.from({ length: 16 }, (_, index) =>
    runtime.run(
      input({
        appId: String(index),
        code,
        async invoke() {
          started.open();
          await finish.wait;
          return null;
        },
      }),
    ),
  );
  const results = Promise.allSettled(runs);
  await assert.rejects(runtime.run(input()), /同时运行的应用请求过多/);
  await started.wait;
  await Promise.all([runtime.close(), runtime.close()]);
  finish.open();
  for (const result of await results) {
    assert.equal(result.status, "rejected");
    assert.match(result.reason.message, /执行器不可用/);
  }
});

test(
  "分派进程被同步死循环占住时，回收进程且只在新请求到来时重启",
  { timeout: 25_000 },
  async (t) => {
    const runtime = runtimeFor(t);
    const code = "export default {async fetch(req,env){await env.KV.put('key',1); for (;;) {}}}";
    let calls = 0;
    await assert.rejects(
      runtime.run(
        input({
          code,
          async invoke() {
            calls++;
          },
        }),
      ),
      /应用执行超时/,
    );
    assert.equal(await (await runtime.run(input())).text(), "正常");
    assert.equal(calls, 1);
  },
);
