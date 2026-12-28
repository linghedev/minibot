import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import { appMutations, appQueries } from "./queries.ts";

test("对话预览根据应用、用途和版本分开取页面，只有页面转发请求带应用标记", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const marker = new Headers(options.headers).get("x-minibot-app");
    calls.push([url, options.cache, marker]);
    return Response.json({ html: url });
  });
  const pages = [
    appQueries.frame("a", true, 2),
    appQueries.frame("a", false, 2),
    appQueries.frame("a", true, 3),
    appQueries.frame("b", true, 2),
  ];
  for (const page of pages) await client.fetchQuery(page);
  assert.equal(client.getQueryCache().getAll().length, pages.length);
  const params = { id: "a" };
  const body = {
    version: 2,
    request: { method: "GET" as const, path: "/api/notes", headers: {}, body: null },
  };
  await api("POST /api/apps/:id/preview/request", { params, body });
  await api("POST /api/apps/:id/request", { params, body });
  await api("POST /api/apps/:id/publish", { params, body: {} });
  assert.deepEqual(calls, [
    ["/api/apps/a/frame?mode=preview&version=2", "no-store", null],
    ["/api/apps/a/frame?mode=live&version=2", "no-store", null],
    ["/api/apps/a/frame?mode=preview&version=3", "no-store", null],
    ["/api/apps/b/frame?mode=preview&version=2", "no-store", null],
    ["/api/apps/a/preview/request", undefined, "1"],
    ["/api/apps/a/request", undefined, "1"],
    ["/api/apps/a/publish", undefined, null],
  ]);
});

test("发布和回退提交核对过的版本，发布失败不改当前版本，删除后列表移除应用", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const paths: unknown[] = [];
  const settings = { defaultBackend: "local", backends: [] };
  let version = 1;
  t.mock.method(globalThis, "fetch", async (path: string, options: RequestInit) => {
    const body = typeof options.body === "string" ? JSON.parse(options.body) : null;
    const app = { id: "a", activeVersion: version };
    paths.push([options.method, path, body]);
    if (path === "/api/apps") return Response.json({ apps: [app], settings });
    if (path === "/api/apps/hosting") return Response.json({ ...settings, ...body });
    if (path === "/api/apps/a/runtime")
      return Response.json({ ...app, backend: body.to, storageBackend: body.from });
    if (options.method === "DELETE") return Response.json({ ok: true });
    if (body.version === 4) return Response.json({ error: "草稿版本已变化" }, { status: 409 });
    version = body.version;
    return Response.json({ ...app, activeVersion: version });
  });
  const actions = appMutations(client);
  const list = appQueries.list();
  const key = appQueries.detail("a").queryKey;
  await client.fetchQuery(list);
  await actions.configure({ defaultBackend: "cloudflare" });
  assert.equal(client.getQueryData(list.queryKey)?.settings.defaultBackend, "cloudflare");
  await actions.publish("a", 3);
  assert.equal(client.getQueryData(key)?.activeVersion, 3);
  await assert.rejects(actions.publish("a", 4), /草稿版本已变化/);
  assert.equal(client.getQueryData(key)?.activeVersion, 3);
  await actions.rollback("a", 1);
  assert.equal(client.getQueryData(key)?.activeVersion, 1);
  const change = { from: "local", to: "cloudflare", activeVersion: 1, previewVersion: null };
  await actions.switchRuntime("a", change);
  assert.equal(client.getQueryData(key)?.backend, "cloudflare");
  assert.equal(client.getQueryData(key)?.storageBackend, "local");
  await actions.remove("a");
  assert.deepEqual(client.getQueryData(list.queryKey)?.apps, []);
  assert.deepEqual(paths, [
    ["GET", "/api/apps", null],
    ["PATCH", "/api/apps/hosting", { defaultBackend: "cloudflare" }],
    ["POST", "/api/apps/a/publish", { version: 3 }],
    ["POST", "/api/apps/a/publish", { version: 4 }],
    ["POST", "/api/apps/a/rollback", { version: 1 }],
    ["PATCH", "/api/apps/a/runtime", change],
    ["DELETE", "/api/apps/a", null],
  ]);
});

test("修改授权和停用时只提交各自的字段", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const paths: unknown[] = [];
  const draft = { name: "清单", slug: "tasks", backend: "other" };
  const grant = { permissions: { ai: true, bots: ["b"], notify: false, origins: [] } };
  const id = "a";
  let app = { ...draft, id, previewVersion: 1, enabled: true };
  t.mock.method(globalThis, "fetch", async (path: string, options: RequestInit) => {
    const body = typeof options.body === "string" ? JSON.parse(options.body) : null;
    paths.push([options.method, path, body]);
    if (options.method === "PATCH") app = { ...app, ...body };
    return Response.json(app);
  });
  const actions = appMutations(client);
  const detail = appQueries.detail(id);
  assert.equal((await client.fetchQuery(detail)).previewVersion, 1);
  await actions.update(id, grant);
  await actions.update(id, { enabled: false });
  assert.deepEqual(client.getQueryData(detail.queryKey)?.permissions, grant.permissions);
  assert.equal(client.getQueryData(detail.queryKey)?.enabled, false);
  assert.deepEqual(paths, [
    ["GET", "/api/apps/a", null],
    ["PATCH", "/api/apps/a", grant],
    ["PATCH", "/api/apps/a", { enabled: false }],
  ]);
});

test("侧栏只取本人置顶的名称，置顶失败不改变缓存，成功后重新读取", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const pins = appQueries.pins();
  const items = [{ id: "a", name: "待办" }];
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    requests.push([url, options.method, options.cache, options.body]);
    if (options.method === "GET") return Response.json(items);
    if (url === "/api/apps/b/pin") return Response.json({ error: "无权访问" }, { status: 404 });
    return Response.json({ ok: true });
  });
  const actions = appMutations(client);
  assert.deepEqual(await client.fetchQuery(pins), items);
  await assert.rejects(actions.pin("b", true), /无权访问/);
  assert.equal(client.getQueryState(pins.queryKey)?.isInvalidated, false);
  await actions.pin("a", false);
  assert.equal(client.getQueryState(pins.queryKey)?.isInvalidated, true);
  assert.deepEqual(requests, [
    ["/api/apps/pins", "GET", "no-store", undefined],
    ["/api/apps/b/pin", "PATCH", undefined, JSON.stringify({ pinned: true })],
    ["/api/apps/a/pin", "PATCH", undefined, JSON.stringify({ pinned: false })],
  ]);
});
