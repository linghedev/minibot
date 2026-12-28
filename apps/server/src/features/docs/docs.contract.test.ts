/** HTTP、runner 的 call、回复卡片和真实任务派发在同一套应用中验证。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { quotation, visualReport } from "@minibot/doc/examples";
import { unpackDoc } from "@minibot/doc/archive";
import type { Receipt } from "@minibot/doc";
import type {
  Artifact,
  Bot,
  DocPage,
  DocSummary,
  DocUpdates,
  MessagePage,
} from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

async function until(check: () => boolean) {
  const end = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > end) throw new Error("未收到 runner 回应");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("文档入口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("从 Bot 草稿到交付、快照、请求、移除和接管，文档始终归团队", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http),
      visitor = testClient(deps.http);
    const runner = await joinRunner(deps.hub);
    const setup = await web.post("/api/setup", {
      name: "成员",
      email: "me@example.com",
      password: "testsecret1",
    });
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    await deps.persist.settled();
    const bot = async (name: string) =>
      (await web.post<Bot>("/api/bots", { machineId: "m1", name, prompt: "" })).body;
    const editor = await bot("采购"),
      other = await bot("接手");
    assert.ok(editor.id);
    const jobs = () => runner.sent.filter((item) => item.type === "job");
    await web.post(`/api/chats/${editor.chatId}/messages`, { text: "创建询价单" });
    const jobId = jobs().at(-1).jobId;
    async function call<T = unknown>(args: unknown, job = jobId): Promise<T> {
      const callId = randomUUID();
      runner.receive({ type: "call", jobId: job, callId, tool: "doc", args });
      const result = () =>
        runner.sent.find((item) => item.type === "result" && item.callId === callId);
      await until(() => !!result());
      assert.equal(result().ok, true, result().error);
      return JSON.parse(result().content);
    }
    const cookie = setup.setCookie.map((line) => line.split(";")[0]).join("; ");
    const download = (id: string) =>
      deps.http.request("/api/files/" + id + "?inline=1", { headers: { cookie } });
    const preview = await call<Record<string, unknown>>({ op: "check", document: visualReport });
    assert.equal(preview.valid, true);
    assert.equal(preview.saved, false);
    assert.ok(!("docId" in preview) && !("seq" in preview));
    const output = await call<{ posted: boolean; fileId: string; name: string }>({
      op: "export",
      document: visualReport,
      toolCallId: "weekly",
    });
    assert.equal(output.posted, true);
    assert.equal(output.name, visualReport.title + ".mdoc");
    const archive = await download(output.fileId);
    assert.equal(archive.status, 200);
    assert.equal(archive.headers.get("content-type"), "application/zip");
    assert.match(archive.headers.get("content-disposition")!, /^attachment/);
    const copy = await unpackDoc(new Uint8Array(await archive.arrayBuffer()));
    assert.equal(copy.title, visualReport.title);
    assert.equal(copy.nodes.pipeline!.type, "FlowGraph");
    assert.equal(Object.keys(copy.datasets.checks!.rows).length, 20);
    assert.ok(Object.values(copy.actions).every((action) => action.disabled));
    assert.deepEqual(await call({ op: "search", q: visualReport.title }), []);
    const { docId } = await call<{ docId: string }>({ op: "create", document: quotation });
    const markdown = await call<{ fileId: string; name: string }>({
      op: "export",
      docId,
      format: "md",
      fileName: "report.md",
      toolCallId: "plain",
    });
    assert.equal(markdown.name, "report.md");
    assert.ok((await (await download(markdown.fileId)).text()).includes(quotation.title));
    const url = "/api/docs/" + docId;
    assert.equal((await visitor.get(url)).status, 401);
    assert.equal((await visitor.post(url + "/request", {})).status, 401);
    assert.equal((await web.get<DocSummary[]>("/api/docs")).body.length, 0);
    for (const path of ["/history", "/revision?seq=1"])
      assert.equal((await visitor.get(url + path)).status, 401);
    assert.equal((await visitor.post(url + "/restore", {})).status, 401);
    const outline = await call<{ nodes: { id: string }[] }>({ op: "outline", docId });
    assert.ok(outline.nodes.some((n) => n.id === "quote"));
    const pending = await call<{ pending: boolean }>({
      op: "deliver",
      docId,
      summary: "待确认的询价",
    });
    assert.equal(pending.pending, true);
    assert.equal((await web.get<DocSummary[]>("/api/docs")).body.length, 0);
    const draft = (await web.get<import("@minibot/protocol/api").DraftInbox>("/api/drafts")).body
      .items[0]!;
    assert.equal(draft.docId, docId);
    assert.equal(
      (
        await web.post("/api/drafts/" + draft.id, {
          action: "approve",
          version: 1,
          text: "团队询价",
        })
      ).status,
      200,
    );
    assert.equal((await web.get<DocSummary[]>("/api/docs")).body.length, 1);
    await web.put("/api/drafts/policy/" + editor.id, {
      reply: true,
      notice: true,
      document: false,
    });
    assert.equal((await call<{ posted: boolean }>({ op: "deliver", docId })).posted, true);
    await call({ op: "deliver", docId });
    await call({ op: "publish", docId, seq: 1, summary: "第一期询价" });
    const chat = async () =>
      (await web.get<MessagePage>(`/api/chats/${editor.chatId}/messages`)).body.messages;
    const posted = await chat();
    assert.ok(
      posted.some((m) => m.parts.some((p) => p.kind === "doc" && p.summary === "团队询价")),
    );
    const reply = posted.find((m) => m.parts.some((p) => p.kind === "deliverable"))!;
    assert.deepEqual(
      reply.parts
        .filter((p) => p.kind === "deliverable")
        .map((p) => [p.toolCallId, p.file.preview]),
      [
        ["weekly", "mdoc"],
        ["plain", "markdown"],
      ],
    );
    assert.deepEqual(
      reply.parts.filter((p) => p.kind === "doc").map((p) => p.seq),
      [undefined, 1],
    );
    const artifacts = async () =>
      (await web.get<Artifact[]>("/api/artifacts")).body.find((item) =>
        item.versions[0]?.id.startsWith(docId + "@"),
      );
    const original = await artifacts();
    assert.equal(original?.versions[0]?.source?.messageId, reply.id);
    assert.equal(original?.versions[0]?.initiator, "成员");
    const listed = async () => (await web.get<DocSummary[]>("/api/docs")).body;
    const delivery = await listed();
    assert.equal(delivery.length, 1);
    await web.put("/api/drafts/policy/" + editor.id, { reply: true, notice: true, document: true });
    await call({
      op: "patch",
      docId,
      idempotencyKey: "name",
      expectedSeq: 1,
      ops: [{ op: "configure", set: { title: "询价续期" } }],
    });
    const update = (await web.get<import("@minibot/protocol/api").DraftInbox>("/api/drafts")).body
      .items[0]!;
    assert.equal(update.text, "询价续期");
    assert.equal((await web.get<DocPage>(url)).body.snapshot.title, quotation.title);
    assert.equal(
      (
        await web.post("/api/drafts/" + update.id, {
          action: "approve",
          version: 1,
          text: "第二期询价",
        })
      ).status,
      200,
    );
    await web.put("/api/drafts/policy/" + editor.id, {
      reply: true,
      notice: true,
      document: false,
    });
    const updated = await artifacts();
    assert.equal(updated?.key, original?.key);
    assert.deepEqual(
      updated?.versions.map((v) => v.id),
      [docId + "@2", docId + "@1"],
    );
    assert.equal(updated?.versions[0]?.title, "第二期询价");
    assert.equal((await listed())[0]!.deliveredAt, delivery[0]!.deliveredAt);
    assert.equal((await chat()).length, 3);
    assert.equal((await web.get<DocPage>(url + "?seq=1")).body.snapshot.title, quotation.title);
    assert.equal(
      (await web.get<DocUpdates>(url + "/changes?since=1")).body.changes[0]?.delta.manifest?.title,
      "第二期询价",
    );
    assert.equal((await web.get(url + "/history?limit=1")).status, 200);
    assert.equal((await web.get(url + "/revision?seq=1")).status, 200);
    assert.equal((await web.get(url + "/revision?seq=0")).status, 400);
    assert.equal((await web.get(url + "/revision?seq=3")).status, 404);
    const share = await web.post<{ token: string }>(url + "/shares", {
      label: "报价",
      actions: ["offer"],
    });
    assert.equal(share.status, 200);
    const external = "/api/shared/" + share.body.token;
    const who = { visitor: randomUUID() };
    assert.equal((await visitor.post(external, who)).status, 200);
    assert.equal(
      (await visitor.post(external, { ...who, payload: "x".repeat(65536) })).status,
      413,
    );
    const input = {
      ...who,
      intent: {
        seq: 2,
        request: "offer",
        nodeId: "quote",
        version: 1,
        idempotencyKey: "my-quote",
        confirmed: false,
        inputs: { amount: 28, vendor: "@接手", delivery: "2027-01-14" },
      },
    };
    const accepted = await visitor.post<Receipt>(external + "/request", input);
    assert.equal(accepted.body.status, "running", JSON.stringify(accepted.body));
    assert.equal(jobs().length, 2);
    assert.equal(jobs().at(-1).bot.id, editor.id);
    assert.match(jobs().at(-1).prompt, new RegExp(accepted.body.id));
    assert.equal(
      (await visitor.post<Receipt>(external + "/request", input)).body.id,
      accepted.body.id,
    );
    assert.equal(jobs().length, 2);
    runner.receive({ type: "done", jobId, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    await deps.bots.remove(editor.id);
    assert.equal((await listed())[0]!.botName, "采购");
    const after = (await web.get<DocPage>(url)).body;
    assert.equal(after.info.maintainer, null);
    assert.equal(after.receipts[0]!.status, "unknown");
    assert.equal(
      (await web.post(url + "/manage", { op: "maintainer", botId: other.id })).status,
      200,
    );
    assert.equal(jobs().length, 2);
    await deps.docs.execute(other.id, {
      op: "receipt",
      docId,
      requestId: accepted.body.id,
      status: "succeeded",
      message: "已核实收件",
    });
    assert.equal(
      (await visitor.post<{ receipts: Receipt[] }>(external, who)).body.receipts[0]!.message,
      "已核实收件",
    );
    await deps.docs.execute(other.id, { op: "trash", docId });
    assert.equal((await listed()).length, 0);
    assert.equal((await visitor.post(external, who)).status, 410);
    assert.equal((await web.post(url + "/manage", { op: "restore" })).status, 200);
    assert.equal((await visitor.post(external, who)).status, 200);
    assert.equal((await web.get<DocPage>(url + "?seq=1")).body.snapshot.title, quotation.title);
    await web.post(url + "/manage", { op: "trash" });
    assert.equal((await web.post(url + "/manage", { op: "purge", title: "错误名称" })).status, 400);
    assert.equal(
      (await web.post(url + "/manage", { op: "purge", title: "第二期询价" })).status,
      200,
    );
    assert.equal((await web.get(url)).status, 404);

    const reviewer = await bot("复核");
    await web.post(`/api/chats/${other.chatId}/messages`, { text: "请复核" });
    const creator = jobs().at(-1).jobId;
    const target = await call<{ docId: string }>(
      {
        op: "create",
        document: {
          title: "单独委派",
          source: '<Action id="review" request="ask"/>',
          actions: { ask: { target: reviewer.id, label: "发起复核", intent: "核对现有记录" } },
        },
      },
      creator,
    );
    const response = await web.post<Receipt>("/api/docs/" + target.docId + "/request", {
      seq: 1,
      request: "ask",
      nodeId: "review",
      version: 1,
      idempotencyKey: "ask-one",
      confirmed: false,
      inputs: {},
    });
    assert.equal(response.body.status, "running");
    const delegated = jobs().at(-1);
    assert.equal(delegated.bot.id, reviewer.id);
    const requests = async (requestId: string) =>
      (
        await call<{ requests: Receipt[] }>(
          {
            op: "requests",
            docId: target.docId,
            requestId,
          },
          delegated.jobId,
        )
      ).requests;
    assert.deepEqual(await requests(accepted.body.id), []);
    assert.equal((await requests(response.body.id))[0]!.status, "running");
    const received = await call<Receipt>(
      {
        op: "receipt",
        docId: target.docId,
        requestId: response.body.id,
        status: "succeeded",
        message: "已复核",
      },
      delegated.jobId,
    );
    assert.equal(received.status, "succeeded");
    for (const completed of [creator, delegated.jobId])
      runner.receive({ type: "done", jobId: completed, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    assert.equal((await deps.docs.open(target.docId)).receipts[0]!.message, "已复核");

    const imported = await web.post<{ id: string }>("/api/docs/import", { snapshot: copy });
    assert.equal(imported.status, 200);
    assert.notEqual(imported.body.id, copy.docId);
    const reopened = (await web.get<DocPage>("/api/docs/" + imported.body.id)).body;
    assert.equal(reopened.info.maintainer, null);
    assert.ok(reopened.info.deliveredAt);
    assert.equal(reopened.snapshot.nodes.pipeline!.type, "FlowGraph");
    assert.equal(reopened.snapshot.actions.verify!.disabled, true);
    assert.equal(reopened.receipts.length, 0);
  });
});
