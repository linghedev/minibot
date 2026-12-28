/**
 * 使用真实的 HTTP 装配、PostgreSQL、Turso 与 workerd。只替换 Runner 与模型，
 * 核对应用版本、成员权限、Bot 业务调用和浏览器请求在不同入口的一致性。
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import type { AppArgs, AppProject } from "@minibot/protocol";
import type { AppsOverview, Bot, HostedApp, Invite, SignedIn } from "@minibot/protocol/api";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

const owner = { name: "创建者", email: "owner@example.test", password: "only for tests" };
const next = { name: "同事", email: "next@example.test", password: "only for tests" };

async function ask(
  deps: TestDeps,
  path: string,
  cookie: string,
  version: number,
  route: string,
  params?: object,
  origin?: string,
) {
  const response = await deps.http.request(path, {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/json",
      "x-minibot-app": "1",
      ...(origin && { origin }),
    },
    body: JSON.stringify({
      version,
      request: {
        method: params ? "POST" : "GET",
        path: route,
        headers: { "content-type": "application/json" },
        body: params ? Buffer.from(JSON.stringify(params)).toString("base64") : null,
      },
    }),
  });
  const result = (await response.json()) as { body: string | null; status: number; error?: string };
  if (!response.ok) return { status: response.status, data: result.error };
  return {
    status: result.status,
    data: result.body ? JSON.parse(Buffer.from(result.body, "base64").toString()) : null,
  };
}

describe("应用管理与运行契约", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("从对话生成预览，网页发布和授权，Bot 复用数据，代码回退保留正式记录", async (context) => {
    const root = await mkdtemp(join(tmpdir(), "mb-app-contract-"));
    const deps = await testDeps(t.db, { hosting: { root } });
    context.after(async () => {
      await deps.apps.close();
      await rm(root, { recursive: true, force: true });
    });
    const web = testClient(deps.http),
      guest = testClient(deps.http);
    const host = await joinRunner(deps.hub);
    const signed = await web.post<SignedIn>("/api/setup", owner);
    const cookie = signed.setCookie[0]!.split(";")[0]!;
    const { token } = (await web.post<Invite>("/api/invites")).body;
    const other = await guest.post<SignedIn>("/api/invites/" + token + "/accept", next);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    await deps.persist.settled();
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    const send = await web.post("/api/chats/" + bot.chatId + "/messages", {
      text: "做一个任务应用",
    });
    assert.equal(send.status, 200);
    const work = host.sent.find((m) => m.type === "job");
    assert.equal(work.apps, true);
    let counter = 0;
    async function call(args: AppArgs, expected = true) {
      const callId = "app" + ++counter;
      host.receive({ type: "call", jobId: work.jobId, callId, tool: "app", args });
      const start = Date.now();
      for (;;) {
        const result = host.sent.find((m) => m.type === "result" && m.callId === callId);
        if (result) {
          assert.equal(result.ok, expected, result.error ?? result.content);
          return String(result.ok ? result.content : result.error);
        }
        if (Date.now() - start > 30000) throw new Error("等待应用工具超时");
        await pause(10);
      }
    }
    await deps.http.request("/api/session", {
      headers: { cookie, host: "team.example.test", "x-forwarded-proto": "https" },
    });
    await deps.http.request("/api/session", {
      headers: { cookie: other.setCookie[0]!.split(";")[0]!, host: "localhost:8080" },
    });
    const info = JSON.parse(
      await call({ action: "create", name: "清单", slug: "tasks" }),
    ) as HostedApp;
    const id = info.id,
      base = "/api/apps/" + id;
    assert.equal(info.previewVersion, 1);
    assert.equal(info.previewUrl, "https://team.example.test" + base + "/preview");
    assert.equal(info.activeVersion, undefined);
    assert.equal((await guest.get(base)).status, 404);
    assert.equal((await web.get(base + "/open")).status, 404);
    const page = await deps.http.request(base + "/preview", { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /sandbox="allow-scripts allow-forms"/);
    assert.equal((await guest.get(base + "/preview")).status, 404);
    const trial = await call({
      action: "invoke",
      id,
      tool: "add",
      preview: true,
      input: { title: "试用记录" },
    });
    assert.match(trial, /试用记录/);
    assert.equal((await web.post(base + "/publish", { version: 1 })).status, 200);
    assert.equal((await web.get(base + "/preview")).status, 404);
    assert.equal(await call({ action: "invoke", id, tool: "list" }), "[]");
    assert.equal(
      (await ask(deps, base + "/request", cookie, 1, "/api/tasks", { title: "上线后新增" })).status,
      200,
    );
    assert.match(await call({ action: "invoke", id, tool: "list" }), /上线后新增/);
    await call({ action: "invoke", id, tool: "missing" }, false);
    assert.equal(
      (await ask(deps, base + "/request", cookie, 1, "/api/../_tools/list")).status,
      400,
    );
    const accessible = await guest.get<HostedApp>(base);
    assert.equal(accessible.status, 200);
    assert.equal(accessible.body.canManage, false);
    assert.deepEqual(accessible.body.logs, []);
    assert.equal((await guest.delete(base)).status, 404);
    assert.equal((await guest.patch(base, { enabled: false })).status, 404);
    assert.equal(
      (
        await guest.patch(base + "/runtime", {
          from: "local",
          to: "cloudflare",
          activeVersion: 1,
          previewVersion: null,
        })
      ).status,
      404,
    );
    assert.equal((await web.patch(base, { access: "private" })).status, 200);
    assert.equal((await guest.get(base)).status, 404);
    assert.equal(
      (await web.patch(base, { access: "members", memberIds: [other.body.member.id] })).status,
      200,
    );
    assert.equal((await guest.get(base)).status, 200);
    const original = JSON.parse(await call({ action: "read", id })) as AppProject;
    assert.ok(original.files.some((f) => f.path === "server.ts"));
    const files = original.files.map((f) =>
      f.path !== "server.ts"
        ? f
        : {
            path: f.path,
            content: f.content.replace(
              "export default app;",
              'app.get("/api/user",async c=>c.json(await c.env.AUTH.currentUser())); export default app;',
            ),
          },
    );
    const invalidMigration = await call(
      {
        action: "preview",
        id,
        baseVersion: 1,
        files: files.filter((f) => !f.path.endsWith(".sql")),
      },
      false,
    );
    assert.match(invalidMigration, /已发布的迁移/);
    files.push({
      path: "migrations/002_notes.sql",
      content: "CREATE TABLE notes(text TEXT NOT NULL)",
    });
    const v2 = JSON.parse(
      await call({ action: "preview", id, baseVersion: 1, files, tools: original.tools }),
    ) as HostedApp;
    assert.equal(v2.previewVersion, 2);
    assert.equal(v2.activeVersion, 1);
    const ownerList = (await web.get<AppsOverview>("/api/apps")).body;
    const guestList = (await guest.get<AppsOverview>("/api/apps")).body;
    assert.deepEqual(
      ownerList.apps.find((app) => app.id === id)?.versions.map((v) => v.version),
      [2, 1],
    );
    assert.deepEqual(
      guestList.apps.find((app) => app.id === id)?.versions.map((v) => v.version),
      [1],
    );
    assert.equal(guestList.apps.find((app) => app.id === id)?.previewUrl, undefined);
    await call({ action: "preview", id, baseVersion: 1, files, tools: original.tools }, false);
    await call({ action: "deploy", id, version: 2 });
    assert.equal((await ask(deps, base + "/request", cookie, 1, "/api/tasks")).status, 409);
    assert.deepEqual((await ask(deps, base + "/request", cookie, 2, "/api/user")).data, {
      name: owner.name,
      id: signed.body.member.id,
    });
    assert.equal((await web.post(base + "/rollback", { version: 1 })).status, 200);
    assert.match(await call({ action: "invoke", id, tool: "list" }), /上线后新增/);
    assert.match(await call({ action: "logs", id }), /回退/);
    assert.match(
      await call({ action: "preview", id, baseVersion: 2, files: original.files }, false),
      /已发布的迁移/,
    );
    assert.equal((await web.patch(base, { enabled: false })).status, 200);
    await call({ action: "invoke", id, tool: "list" }, false);
    assert.equal((await web.get(base + "/open")).status, 404);
    assert.equal((await web.patch(base, { enabled: true, access: "public" })).status, 200);
    assert.equal((await deps.http.request(base + "/open")).status, 200);
    assert.equal((await ask(deps, base + "/request", "", 1, "/api/tasks")).status, 200);
    assert.equal((await web.delete(base)).status, 200);
    assert.equal((await web.get<AppsOverview>("/api/apps")).body.apps.length, 0);
    assert.equal(
      (await web.patch("/api/apps/hosting", { defaultBackend: "cloudflare" })).status,
      409,
    );
    assert.equal((await web.post("/api/apps", { slug: "/bad", name: "非法地址" })).status, 400);
  });
});
