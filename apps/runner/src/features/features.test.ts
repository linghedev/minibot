import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job } from "@minibot/protocol";
import { type FeatureContext, jobTools, prepare, promptSections } from "./features.ts";

const job: Job = {
  type: "job",
  jobId: "j1",
  sessionId: "s1",
  token: "t",
  bot: { id: "b1", name: "主机", prompt: "" },
  model: { provider: "p", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "hi",
};

test("每次任务的工具：四个基本工具在前，之后是各功能登记的；routine 经 call 交给 server", async () => {
  const sent: unknown[] = [];
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://s",
    call: async (tool, args) => {
      sent.push([tool, args]);
      return { content: "两条" };
    },
  };
  const tools = jobTools(ctx);
  assert.deepEqual(
    tools.map((t) => t.name),
    ["bash", "read", "write", "edit", "routine", "deliver", "skill", "mcp", "team_memory"],
  );
  const byName = (name: string) => tools.find((t) => t.name === name)!;
  assert.equal(await byName("routine").execute({ action: "list" }), "两条");
  assert.equal(await byName("team_memory").execute({ action: "read" }), "两条");
  assert.deepEqual(sent, [
    ["routine", { action: "list" }],
    ["team_memory", { action: "read" }],
  ]);
  const sections = promptSections(ctx).join("\n");
  assert.match(sections, /## 例行任务（routine）/);
  assert.match(sections, /## 交付文件（deliver）/);
  assert.match(sections, /## 技能/);
  assert.match(sections, /## 连接（mcp）/);
  assert.match(sections, /## 改团队记忆（team_memory）/);
  assert.deepEqual(await prepare(ctx), { text: "", images: [] });
});
