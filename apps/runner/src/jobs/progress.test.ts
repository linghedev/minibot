/** 重复操作只提示和停止后续模型请求，不撤销和跳过已经提交的操作。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { progressGuard } from "./progress.ts";

test("两步循环、参数顺序、插话、轮询、变化和私有数据", () => {
  const guard = progressGuard((n) => (n === "browser" ? "private" : "public"));
  const run = (name: string, result: string = "结果", id = 0) => {
    guard.start([{ name, id: String(id), arguments: id % 2 ? { a: 1, b: 2 } : { b: 2, a: 1 } }]);
    return guard.finish(String(id), name, result, false);
  };
  for (let i = 0; i < 10; i++) {
    run("first", "固定", i);
    const warning = run("second", "结果", i);
    if (i === 2) assert.match(warning ?? "", /重复/);
  }
  assert.equal(guard.stopped, true);
  guard.reset();
  for (let i = 0; i < 10; i++) run("read_item", String(i), i);
  for (let i = 0; i < 10; i++) run("mcp__demo__get_status");
  for (let i = 0; i < 10; i++) run("browser");
  assert.equal(guard.stopped, false);
});

test("只变结果编号时仍能识别循环，摘录相同但后半段更新时继续", () => {
  const guard = progressGuard(() => "public");
  const requests = (key: string, i: number) => {
    const name = "mcp__shop__items";
    const id = String(i);
    guard.start([{ name, id, arguments: {} }]);
    guard.finish(
      id,
      name,
      JSON.stringify({ resultId: "mcp_" + id, fingerprint: key, excerpt: "同一段" }),
      false,
    );
  };
  for (let i = 0; i < 7; i++) requests(String(i), i);
  assert.equal(guard.stopped, false);
  for (let i = 0; i < 5; i++) requests("重复", i);
  assert.equal(guard.stopped, true);
});
