import assert from "node:assert/strict";
import { test } from "node:test";
import type { Part } from "@minibot/protocol/api";
import { segmentParts, stepText, workSummary, type ToolPart } from "./work-log.ts";

const tool = (id: string, rest: Partial<ToolPart> = {}): ToolPart => ({
  kind: "tool",
  id,
  tool: "bash",
  target: "df -h",
  state: "ok",
  ...rest,
});

test("联网步骤显示中文动作，展开后能看到工具名和查询对象", () => {
  const search = tool("a", { tool: "web_search", target: "天气", state: "running" });
  assert.deepEqual(stepText(search), { label: "正在搜索 天气", full: "web_search 天气" });
  const page = tool("b", { tool: "fetch_content", target: "https://example.org", state: "error" });
  assert.equal(stepText(page).label, "抓取网页 https://example.org 失败");
});

test("连续的工具调用合成一段，文字把它们隔开", () => {
  const parts: Part[] = [
    { kind: "text", text: "先看看" },
    tool("a"),
    tool("b", { tool: "read", target: "/etc/hosts" }),
    { kind: "text", text: "再看看" },
    tool("c"),
  ];
  const segs = segmentParts(parts);
  assert.deepEqual(
    segs.map((s) => (s.kind === "work" ? s.steps.map((p) => p.id) : s.index)),
    [0, ["a", "b"], 3, ["c"]],
  );
});

test("显示成事件行或成果卡片的工具调用不进工作记录", () => {
  const parts: Part[] = [
    tool("a"),
    tool("r", {
      tool: "routine",
      target: "每日巡检",
      routine: { action: "create", name: "每日巡检" },
    }),
    tool("b"),
    tool("d", { tool: "deliver", target: "report.md" }),
    {
      kind: "deliverable",
      deliverableId: "f1",
      toolCallId: "d",
    } as Extract<Part, { kind: "deliverable" }>,
  ];
  const segs = segmentParts(parts);
  assert.deepEqual(
    segs.map((s) => s.kind),
    ["work", "part", "work", "part", "part"],
  );
});

test("含出错或未完成的步骤只报步数，不提前宣称成功", () => {
  const s = workSummary([
    tool("a"),
    tool("b", { state: "error" }),
    tool("c", { tool: "read", target: "/a" }),
    tool("d", { tool: "read", target: "/a" }),
    tool("e", { tool: "edit", target: "/b" }),
    tool("f", { tool: "write", target: "/b" }),
    tool("g", { tool: "skill", target: "list", state: "running" }),
  ]);
  assert.deepEqual(s, {
    text: "工作记录 · 7 步",
    leading: "edit",
    failed: 1,
    running: true,
  });
});

test("所有步骤成功才按类型总结，同一个文件只算一次", () => {
  const steps = [
    tool("a"),
    tool("b", { tool: "edit", target: "/a" }),
    tool("c", { tool: "write", target: "/a" }),
  ];
  assert.equal(workSummary(steps).text, "已运行 1 条命令和已修改 1 个文件");
  for (const state of ["running", "error"] as const)
    assert.equal(workSummary([tool("d", { tool: "write", state })]).text, "工作记录 · 1 步");
});

test("摘要前的图标按改了文件、运行命令、读取文件、其他工具的顺序选", () => {
  assert.equal(workSummary([tool("a", { tool: "read", target: "/a" }), tool("b")]).leading, "bash");
  assert.equal(
    workSummary([tool("a", { tool: "read", target: "/a" }), tool("b", { tool: "skill" })]).leading,
    "read",
  );
  assert.equal(workSummary([tool("a", { tool: "skill" })]).leading, "skill");
  assert.equal(
    workSummary([
      tool("a", { tool: "read", target: "/a" }),
      tool("b", { tool: "write", target: "/b" }),
    ]).leading,
    "write",
  );
});

test("一步的文字：命令原样，文件工具写成中文动作，连接工具写连接和工具", () => {
  assert.deepEqual(stepText(tool("a")), { label: "df -h", full: "df -h" });
  assert.deepEqual(stepText(tool("b", { tool: "read", target: "/etc/hosts" })), {
    label: "已读取 /etc/hosts",
    full: "read /etc/hosts",
  });
  assert.equal(
    stepText(tool("c", { tool: "edit", target: "/a", state: "running" })).label,
    "正在编辑 /a",
  );
  assert.equal(
    stepText(tool("d", { tool: "write", target: "/a", state: "error" })).label,
    "写入 /a 失败",
  );
  assert.equal(
    stepText(tool("e", { tool: "deliver", target: "report.md" })).label,
    "已交付 report.md",
  );
  const mcp = stepText(
    tool("f", {
      tool: "mcp__github__search",
      target: '{"q":"x"}',
      mcp: { connectionId: "c1", connection: "github", tool: "search" },
    }),
  );
  assert.equal(mcp.label, 'github · search {"q":"x"}');
  assert.equal(mcp.full, '{\n  "q": "x"\n}');
});
