import assert from "node:assert/strict";
import test from "node:test";
import type { Chat, Part } from "@minibot/protocol/api";
import { routineEventText, routineTarget, routineTargetText, scheduleText } from "./routines.ts";

const bot = { chatId: "c-own" };
const chats: Chat[] = [
  { id: "c-own", kind: "bot", botId: "b1", unread: false },
  { id: "c-g", kind: "group", name: "巡检", unread: false },
];

test("routineTarget：自己的对话、群聊、找不到的对话", () => {
  assert.deepEqual(routineTarget({ chatId: "c-own" }, bot, chats), { kind: "own" });
  assert.deepEqual(routineTarget({ chatId: "c-g" }, bot, chats), {
    kind: "group",
    chatId: "c-g",
    name: "巡检",
  });
  assert.deepEqual(routineTarget({ chatId: "c-x" }, bot, chats), { kind: "gone" });
  // 对话列表还没取到时，自己的对话仍然认得出来。
  assert.deepEqual(routineTarget({ chatId: "c-own" }, bot, undefined), { kind: "own" });
  assert.deepEqual(routineTarget({ chatId: "c-g" }, bot, undefined), { kind: "gone" });
});

test("routineTargetText：三种目标的文字", () => {
  assert.equal(routineTargetText({ kind: "own" }), "自己的对话");
  assert.equal(routineTargetText({ kind: "group", chatId: "c-g", name: "巡检" }), "群聊 # 巡检");
  assert.equal(routineTargetText({ kind: "gone" }), "已删除的对话");
});

type ToolPart = Extract<Part, { kind: "tool" }>;
const call = (over: Partial<ToolPart>): ToolPart => ({
  kind: "tool",
  id: "t1",
  tool: "routine",
  target: "每日巡检",
  state: "ok",
  ...over,
});

test("routineEventText：成功的创建、修改、删除写成事件行；查看、失败、执行中和只有 id 的旧消息不写", () => {
  const name = "每日巡检";
  assert.equal(
    routineEventText(call({ routine: { action: "create", name } })),
    "已创建例行任务「每日巡检」",
  );
  assert.equal(
    routineEventText(call({ target: "3f0c…", routine: { action: "update", name } })),
    "已修改例行任务「每日巡检」",
  );
  assert.equal(
    routineEventText(call({ routine: { action: "delete", name } })),
    "已删除例行任务「每日巡检」",
  );
  // 旧消息：target 是名称时兜底，是 id 或空（查看列表）时照常显示工具调用
  assert.equal(routineEventText(call({})), "例行任务「每日巡检」已保存");
  assert.equal(
    routineEventText(call({ target: "0b6a3c52-6f0e-4d0e-9c43-1f1b2a3c4d5e" })),
    undefined,
  );
  assert.equal(routineEventText(call({ target: "" })), undefined);
  assert.equal(routineEventText(call({ state: "error" })), undefined);
  assert.equal(routineEventText(call({ state: "running" })), undefined);
  assert.equal(routineEventText(call({ tool: "bash", target: "ls" })), undefined);
});

test("授权与任务页按执行时区显示时间，未知时区退回明确的 UTC 时间", () => {
  const once = {
    kind: "once",
    at: Date.parse("2026-12-27T01:00:00Z"),
    timezone: "Asia/Shanghai",
  } as const;
  assert.match(scheduleText({ schedule: once })!, /09:00（Asia\/Shanghai）/);
  assert.match(
    scheduleText({ schedule: { ...once, timezone: "Invalid/Routine" } })!,
    /T01:00:00.000Z/,
  );
  assert.equal(scheduleText({}), undefined);
  assert.equal(
    scheduleText({
      schedule: { kind: "cron", cron: "0 9 * * *", text: "每天 09:00", timezone: "UTC" },
    }),
    "每天 09:00（UTC）",
  );
});
