/**
 * 替换分派模块，在两个私有套接字之间重放自己收到的凭证。
 * 应用本身拿不到这些请求头，必须在通道层验证领取源码的顺序与撤销凭证的时机。
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, request, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRuntimeChannel } from "./channel.ts";

test("只有本次分派可领取一次模块，未领取、伪造、过期和夹带身份的回调均无效", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mb-channel-"));
  const channel = createRuntimeChannel();
  const dispatcher = createServer();
  const runPath = join(dir, "run.sock");
  const rpcPath = join(dir, "rpc.sock");
  t.after(async () => {
    for (const server of [dispatcher, channel.server]) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await rm(dir, { force: true, recursive: true });
  });
  channel.server.listen(rpcPath);
  dispatcher.listen(runPath);
  await Promise.all([once(channel.server, "listening"), once(dispatcher, "listening")]);

  const incoming = once(dispatcher, "request");
  const calls: unknown[] = [];
  const run = channel.run(
    runPath,
    {
      appId: "app",
      version: "1",
      code: "source",
      request: new Request("https://app.test/"),
      async invoke(operation, args) {
        calls.push({ operation, args });
        return { id: "member" };
      },
    },
    new AbortController().signal,
  );
  const [message, reply] = await incoming;
  const ticket: string = message.headers.authorization;
  const call = { operation: "AUTH.currentUser", args: [] };
  async function rpc(path: string, authorization: string, value: unknown = call) {
    const req = request({
      method: "POST",
      socketPath: rpcPath,
      path,
      headers: { authorization },
      agent: false,
    });
    req.end(JSON.stringify(value));
    const [res] = await once(req, "response");
    let data = "";
    for await (const chunk of res) data += chunk;
    return { status: res.statusCode as number, body: JSON.parse(data) };
  }
  assert.equal((await rpc("/open", "fake")).status, 403);
  assert.equal((await rpc("/invoke", ticket)).status, 403);
  assert.equal((await rpc("/open", ticket)).body.code, "source");
  assert.equal((await rpc("/open", ticket)).status, 403);
  assert.equal((await rpc("/invoke", "fake")).status, 403);
  assert.equal((await rpc("/invoke", ticket, { ...call, appId: "other" })).status, 400);
  assert.deepEqual(await rpc("/invoke", ticket), { status: 200, body: { id: "member" } });
  (reply as ServerResponse).end("ok");
  assert.equal(await (await run).text(), "ok");
  assert.equal((await rpc("/invoke", ticket)).status, 403);
  assert.deepEqual(calls, [call]);
});
