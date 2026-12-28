/** 用两个登录会话和测试工作环境检查项目归属、共享与任务背景。 */
import { randomUUID } from "node:crypto";
import { quotation } from "@minibot/doc/examples";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, Project, ProjectDetail, Member, Invite } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("项目空间", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("项目邀请、转移、对话背景和归档", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const host = await joinRunner(deps.hub);
    const password = "correct horse";
    await a.post("/api/setup", { name: "甲", email: "a@example.com", password });
    const invite = (await a.post<Invite>("/api/invites")).body;
    await b.post("/api/invites/" + invite.token + "/accept", {
      name: "乙",
      email: "b@example.com",
      password,
    });
    const user = (await a.get<Member[]>("/api/members")).body.find((m) => m.name === "乙")!;
    const create = async (name: string) =>
      (await a.post<Project>("/api/projects", { name, color: 2 })).body.id;
    const id = await create("春季发布"),
      other = await create("秋季发布");
    const path = "/api/projects/" + id;
    assert.equal((await b.get(path)).status, 404);
    assert.equal((await b.post("/api/chats", { projectId: id, name: "越权" })).status, 404);
    await a.patch(path, { action: "invite", userId: user.id });
    await b.patch(path, { action: "note", kind: "decision", title: "周五发版" });
    await b.patch(path, { action: "note", kind: "todo", title: "更新手册" });
    const detail = async () => (await b.get<ProjectDetail>(path)).body;
    const todo = (await detail()).items.find((i) => i.kind === "todo")!;
    assert.equal(
      (await b.patch(path, { action: "move", id: todo.id, kind: "todo", to: other })).status,
      404,
    );
    assert.equal((await a.patch(path, { action: "done", id: todo.id, done: true })).status, 200);
    assert.equal(
      (await a.patch(path, { action: "move", id: todo.id, kind: "todo", to: other })).status,
      200,
    );
    const bot = (await a.get<Bot[]>("/api/bots")).body[0]!;
    const add = { action: "add", id: bot.chatId, kind: "chat" };
    assert.equal((await a.patch(path, add)).status, 200);
    assert.equal((await a.patch("/api/projects/" + other, add)).status, 409);
    await a.patch("/api/settings", { defaultModel: "faux/m" });
    const chat = (
      await b.post<Chat>("/api/chats", { projectId: id, name: "发布讨论", leadBotId: bot.id })
    ).body;
    await b.post("/api/chats/" + chat.id + "/messages", { text: "什么时候上线？" });
    const job = host.sent.find((m) => m.type === "job");
    assert.match(job.prompt, /周五发版/);
    assert.doesNotMatch(job.prompt, /更新手册|秋季发布/);
    assert.ok((await detail()).items.some((i) => i.kind === "chat" && i.running));
    async function doc(args: unknown) {
      const callId = randomUUID();
      host.receive({ type: "call", jobId: job.jobId, callId, tool: "doc", args });
      const end = Date.now() + 10000;
      while (Date.now() < end) {
        const result = host.sent.find((m) => m.type === "result" && m.callId === callId);
        if (result) {
          assert.equal(result.ok, true, result.error);
          return JSON.parse(result.content) as { docId: string };
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error("没有收到文档工具的回复");
    }
    const { docId } = await doc({ op: "create", document: quotation });
    assert.ok(!(await detail()).available.some((item) => item.id === docId));
    await doc({ op: "deliver", docId });
    assert.ok(!(await detail()).available.some((item) => item.id === docId));
    const drafts = (await a.get<import("@minibot/protocol/api").DraftInbox>("/api/drafts")).body;
    const review = drafts.items.find((item) => item.docId === docId);
    assert.ok(review);
    assert.equal(
      (
        await a.post("/api/drafts/" + review.id, {
          action: "approve",
          version: 1,
          text: "项目报价",
        })
      ).status,
      200,
    );
    await doc({ op: "export", docId, format: "md", fileName: "report.md", toolCallId: "plain" });
    const available = (await detail()).available;
    for (const kind of ["doc", "file"] as const) {
      const item = available.find((i) => i.kind === kind)!;
      assert.ok(item);
      assert.equal((await b.patch(path, { action: "add", kind, id: item.id })).status, 200);
      assert.ok((await detail()).items.some((i) => i.id === item.id));
      assert.equal(
        (await a.patch(path, { action: "move", id: item.id, kind, to: other })).status,
        200,
      );
      assert.ok(
        (await a.get<ProjectDetail>("/api/projects/" + other)).body.items.some(
          (i) => i.id === item.id,
        ),
      );
    }
    host.receive({ type: "done", jobId: job.jobId, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    await a.patch(path, { action: "archive", archived: true });
    assert.deepEqual((await b.patch(path, add)).body, { error: "请先恢复项目" });
    assert.equal((await b.patch(path, { action: "archive", archived: false })).status, 200);
  });
});
