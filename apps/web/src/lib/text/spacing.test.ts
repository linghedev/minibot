import assert from "node:assert/strict";
import { test } from "node:test";
import { zh } from "./spacing.ts";

test("zh：名称挨着中文的那一端是英文或数字时留空格，是中文时不留", () => {
  assert.equal(zh`跟${"主机"}说点什么`, "跟主机说点什么");
  assert.equal(zh`跟${"file-server"}说点什么`, "跟 file-server 说点什么");
  assert.equal(zh`${"db-01"}上的 Bot`, "db-01 上的 Bot");
  assert.equal(zh`${"主机"}上的 Bot`, "主机上的 Bot");
  // 两端不一样：只在需要的那一端补
  assert.equal(zh`跟${"主机 2"}说点什么`, "跟主机 2 说点什么");
  assert.equal(zh`跟${"nas 备份"}说点什么`, "跟 nas 备份说点什么");
  assert.equal(zh`${3}条`, "3 条");
});

test("zh：挨着标点、括号、空字符串和句子两头时不补；已删除的 Bot 这种英文结尾的兜底名称照样补", () => {
  assert.equal(zh`发给${"file-server"}，打开后`, "发给 file-server，打开后");
  assert.equal(zh`删除「${"db-01"}」？`, "删除「db-01」？");
  assert.equal(zh`${"nas"}`, "nas");
  assert.equal(zh`住在${""}上`, "住在上");
  assert.equal(zh`${"已删除的 Bot"}的例行任务`, "已删除的 Bot 的例行任务");
  assert.equal(zh`退出 ${"OpenCode"}`, "退出 OpenCode");
});
