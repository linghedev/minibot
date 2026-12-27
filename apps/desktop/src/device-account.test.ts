/** 用合成的团队会话验证切换帐号和退出时，读取身份不会复用旧会话。 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Session } from "electron";
import {
  currentDeviceAccount,
  pairDeviceAccount,
  removeDeviceAccount,
  shareNewDevice,
} from "./device-account.ts";

const origin = "https://team.example";
const sample = () => ({
  id: randomUUID(),
  name: "小林",
  email: "lin@example.test",
});

test("团队身份在每次请求前从分区重新读取，配对码只认原站点", async (t) => {
  const first = sample();
  const second = { ...sample(), name: "小王" };
  const code = randomBytes(32).toString("base64url");
  let account = first;
  let cookie = randomBytes(32).toString("base64url");
  let pairingOrigin = origin;
  let count = 0;
  const session = {
    cookies: {
      async get(filter: { url: string; name: string }) {
        assert.match(filter.url, /^https:\/\/team\.example\/api\//);
        assert.equal(filter.name, "minibot_session");
        return cookie ? [{ value: cookie, httpOnly: true }] : [];
      },
    },
  } as unknown as Session;
  const signal = new AbortController().signal;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    count += 1;
    assert.equal(options.redirect, "error");
    assert.equal(new Headers(options.headers).get("cookie"), "minibot_session=" + cookie);
    assert.equal(new Headers(options.headers).get("origin"), origin);
    if (url === origin + "/api/session")
      return Response.json({ state: "signedIn", member: account });
    if (url === origin + "/api/devices/pair") {
      assert.equal(options.method, "POST");
      return Response.json({ code, expiresAt: Date.now() + 5000, serverUrl: pairingOrigin });
    }
    assert.equal(options.method, "DELETE");
    assert.equal(url, origin + "/api/devices/" + second.id);
    return Response.json({ ok: true });
  });
  assert.deepEqual(await currentDeviceAccount(session, origin, signal), first);
  assert.equal(await pairDeviceAccount(session, origin, signal), code);
  pairingOrigin = "https://other.example";
  await assert.rejects(pairDeviceAccount(session, origin, signal), /配对码/);
  account = second;
  cookie = randomBytes(32).toString("base64url");
  assert.deepEqual(await currentDeviceAccount(session, origin, signal), second);
  assert.equal(await removeDeviceAccount(session, origin, second.id, signal), true);
  cookie = "";
  assert.equal(await currentDeviceAccount(session, origin, signal), undefined);
  assert.equal(count, 5);
});

test("桌面端只共享刚配对的设备，策略冲突或其他设备的回执均不算成功", async (t) => {
  const id = randomUUID();
  const signal = new AbortController().signal;
  const token = randomBytes(32).toString("base64url");
  const session = {
    cookies: { get: async () => [{ value: token, httpOnly: true }] },
  } as unknown as Session;
  const responses = [
    Response.json({ id, shared: true }),
    Response.json({ id, shared: true }, { status: 409 }),
    Response.json({ id: randomUUID(), shared: true }),
    Response.json({ id, shared: false }),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, origin + "/api/devices/" + id);
    assert.equal(options.method, "PATCH");
    assert.equal(options.redirect, "error");
    const headers = new Headers(options.headers);
    assert.equal(headers.get("cookie"), "minibot_session=" + token);
    assert.equal(headers.get("content-type"), "application/json");
    assert.deepEqual(JSON.parse(String(options.body)), {
      version: 1,
      shared: true,
      paused: false,
      enabled: ["git", "read"],
    });
    return responses.shift()!;
  });
  for (const expected of [true, false, false, false])
    assert.equal(await shareNewDevice(session, origin, id, ["git", "read"], signal), expected);
  assert.equal(fetch.mock.callCount(), 4);
});
