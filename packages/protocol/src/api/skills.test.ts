import assert from "node:assert/strict";
import { test } from "node:test";
import { skillCommand } from "./skills.ts";

test("技能简写与 Pi 原生命令只认正文首词，群聊兼容前后的提及", () => {
  const bots = [{ name: "数据" }, { name: "数据 助手" }, { name: "研发" }];
  for (const text of [
    "/grill-me",
    " /skill:grill-me 讨论",
    "@数据 助手 @研发 /grill-me\n讨论",
    "/grill-me @研发",
  ])
    assert.equal(skillCommand(text, bots), "grill-me");
  for (const text of [
    "hello /grill-me",
    "@其他 /grill-me",
    "/home/user",
    "/skill:../demo",
    "//grill-me",
    "/",
    "/skill:",
    "/-foo",
    "/foo-",
    "/" + "a".repeat(65),
    "\n> /find-skills",
  ])
    assert.equal(skillCommand(text, bots), undefined);
  assert.equal(skillCommand("@数据 /grill-me", []), undefined);
});
