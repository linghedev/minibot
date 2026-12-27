/** 按连接隔开排队，不能因为某次调用失败而让连接上的后续工作停住。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionQueue } from "./mcp-queue.ts";

test("相邻只读并行，写等待读，其他连接不等待，失败不影响后续操作", async () => {
  const run = connectionQueue();
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = run("one", true, async () => {
    order.push("读一");
    await gate;
  });
  const second = run("one", true, async () => {
    order.push("读二");
  });
  const failed = run("one", false, async () => {
    order.push("写");
    throw new Error("失败");
  });
  const last = run("one", true, async () => {
    order.push("读三");
  });
  await Promise.all([
    second,
    run("two", false, async () => {
      order.push("另一条");
    }),
  ]);
  assert.deepEqual(order, ["读一", "读二", "另一条"]);
  release();
  await assert.rejects(failed, /失败/);
  await Promise.all([first, last]);
  assert.deepEqual(order.slice(3), ["写", "读三"]);
});
