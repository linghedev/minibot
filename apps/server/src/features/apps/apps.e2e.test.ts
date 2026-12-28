/**
 * 用真实 Runner、模型转发、应用构建和本地运行环境核对双向工具协议。
 * 离线模型提交自己编写的项目，后续工具参数取自真实返回值。
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { serve } from "@hono/node-server";
import type { Bot, HostedApp, MessagePage, SignedIn } from "@minibot/protocol/api";
import { createModels } from "#core/llm/llm.ts";
import { mountSockets } from "#core/ws/sockets.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY } from "#testing/runner.ts";

const files = [
  { path: "migrations/001_board.sql", content: "CREATE TABLE notes(text TEXT NOT NULL)" },
  { path: "index.html", content: '<main id="notes">公告栏</main>' },
  {
    path: "client.ts",
    content:
      'fetch("/api/notes").then(r=>r.json()).then(rows=>document.querySelector("#notes").textContent=rows.map(row=>row.text).join("、"));',
  },
  {
    path: "server.ts",
    content: `
 export default {
   async fetch(req,env){
     const path=new URL(req.url).pathname;
     if(path==="/_tools/post"){
       const {text}=await req.json();
       await env.DB.execute({sql:"INSERT INTO notes(text) VALUES (?)",args:[text]});
     }else if(path!=="/api/notes")return new Response(null,{status:404});
     const {rows}=await env.DB.execute("SELECT text FROM notes");
     return Response.json(rows);
   }
 };
 `,
  },
];

function output(context: TranscriptContext) {
  const last = context.messages.at(-1);
  assert.ok(last?.role === "toolResult");
  return last.content.map((item) => (item.type === "text" ? item.text : "")).join("");
}
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });

describe("对话开发应用", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test(
    "Runner 不填版本号即可创建、试用、发布和局部修改，成员在原对话收到应用",
    { timeout: 60000 },
    async (ctx) => {
      const home = await mkdtemp(join(tmpdir(), "mb-app-e2e-"));
      const models = await createModels(join(home, "models"));
      const faux = fauxProvider({
        provider: "faux",
        models: [{ id: "app", contextWindow: 100000 }],
      });
      models.registerNativeProvider(faux.provider);
      let id = "";
      faux.setResponses([
        (context) => {
          assert.match(JSON.stringify(context.messages.at(-1)), /应用入口/);
          return call("skill", { action: "reference", path: "references/apps.md" });
        },
        (context) => {
          assert.match(output(context), /全栈应用/);
          return call("app", {
            action: "create",
            name: "公告栏",
            files,
            tools: ["post"],
            summary: "发布公告",
          });
        },
        (context) => {
          const built = JSON.parse(output(context)) as HostedApp;
          id = built.id;
          assert.ok(built.previewUrl);
          assert.ok(built.previewVersion);
          assert.match(built.slug, /^app-[a-z0-9-]+$/);
          return call("app", { action: "test", id, path: "/api/notes" });
        },
        (context) => {
          assert.deepEqual(JSON.parse(output(context)), {
            status: 200,
            body: "[]",
            truncated: false,
          });
          return call("app", { action: "deploy", id });
        },
        (context) => {
          const active = JSON.parse(output(context)) as HostedApp;
          assert.equal(active.activeVersion, 1);
          return call("app", {
            action: "invoke",
            id,
            tool: "post",
            input: { text: "周五下午三点分享会" },
          });
        },
        (context) => {
          assert.deepEqual(JSON.parse(output(context)), [{ text: "周五下午三点分享会" }]);
          return fauxAssistantMessage("公告已发布。");
        },
      ]);
      const app = await testDeps(t.db, { models, hosting: { root: join(home, "data") } });
      const server = serve({ fetch: app.http.fetch, hostname: "127.0.0.1", port: 0 });
      await once(server, "listening");
      const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
      const sockets = mountSockets(server, app);
      const cli = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));
      const child = spawn(
        process.execPath,
        [cli, "runner", "--server", origin, "--key", TEST_HOST_KEY, "--name", "主机", "--host"],
        {
          env: { PATH: process.env.PATH, HOME: home, MINIBOT_HOME: join(home, "runner") },
          stdio: "inherit",
        },
      );
      const closed = once(child, "close");
      ctx.after(async () => {
        child.kill();
        await closed;
        sockets.close();
        server.close();
        await app.runs.settled();
        await app.persist.settled();
        await app.apps.close();
        await rm(home, { recursive: true, force: true });
      });
      async function wait(check: () => Promise<boolean> | boolean) {
        const until = Date.now() + 25000;
        while (!(await check())) {
          if (Date.now() >= until || child.exitCode !== null || child.signalCode)
            throw new Error("等待工作环境或任务超时");
          await pause(30);
        }
      }
      await wait(() => app.hub.machines().length === 1);
      await app.persist.settled();
      const web = testClient(app.http);
      const { member } = (
        await web.post<SignedIn>("/api/setup", {
          name: "小林",
          email: "lin@example.test",
          password: "correct horse",
        })
      ).body;
      await web.patch("/api/settings", { defaultModel: "faux/app" });
      await wait(async () => (await web.get<Bot[]>("/api/bots")).body.length === 1);
      const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
      const path = "/api/chats/" + bot.chatId + "/messages";
      const messages = async () => (await web.get<MessagePage>(path)).body.messages;
      assert.equal(
        (
          await web.post(path, {
            text: "做一个公告栏并上线，发布第一条活动通知。",
            appTarget: "new",
          })
        ).status,
        200,
      );
      await wait(async () => app.hub.running().length === 0 && (await messages()).length === 2);
      await app.runs.settled();
      const reply = (await messages())[1]!;
      assert.equal(reply.run?.status, "succeeded", JSON.stringify(reply.parts).slice(-600));
      const calls = reply.parts.filter((p) => p.kind === "tool" && p.tool === "app");
      assert.deepEqual(
        calls.map((part) => part.kind === "tool" && part.target),
        ["create", "test", "deploy", "invoke"],
      );
      assert.deepEqual(
        reply.parts.filter((part) => part.kind === "app"),
        [{ kind: "app", appId: id, memberId: member.id, autoPreview: true }],
      );
      assert.doesNotMatch(
        JSON.stringify(calls),
        /INSERT INTO|CREATE TABLE|周五下午三点分享会|previewUrl/,
      );
      assert.ok(reply.parts.some((p) => p.kind === "text" && p.text === "公告已发布。"));
      const hosted = await app.apps.get(member, id);
      assert.equal(hosted.botId, bot.id);
      assert.equal(hosted.activeVersion, 1);
      const response = await app.apps.run(
        member,
        id,
        false,
        new Request("https://app.invalid/api/notes"),
      );
      assert.deepEqual(await response.json(), [{ text: "周五下午三点分享会" }]);
      const selection = { selector: "main:nth-of-type(1)", label: "公告栏" };
      faux.setResponses([
        (context) => {
          const prompt = JSON.stringify(context.messages.at(-1));
          assert.ok(prompt.includes(id));
          assert.ok(prompt.includes(selection.selector));
          return call("app", {
            action: "edit",
            id,
            changes: [{ path: "index.html", before: "公告栏", after: "团队公告" }],
            publish: true,
          });
        },
        (context) => {
          const edited = JSON.parse(output(context));
          assert.equal(edited.activeVersion, 2);
          assert.deepEqual(edited.tools, ["post"]);
          assert.equal(edited.previewVersion, undefined);
          return call("app", { action: "read", id, path: "index.html" });
        },
        (context) => {
          assert.match(output(context), /团队公告/);
          return fauxAssistantMessage("标题已经改好。");
        },
      ]);
      const request = {
        clientMessageId: crypto.randomUUID(),
        text: "把标题换成团队公告，直接上线。",
        appTarget: { id, selection },
      };
      assert.equal(
        (
          await web.post(path, {
            ...request,
            appTarget: { id, selection: { ...selection, selector: "//outside" } },
          })
        ).status,
        400,
      );
      assert.equal((await web.post(path, request)).status, 200);
      await wait(async () => app.hub.running().length === 0 && (await messages()).length === 4);
      await app.runs.settled();
      assert.equal((await web.post(path, request)).status, 200);
      assert.equal((await web.post(path, { ...request, appTarget: "new" })).status, 409);
      const thread = await messages();
      assert.equal(thread.length, 4);
      assert.deepEqual(thread[2]?.parts, [
        { kind: "text", text: request.text, appTarget: request.appTarget },
      ]);
      const edited = thread.at(-1)!;
      assert.equal(edited.run?.status, "succeeded", JSON.stringify(edited.parts).slice(-500));
      assert.deepEqual(
        edited.parts.filter((p) => p.kind === "app"),
        [{ kind: "app", appId: id, memberId: member.id }],
      );
      const latest = await app.apps.run(
        member,
        id,
        false,
        new Request("https://app.invalid/api/notes"),
      );
      assert.deepEqual(await latest.json(), [{ text: "周五下午三点分享会" }]);
    },
  );
});
