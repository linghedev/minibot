/** 搜索与分类要能同时生效，远端更新不应让成员卡在已消失的分类里。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { filterReplies } from "./canned-replies.logic.ts";

const issue = { id: "1", category: "协作", title: "提交 Issue", body: "请说明版本和复现步骤" };
const deploy = { id: "2", category: "部署", title: "安装", body: "请在 Issue 中附上日志" };
test("忽略大小写和首尾空白，在分类内搜索标题或正文", () => {
  const items = [issue, deploy];
  assert.deepEqual(filterReplies(items, "", " issue ").visible, items);
  assert.deepEqual(filterReplies(items, "部署", "ISSUE").visible, [deploy]);
  assert.deepEqual(filterReplies(items, "协作", "日志").visible, []);
});
test("分类已被移除时继续按正文查找", () => {
  assert.deepEqual(filterReplies([issue], "部署", "版本"), {
    category: "",
    categories: ["协作"],
    visible: [issue],
  });
});
