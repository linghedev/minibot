import assert from "node:assert/strict";
import { test } from "node:test";
import { presentBot } from "./bots.presenter.ts";
import type { BotRow } from "./bots.repository.ts";

const row: BotRow = {
  id: "b1",
  name: "备份助手",
  role: null,
  machineId: null,
  workspaceAssignment: "pending",
  prompt: "",
  model: null,
  thinking: "off",
  memory: "",
  memoryRevision: 0,
  memoryUpdatedAt: null,
  avatarShape: null,
  avatarColor: null,
  createdAt: new Date("2026-12-19T08:00:00Z"),
};

const pending = {
  chatId: "c1",
  running: false,
  workspace: { id: row.id, status: "pending" },
} as const;

test("空着的列（机器、模型、头像、记忆的改动时间）不写进结果", () => {
  assert.deepEqual(presentBot(row, pending), {
    id: "b1",
    name: "备份助手",
    workspace: pending.workspace,
    prompt: "",
    thinking: "off",
    chatId: "c1",
    memory: "",
    running: false,
  });
});

test("有值的列照写，记忆的改动时间转成毫秒；头像两列都有才写", () => {
  const updated = new Date("2026-12-19T09:00:00Z");
  const bot = presentBot(
    {
      ...row,
      machineId: "m1",
      model: "faux/m",
      memoryUpdatedAt: updated,
      avatarShape: "cloud",
      avatarColor: 4,
    },
    { ...pending, running: true, workspace: { id: row.id, status: "ready" } },
  );
  assert.deepEqual(
    [bot.machineId, bot.model, bot.memoryUpdatedAt, bot.avatar, bot.running],
    ["m1", "faux/m", updated.getTime(), { shape: "cloud", color: 4 }, true],
  );
  assert.equal(presentBot({ ...row, avatarShape: "cloud" }, pending).avatar, undefined);
});
