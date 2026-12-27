/** 验证图片只经当前任务领取，工具参数与共享调用严格区分。 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { CallArgs, Job } from "@minibot/protocol";
import { computerFeature } from "./computer.ts";
import type { FeatureContext } from "./features.ts";

const job: Job = {
  type: "job",
  jobId: "job",
  sessionId: "chat",
  token: "only-current-task",
  bot: { id: "bot", name: "团队助手", prompt: "" },
  model: { provider: "faux", id: "image", contextWindow: 1000, input: ["text", "image"] },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "",
  devices: true,
  computer: true,
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2Nk+M/wHwAEAQH/IKkCkgAAAABJRU5ErkJggg==",
  "base64",
);

test("只有当前成员获准且模型支持图片时才声明电脑工具", () => {
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://127.0.0.1:1",
    call: async () => assert.fail(),
  };
  const tool = computerFeature.tools?.(ctx)?.[0];
  assert.equal(tool?.name, "computer");
  assert.deepEqual(tool?.policy, {
    execution: "sequential",
    replay: "never",
    visibility: "private",
  });
  for (const current of [
    { ...job, devices: false },
    { ...job, computer: false },
    { ...job, model: { ...job.model, input: ["text"] } },
    { ...job, model: { ...job.model, input: undefined } },
  ])
    assert.deepEqual(computerFeature.tools?.({ ...ctx, job: current }), []);
});

test("截图经任务令牌下载一次，图片作为独立内容返回，拒绝混入文本的脚本", async (t) => {
  const deviceId = randomUUID();
  const operationId = randomUUID();
  const frameId = randomUUID();
  const requested: CallArgs["device"][] = [];
  const valid = {
    operationId,
    name: "screenshot.png",
    size: png.length,
    digest: createHash("sha256").update(png).digest("hex"),
  };
  let file = valid;
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (_uri: string, _options?: RequestInit) =>
      new Response(new Uint8Array(png), { headers: { "content-length": String(png.length) } }),
  );
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://127.0.0.1:1",
    async call(name, args) {
      assert.equal(name, "device");
      const input = args as CallArgs["device"];
      requested.push(input);
      return input.action === "list"
        ? { content: "[]" }
        : {
            content: JSON.stringify({ frameId, width: 1, height: 1, inputs: ["7"] }),
            deviceFile: file,
          };
    },
  };
  const tool = computerFeature.tools?.(ctx)?.[0];
  assert.ok(tool);
  assert.equal(await tool.execute({ action: "list" }, undefined, "list-id"), "[]");
  assert.deepEqual(requested[0], { action: "list", toolCallId: "list-id", capability: "computer" });
  const params = {
    action: "request",
    deviceId,
    appId: "com.apple.TextEdit",
    window: "本人窗口",
    step: { kind: "screenshot", windowId: randomUUID(), destination: "model" },
  };
  await assert.rejects(
    tool.execute({ ...params, step: { ...params.step, code: "其他操作" } }, undefined, "bad"),
  );
  assert.equal(requested.length, 1);
  const result = await tool.execute(params, undefined, "capture-id");
  assert.ok(typeof result === "object");
  assert.deepEqual(result.images, [{ mime: "image/png", data: png.toString("base64") }]);
  assert.ok(result.text.includes(frameId));
  assert.ok(!result.text.includes(png.toString("base64")) && !result.text.includes(operationId));
  assert.equal(fetch.mock.callCount(), 1);
  const [uri, options] = fetch.mock.calls[0]!.arguments;
  assert.equal(uri, ctx.serverUrl + "/api/runner/device-files/" + operationId);
  assert.equal(new Headers(options?.headers).get("authorization"), "Bearer " + job.token);
  file = { ...valid, digest: "0".repeat(64) };
  await assert.rejects(tool.execute(params, undefined, "mismatch"), /未能核实获准截图/);
  assert.equal(fetch.mock.callCount(), 2);
});
