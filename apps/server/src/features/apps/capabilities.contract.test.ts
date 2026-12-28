/**
 * 通过真实 workerd 调用平台绑定，只用离线模型返回固定文字。
 * 修改授权时不重新发布，验证已发布代码不能保留上次的授权或越过成员范围。
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fauxAssistantMessage, fauxProvider, type TranscriptContext } from "@earendil-works/pi-ai";
import type { Bot, Invite, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";
import { noPermissions } from "./apps.presenter.ts";
import { externalRequest } from "./outbound.ts";

const notifications = (page: FakeSocket) => page.sent.filter((m) => m.type === "app.notification");
const backend = `
async function check(call) {
 try { return await call(); } catch { return "已拒绝"; }
}
export default {
 async fetch(request,env) {
  const id=new URL(request.url).searchParams.get("bot");
  return Response.json({
    user:await env.AUTH.currentUser(),
    bot:await check(()=>env.BOT.invoke(id,"起草活动通知")),
    ai:await check(()=>env.AI.generate({prompt:"给通知拟标题"})),
    notice:await check(()=>env.NOTIFY.send({message:"通知写好了"})),
    http:await check(()=>env.HTTP.fetch("https://other.example.net")),
  });
 }
};
`;

describe("应用与平台能力", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("公开应用只有登录成员的正式请求能使用本次授权，模型看不到工具，通知仅到达当前成员", async (context) => {
    const root = await mkdtemp(join(tmpdir(), "mb-app-calls-"));
    const deps = await testDeps(t.db, { hosting: { root } });
    context.after(async () => {
      await deps.apps.close();
      await rm(root, { recursive: true, force: true });
    });
    const web = testClient(deps.http),
      other = testClient(deps.http);
    const provider = fauxProvider({ provider: "apps-test", models: [{ id: "draft" }] });
    deps.models.registerNativeProvider(provider.provider);
    const requests: { role: string | undefined; text: unknown; tools: number; count: number }[] =
      [];
    provider.setResponses(
      ["活动通知正文", "活动标题"].map((reply) => (ctx: TranscriptContext) => {
        const system = ctx.messages.find((m) => m.role === "system");
        requests.push({
          role: String(system?.content),
          text: ctx.messages.find((m) => m.role === "user")?.content,
          tools: system?.toolsAdded?.length ?? 0,
          count: ctx.messages.length,
        });
        return fauxAssistantMessage(reply);
      }),
    );
    await joinRunner(deps.hub);
    const user = (
      await web.post<SignedIn>("/api/setup", {
        name: "小林",
        email: "owner@example.net",
        password: "correct horse",
      })
    ).body.member;
    const { token } = (await web.post<Invite>("/api/invites")).body;
    const guest = (
      await other.post<SignedIn>("/api/invites/" + token + "/accept", {
        name: "小陈",
        email: "visitor@example.net",
        password: "correct horse",
      })
    ).body.member;
    const ownerPage = new FakeSocket(),
      visitorPage = new FakeSocket();
    deps.events.attach(ownerPage.asWebSocket(), { sessionId: "owner", member: user });
    deps.events.attach(visitorPage.asWebSocket(), { sessionId: "visitor", member: guest });
    const model = "apps-test/draft";
    assert.equal((await web.patch("/api/settings", { defaultModel: model })).status, 200);
    const bot = (
      await web.post<Bot>("/api/bots", {
        machineId: "m1",
        name: "活动助手",
        prompt: "只负责安排活动。",
        model,
      })
    ).body;
    assert.ok(bot.id);
    const app = await deps.apps.create(
      user,
      { slug: "event", name: "报名" },
      {
        files: [
          { path: "index.html", content: "报名" },
          { path: "server.js", content: backend },
        ],
        summary: "报名页",
        tools: [],
      },
    );
    const base = "/api/apps/" + app.id;
    const permissions = {
      ai: true,
      bots: [bot.id],
      notify: true,
      origins: ["https://www.example.net"],
    };
    assert.equal((await other.patch(base, { permissions })).status, 404);
    assert.equal((await web.patch(base, { access: "public", permissions })).status, 200);
    async function run(actor: typeof user | undefined, preview = false) {
      const response = await deps.apps.run(
        actor,
        app.id,
        preview,
        new Request("https://app.invalid/api/draft?bot=" + bot.id),
      );
      assert.equal(response.status, 200);
      return response.json();
    }
    const denied = { bot: "已拒绝", ai: "已拒绝", notice: "已拒绝", http: "已拒绝" };
    assert.deepEqual(await run(user, true), { user: { id: user.id, name: user.name }, ...denied });
    await deps.apps.activate(user, app.id, 1, false);
    assert.deepEqual(await run(undefined), { user: null, ...denied });
    assert.equal(requests.length, 0);
    assert.deepEqual(await run(guest), {
      user: { id: guest.id, name: guest.name },
      bot: { text: "活动通知正文" },
      ai: { text: "活动标题" },
      notice: { ok: true },
      http: "已拒绝",
    });
    assert.equal(requests.length, 2);
    assert.match(requests[0]!.role!, /活动助手[\s\S]*只负责安排活动/);
    assert.doesNotMatch(requests[1]!.role!, /活动助手/);
    assert.ok(requests.every((r) => r.count === 2 && r.tools === 0));
    assert.deepEqual(
      requests.map((r) => r.text),
      ["起草活动通知", "给通知拟标题"],
    );
    assert.equal(notifications(ownerPage).length, 0);
    assert.equal(notifications(visitorPage).length, 1);
    assert.equal(notifications(visitorPage)[0]?.message, "通知写好了");
    await deps.apps.update(user, app.id, { permissions: noPermissions() });
    assert.deepEqual(await run(guest), { user: { id: guest.id, name: guest.name }, ...denied });
    assert.equal(requests.length, 2);
    assert.equal(notifications(visitorPage).length, 1);
  });
});

test("应用外部请求拒绝私有地址、额外端口、凭证和未授权来源", async () => {
  for (const url of [
    "http://localhost",
    "https://127.0.0.1",
    "https://localhost",
    "https://localhost:9443",
    "https://member@localhost",
    "https://other.example.net",
  ]) {
    await assert.rejects(
      externalRequest(
        ["https://localhost", "https://127.0.0.1"],
        [url],
        new AbortController().signal,
      ),
      { kind: "invalid" },
    );
  }
  await assert.rejects(
    externalRequest(
      ["https://localhost"],
      ["https://localhost", { headers: { Cookie: "secret" } }],
      new AbortController().signal,
    ),
    { kind: "invalid" },
  );
});
