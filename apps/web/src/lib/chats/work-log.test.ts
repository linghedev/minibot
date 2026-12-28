import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRequest, Message, Part, RunStatus } from "@minibot/protocol/api";
import { requestForPart } from "#lib/devices/devices.ts";
import {
  delegationOfReply,
  delegationResult,
  splitWork,
  stepText,
  workDuration,
  type ToolPart,
} from "./work-log.ts";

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

test("办公文档和浏览器只显示固定的中文进度，旧目标和输出不能进入显示内容", () => {
  const raw = "私密网页或办公内容";
  const office = tool("office", {
    tool: "office",
    state: "running",
    target: "render",
    output: raw,
  });
  const browser = tool("browser", { tool: "browser", state: "error", target: raw, output: raw });
  const computer = tool("computer", { tool: "computer", state: "ok", target: raw, output: raw });
  assert.deepEqual(stepText(office), { label: "正在渲染办公文档", full: "" });
  assert.deepEqual(stepText({ ...office, target: raw }), { label: "正在处理办公文档", full: "" });
  assert.deepEqual(stepText(browser), { label: "操作浏览器失败", full: "" });
  assert.deepEqual(stepText(computer), { label: "已操作电脑", full: "" });
  assert.deepEqual(splitWork([office, browser, computer]), {
    steps: [office, browser],
    body: [{ index: 2, part: computer }],
  });
});

test("电脑步骤在各端使用相同审批编号，只有持有本对话私有请求的客户端能取得审批详情", () => {
  const request: DeviceRequest = {
    id: "approval",
    version: "v",
    chatId: "chat",
    chatName: "对话",
    deviceId: "personal",
    deviceName: "个人电脑",
    memberId: "owner",
    memberName: "成员",
    memberEmail: "owner@example.com",
    machineId: "host",
    machineName: "主机",
    botId: "b",
    botName: "助手",
    target: "私有窗口",
    model: "model",
    expiresAt: 1,
    operation: {
      action: "computer",
      appId: "com.example.App",
      window: "私有窗口",
      step: { kind: "observe" },
    },
  };
  const computer = tool("computer", {
    tool: "computer",
    target: "",
    state: "running",
    device: { id: request.id, status: "waiting" },
  });
  const body = splitWork([computer]).body;
  assert.deepEqual(body, [{ index: 0, part: computer }]);
  assert.doesNotMatch(JSON.stringify(body), /私有窗口|个人电脑|com\.example|owner@example|主机/);
  assert.equal(requestForPart([request], computer.device, "chat"), request);
  assert.equal(requestForPart([], computer.device, "chat"), undefined);
  assert.equal(requestForPart([request], computer.device, "another-chat"), undefined);
});

test("同一次任务只有一组步骤，穿插的正文保留原下标和顺序", () => {
  const parts: Part[] = [
    { kind: "text", text: "先看看" },
    tool("a"),
    tool("b", { tool: "read", target: "/etc/hosts" }),
    { kind: "text", text: "再看看" },
    tool("c"),
  ];
  const { steps, body } = splitWork(parts);
  assert.deepEqual(
    steps.map((step) => step.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(body, [
    { part: parts[0], index: 0 },
    { part: parts[3], index: 3 },
  ]);
});

test("导出文档有对应文件卡片时不再额外显示一次，未交付时仍能核对步骤", () => {
  const done = tool("a", { tool: "doc", target: "export report" });
  const missing = tool("b", { tool: "doc", target: "export" });
  const file: Part = {
    kind: "deliverable",
    toolCallId: "a",
    deliverableId: "d",
    file: { id: "f", name: "周报.mdoc", size: 200, mime: "application/zip", preview: "mdoc" },
  };
  const { steps, body } = splitWork([done, missing, file]);
  assert.deepEqual(steps, [missing]);
  assert.deepEqual(
    body.map(({ index }) => index),
    [0, 2],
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
  const { steps, body } = splitWork(parts);
  assert.deepEqual(
    steps.map((step) => step.id),
    ["a", "b"],
  );
  assert.deepEqual(
    body.map(({ index }) => index),
    [1, 3, 4],
  );
});

const confirmed = tool("delegate", {
  tool: "delegate_task",
  target: "草稿名称",
  state: "running",
  delegation: { botId: "child-bot", name: "活动策划", task: "核对报名人数", messageId: "child" },
});
const source: Message = {
  id: "parent",
  chatId: "chat",
  author: { kind: "bot", id: "lead" },
  createdAt: 10,
  parts: [confirmed],
};
const child: Message = {
  id: "child",
  chatId: "chat",
  author: { kind: "bot", id: "child-bot" },
  createdAt: 20,
  parts: [],
  reference: { id: source.id, author: source.author, text: "核对报名人数" },
  run: { id: "child-run", status: "running", startedAt: 20 },
};

test("分派申请和已确认的分派都只在正文里显示", () => {
  const requested = tool("requested", { tool: "delegate_task", state: "running" });
  const rejected = { ...requested, id: "rejected", state: "error" as const };
  const ordinary = tool("shell");
  assert.deepEqual(splitWork([requested, ordinary, confirmed, rejected]), {
    steps: [ordinary],
    body: [
      { part: requested, index: 0 },
      { part: confirmed, index: 2 },
      { part: rejected, index: 3 },
    ],
  });
  assert.deepEqual(delegationResult(requested, source, child), {
    kind: "unconfirmed",
    replyId: undefined,
  });
  assert.deepEqual(delegationResult(rejected, source, child), {
    kind: "rejected",
    replyId: undefined,
  });
});

test("分派按子任务的状态更新，回复尚未加载时仍能定位", () => {
  assert.deepEqual(delegationResult(confirmed, source, undefined), {
    kind: "assigned",
    replyId: child.id,
  });
  for (const status of [
    "running",
    "succeeded",
    "failed",
    "lost",
    "cancelled",
  ] satisfies RunStatus[]) {
    const reply = {
      ...child,
      run: { id: "child-run", status, startedAt: 20 },
      parts: [{ kind: "text" as const, text: "确认有 42 人报名" }],
    };
    assert.deepEqual(delegationResult(confirmed, source, reply), {
      kind: status,
      replyId: child.id,
    });
  }
  assert.deepEqual(
    delegationResult(confirmed, source, {
      ...child,
      run: undefined,
      parts: [{ kind: "notice", text: "机器离线，未执行。" }],
    }),
    { kind: "failed", replyId: child.id },
  );
  const emptyReply = {
    ...child,
    run: { id: "child-run", status: "succeeded" as const, startedAt: 20 },
  };
  assert.deepEqual(delegationResult(confirmed, source, emptyReply), {
    kind: "resultMissing",
    replyId: child.id,
  });
});

test("只有作者、原消息、子回复和对话都对得上的引用才属于分派", () => {
  const reference = child.reference!;
  assert.deepEqual(delegationOfReply(child, source), confirmed.delegation);
  const unrelated: Message[] = [
    { ...child, id: "other-reply" },
    { ...child, chatId: "another-chat" },
    { ...child, author: { kind: "bot", id: "another-bot" } },
    { ...child, reference: { ...reference, id: "another-source" } },
    { ...child, reference: { ...reference, author: { kind: "bot", id: "another-bot" } } },
    { ...child, reference: { ...reference, author: { kind: "member", id: "lead" } } },
  ];
  for (const reply of unrelated) assert.equal(delegationOfReply(reply, source), undefined);
  assert.equal(delegationOfReply(child, undefined), undefined);
  assert.equal(delegationOfReply(child, { ...source, parts: [] }), undefined);
  assert.equal(
    delegationOfReply(child, { ...source, parts: [{ ...confirmed, tool: "bash" }] }),
    undefined,
  );
  assert.deepEqual(delegationResult(confirmed, source, { ...child, chatId: "another-chat" }), {
    kind: "assigned",
    replyId: undefined,
  });
});

test("纯文字没有可展开的步骤，命令失败后也保留输出", () => {
  const text = { kind: "text" as const, text: "处理完毕" };
  assert.deepEqual(splitWork([text]), { steps: [], body: [{ part: text, index: 0 }] });
  const failed = tool("a", { state: "error", output: "Permission denied" });
  const next = tool("b", { state: "running" });
  assert.deepEqual(splitWork([failed, text, next]).steps, [failed, next]);
});

test("工作时间取整次任务的起止时间，结束后不再增长，缺少结束时间不显示虚假耗时", () => {
  const run = { id: "r", startedAt: 7_000 };
  for (const status of ["succeeded", "cancelled", "failed"] as const) {
    assert.equal(workDuration({ ...run, status, endedAt: 2_000_000 }, 5_000_000), "33 分 13 秒");
    assert.equal(workDuration({ ...run, status }, 5_000_000), undefined);
  }
});

test("正在处理或失联时，工作时间跟着当前时刻更新", () => {
  for (const status of ["running", "lost"] as const) {
    const run = { id: "r", startedAt: 5_000, status };
    assert.equal(workDuration(run, 6_000), "1 秒");
    assert.equal(workDuration(run, 260_000), "4 分 15 秒");
  }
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

test("应用步骤只展示动作，未知参数和输出不会进入步骤标题", () => {
  const preview = tool("a", { tool: "app", target: "preview", state: "running" });
  assert.deepEqual(stepText(preview), { label: "正在生成应用预览", full: "" });
  assert.equal(stepText({ ...preview, target: "deploy", state: "error" }).label, "发布应用失败");
  assert.deepEqual(
    stepText({ ...preview, target: "来自应用的数据", output: "日志", state: "ok" }),
    { label: "已处理应用", full: "" },
  );
});
