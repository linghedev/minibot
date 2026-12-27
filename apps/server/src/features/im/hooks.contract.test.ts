/** 通过公开回调和网页登录两条路径操作同一账号，验证签名、成员绑定与断开。 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, test } from "node:test";
import type { Bot, ImApp, ImCode } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { useTestDatabase, skipWithoutDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("聊天平台公开回调", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("网页登录配置账号，公开回调单独验证平台身份", async (context) => {
    const app = await testDeps(t.db);
    context.after(() => app.im.close());
    const web = testClient(app.http);
    const host = await joinRunner(app.hub);
    await app.persist.settled();
    await web.post("/api/setup", {
      name: "小王",
      email: "test@example.com",
      password: "correct horse",
    });
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    await context.test("LINE 只有验签通过的私聊能绑定，断开后地址失效", async (line) => {
      const secret = "LINE_PRIVATE_KEY";
      const login = await web.post<ImApp>("/api/im/bots/" + bot.id, {
        platform: "line",
        fields: { LINE_CHANNEL_ACCESS_TOKEN: "token", LINE_CHANNEL_SECRET: secret },
      });
      assert.equal(login.status, 200);
      const appPath = "/api/im/apps/" + login.body.id;
      const { code } = (await web.post<ImCode>(appPath + "/code")).body;
      const body = JSON.stringify({
        events: [
          {
            type: "message",
            source: { type: "user", userId: "U1" },
            message: { type: "text", id: "m1", text: code },
          },
        ],
      });
      const sig = createHmac("sha256", secret).update(body).digest("base64");
      const submit = (signature: string, id = bot.id) =>
        app.http.request("/im-hook/" + id + "/line", {
          method: "POST",
          body,
          headers: { "x-line-signature": signature },
        });
      const api = async () => (await web.get<ImApp[]>("/api/im")).body;
      const push = line.mock.method(globalThis, "fetch", async (url: string) => {
        assert.equal(url, "https://api.line.me/v2/bot/message/push");
        return Response.json({ sentMessages: [{ id: "response" }] });
      });
      assert.equal((await app.http.request("/api/im")).status, 401);
      assert.equal((await submit(sig, "other")).status, 404);
      assert.equal((await submit("invalid")).status, 403);
      assert.equal((await api())[0]?.bound, false);
      assert.equal(push.mock.callCount(), 0);
      assert.equal((await submit(sig)).status, 200);
      assert.equal((await api())[0]?.bound, true);
      assert.ok(!JSON.stringify(await api()).includes(secret));
      assert.equal(push.mock.callCount(), 1);
      assert.equal((await web.delete(appPath)).status, 200);
      assert.equal((await submit(sig)).status, 404);
    });
    await context.test("A2A 按令牌认人，重复请求不创建任务也不空等", async (a2a) => {
      const prior = process.env.MINIBOT_HOME;
      const dir = await mkdtemp(join(tmpdir(), "minibot-agent-"));
      process.env.MINIBOT_HOME = dir;
      a2a.after(async () => {
        if (prior === undefined) delete process.env.MINIBOT_HOME;
        else process.env.MINIBOT_HOME = prior;
        await rm(dir, { recursive: true, force: true });
      });
      const path = join(dir, "im", bot.id, "a2a");
      await mkdir(path, { recursive: true });
      const token = crypto.randomUUID();
      await writeFile(join(path, "config.json"), JSON.stringify({ PEERS: { alice: token } }));
      await web.patch("/api/settings", { defaultModel: "faux/m" });
      const login = await web.post<ImApp>("/api/im/bots/" + bot.id, { platform: "a2a" });
      assert.equal(login.status, 200);
      const appPath = "/api/im/apps/" + login.body.id;
      const { code } = (await web.post<ImCode>(appPath + "/code")).body;
      const rpc = async (messageId: string, text: string) =>
        app.http.request("/im-hook/" + bot.id + "/a2a", {
          method: "POST",
          headers: { authorization: "Bearer " + token },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            id: 1,
            jsonrpc: "2.0",
            method: "message/send",
            params: {
              message: { messageId, contextId: "project", parts: [{ kind: "text", text }] },
            },
          }),
        });
      assert.match(await (await rpc("1", code)).text(), /绑定成功/);
      const result = rpc("2", "整理进度");
      const jobs = () => host.sent.filter((m) => m.type === "job");
      for (let i = 0; i < 150 && !jobs().length; i++) await delay(30);
      const job = jobs()[0];
      assert.ok(job);
      assert.ok(!job.im);
      host.receive({
        type: "call",
        jobId: job.jobId,
        callId: "unavailable",
        tool: "im",
        args: { action: "list" },
      });
      const denied = () => host.sent.find((m) => m.type === "result" && m.callId === "unavailable");
      for (let i = 0; i < 100 && !denied(); i++) await delay(10);
      assert.equal(denied()?.ok, false);
      assert.equal((await rpc("3", "同时问")).status, 409);
      host.receive({
        type: "event",
        jobId: job.jobId,
        seq: 1,
        event: { kind: "text", text: "进度已整理" },
      });
      host.receive({ type: "done", jobId: job.jobId, seq: 2, status: "succeeded" });
      assert.match(await (await result).text(), /进度已整理/);
      assert.equal((await rpc("2", "整理进度")).status, 409);
      assert.equal(jobs().length, 1);
      assert.equal((await web.delete(appPath)).status, 200);
    });
  });
});
