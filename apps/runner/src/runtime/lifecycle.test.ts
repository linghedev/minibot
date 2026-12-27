/** 验证取消和资源释放的顺序，以及清理失败时的收尾行为。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createLifetime } from "./lifecycle.ts";

test("先取消调用，再释放资源，信号内重复关闭只释放一次", async () => {
  const events: string[] = [];
  const lifetime = createLifetime(
    () => void events.push("释放"),
    () => assert.fail("不应有清理错误"),
  );
  lifetime.signal.addEventListener("abort", () => {
    events.push("取消");
    void lifetime.close();
  });
  const closing = lifetime.close();
  assert.deepEqual(events, ["取消"]);
  assert.equal(lifetime.close(), closing);
  await closing;
  assert.deepEqual(events, ["取消", "释放"]);
});

test("释放或记录诊断抛错都能结束关闭", async () => {
  const failure = new Error("资源关闭失败");
  for (const release of [
    () => {
      throw failure;
    },
    () => Promise.reject(failure),
  ]) {
    let reported = 0;
    const lifetime = createLifetime(release, () => {
      reported++;
      throw new Error("诊断输出不可用");
    });
    await lifetime.close();
    await lifetime.close();
    assert.equal(reported, 1);
    assert.equal(lifetime.signal.aborted, true);
  }
});
