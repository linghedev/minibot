import assert from "node:assert/strict";
import { test } from "node:test";
import { helloSchema, PROTOCOL_VERSION, REJECT_REASON } from "./handshake.ts";

test("拒绝的原因放得进 WebSocket 的关闭帧（最多 123 个字节）", () => {
  for (const reason of Object.values(REJECT_REASON))
    assert.ok(Buffer.byteLength(reason) <= 123, reason);
});

test("额外工作环境可以用专用密钥首次登记，也可持原凭证重新授权", () => {
  const hello = {
    type: "hello",
    protocol: PROTOCOL_VERSION,
    machineId: "work-runner",
    name: "工作环境",
    os: "linux",
    arch: "x64",
    version: "1",
    host: false,
    running: [],
  };
  assert.equal(helloSchema.safeParse(hello).success, false);
  assert.equal(helloSchema.safeParse({ ...hello, workspaceKey: "   " }).success, false);
  const newWorkspace = { ...hello, workspaceKey: "workspace-key" };
  assert.deepEqual(helloSchema.parse(newWorkspace), newWorkspace);
  const existingWorkspace = { ...newWorkspace, credential: "original-credential" };
  assert.deepEqual(helloSchema.parse(existingWorkspace), existingWorkspace);
  assert.equal(helloSchema.safeParse({ ...existingWorkspace, joinKey: "team-key" }).success, false);
});
