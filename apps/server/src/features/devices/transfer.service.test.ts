// 设备上传只能使用一次，取消或长度异常时要释放中转容量，结果只能被原任务领取。
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEVICE_FILE_MAX } from "@minibot/protocol";
import { createTransfers } from "./transfer.service.ts";

test("上传凭证、原任务、实际长度和有效期互相独立，不能重复提交或延长有效期", async () => {
  const files = createTransfers();
  const reserve = (id: string) => files.reserve(id, "job", Date.now() + 5_000);
  const bytes = Buffer.from("abc");
  const stream = () => new Response(bytes).body;
  const auth = reserve("op");
  await assert.rejects(files.upload("op", "bad", 3, stream()));
  await assert.rejects(files.upload("other", auth, 3, stream()));
  await files.upload("op", auth, 3, stream());
  await assert.rejects(files.upload("op", auth, 3, stream()));
  assert.throws(() => files.get("op", "job"));
  assert.throws(() => files.commit("op", "report", 5));
  const receipt = files.commit("op", "report", 3);
  assert.equal(receipt.size, 3);
  assert.throws(() => files.commit("op", "another", 3));
  assert.throws(() => files.get("op", "else"));
  assert.deepEqual(files.get("op", "job"), bytes);
  files.end("job");
  assert.throws(() => files.get("op", "job"));
  const expired = files.reserve("late", "job", Date.now() - 1);
  await assert.rejects(files.upload("late", expired, 3, stream()));
  for (const length of [0, -1, 2, 4, DEVICE_FILE_MAX + 1, NaN]) {
    const token = reserve("short");
    await assert.rejects(files.upload("short", token, length, stream()));
    assert.throws(() => files.commit("short", "bad", length));
  }
  files.end("job");
});

test("最多同时中转十六份文件，撤销时取消进行中的读取，支持空文件", async () => {
  const files = createTransfers();
  const reserve = (id: string) => files.reserve(id, "j", Date.now() + 5_000);
  let cancelled = false;
  const upload = files.upload(
    "busy",
    reserve("busy"),
    1,
    new ReadableStream({
      cancel() {
        cancelled = true;
      },
    }),
  );
  for (let i = 0; i < 15; i++) reserve(String(i));
  assert.throws(() => reserve("extra"));
  files.discard("busy");
  await assert.rejects(upload);
  assert.ok(cancelled);
  await files.upload("empty", reserve("empty"), 0, null);
  files.commit("empty", "empty.txt", 0);
  assert.equal(files.get("empty", "j").length, 0);
  files.end("j");
});
