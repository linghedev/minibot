import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRequest, SessionState } from "@minibot/protocol/api";
import { QueryClient } from "@tanstack/react-query";
import { accountQueries } from "#lib/account/queries.ts";
import { clearDeviceQueries, decideDeviceRequest, deviceChange, deviceQueries } from "./queries.ts";

const sessionKey = accountQueries.session().queryKey;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function signIn(client: QueryClient, id: string) {
  client.setQueryData<SessionState>(sessionKey, {
    state: "signedIn",
    member: { id, name: id, email: `${id}@example.org` },
  });
}

test("确认只提交版本和决定，完成后移除当前账号的待确认详情", async (t) => {
  const client = new QueryClient();
  signIn(client, "owner");
  const request = { id: "approval", version: "e".repeat(64) } as DeviceRequest;
  client.setQueryData(deviceQueries.requests("owner").queryKey, [request]);
  client.setQueryData(deviceQueries.requests("another").queryKey, [{ ...request, id: "other" }]);
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/device-requests/approval/decision");
    assert.equal(init.method, "POST");
    assert.equal(init.cache, "no-store");
    assert.equal(init.signal, controller.signal);
    assert.deepEqual(JSON.parse(String(init.body)), {
      version: request.version,
      decision: "allow",
    });
    return Response.json({ ok: true });
  });

  await decideDeviceRequest(
    client,
    { memberId: "owner", generation: 1, signal: controller.signal },
    request,
    "allow",
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(client.getQueryData(deviceQueries.requests("owner").queryKey), []);
  assert.deepEqual(client.getQueryData(deviceQueries.requests("another").queryKey), [
    { ...request, id: "other" },
  ]);
});

test("清掉私有数据时取消请求，断线前发出的响应不能重新填回缓存", async (t) => {
  const client = new QueryClient();
  signIn(client, "owner");
  const network = deferred<Response>();
  const started = deferred<AbortSignal>();
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal);
    started.resolve(init.signal);
    return network.promise;
  });
  client.setQueryData(deviceQueries.list("owner").queryKey, []);
  const existing = client.fetchQuery(deviceQueries.requests("owner"));
  const stopped = assert.rejects(existing);
  const signal = await started.promise;

  clearDeviceQueries(client);
  signIn(client, "another");
  network.resolve(Response.json([{ id: "approval", target: "/private/file" }]));
  await stopped;

  assert.equal(signal.aborted, true);
  assert.equal(client.getQueryData(deviceQueries.requests("owner").queryKey), undefined);
  assert.equal(client.getQueryData(deviceQueries.requests("another").queryKey), undefined);
  assert.equal(client.getQueryData(deviceQueries.list("owner").queryKey), undefined);
  assert.equal(client.getQueryData(sessionKey)?.state, "signedIn");
});

test("切换账号后丢弃旧账号正在生成的配对码，不能用旧连接再次操作", async () => {
  const client = new QueryClient();
  signIn(client, "owner");
  const controller = new AbortController();
  const connection = { memberId: "owner", generation: 1, signal: controller.signal };
  const pairing = deferred<{ code: string }>();
  const result = deviceChange(client, connection, () => pairing.promise);
  signIn(client, "another");
  pairing.resolve({ code: "private-code" });
  await assert.rejects(result, /登录状态或连接已变化/);
  await assert.rejects(
    deviceChange(client, connection, () => {
      assert.fail("过期连接不应该发出请求");
    }),
  );
});
