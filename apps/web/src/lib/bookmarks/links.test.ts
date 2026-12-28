/** 消息里常见的链接和标点组合。 */
import assert from "node:assert/strict";
import test from "node:test";
import { messageLinks } from "./links.ts";
test("提取多个链接，保留括号和参数，省略重复项和句末标点", () => {
  assert.deepEqual(
    messageLinks(
      "看[文档](https://wiki/a_(b))，再看 https://dash/?view=x&n=2#logs。https://wiki/a_(b)",
    ),
    [
      { title: "文档", url: "https://wiki/a_(b)" },
      { title: "dash", url: "https://dash/?view=x&n=2#logs" },
    ],
  );
  assert.deepEqual(messageLinks("无链接 https://、file:///demo"), []);
});
