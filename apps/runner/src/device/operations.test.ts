/** 以真实文件状态验证预检和执行的一致性、防重、取消与命令限制。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { DeviceAction, DeviceClientMessage } from "@minibot/protocol";
import { deviceOperations } from "./operations.ts";
import { createDevicePolicy, devicePaths } from "./policy.ts";
import { deviceState } from "./state.ts";

const supported = process.platform === "darwin" && !!process.getuid?.();
const scope = "a".repeat(64);

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(await realpath(tmpdir()), "minibot-device-operations-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "files");
  const home = join(base, "identity");
  await mkdir(root, { mode: 0o700 });
  await mkdir(home, { mode: 0o700 });
  const deviceId = randomUUID();
  const state = deviceState(home);
  const policy = await createDevicePolicy(
    root,
    ["read", "create", "update", "delete", "disk", "command"],
    deviceId,
  );
  const sent: DeviceClientMessage[] = [];
  const connection = () =>
    deviceOperations("http://127.0.0.1:1", deviceId, policy, state, (reply) => sent.push(reply));
  const device = connection();
  function message(operation: DeviceAction) {
    return {
      type: "device.prepare" as const,
      operationId: randomUUID(),
      deviceId,
      policyVersion: policy.policy.version,
      scope,
      expiresAt: Date.now() + 30_000,
      operation,
    };
  }
  async function prepare(input: ReturnType<typeof message>) {
    await device.receive(input);
    const result = sent.pop();
    assert(result?.type === "device.prepared" && result.ok);
    return {
      ...input,
      type: "device.execute" as const,
      fingerprint: result.fingerprint,
      deadline: Date.now() + 20_000,
    };
  }
  return { base, root, home, state, device, deviceId, connection, sent, message, prepare };
}

test("目录和目标变更、符号链接、硬链接及不匹配执行字段被拒绝", { skip: !supported }, async (t) => {
  const { base, root, device, sent, message, prepare } = await fixture(t);
  const outside = join(base, "outside");
  const sub = join(root, "sub");
  await mkdir(sub, { mode: 0o700 });
  await mkdir(outside, { mode: 0o700 });
  await writeFile(join(outside, "sales"), "私有测试标记");
  await writeFile(join(sub, "sales"), "原文件");
  await symlink(join(outside, "sales"), join(root, "symlink"));
  await link(join(outside, "sales"), join(root, "hardlink"));
  for (const path of ["symlink", "hardlink"]) {
    const read = message({ action: "read", path });
    await device.receive(read);
    assert.deepEqual(sent.pop(), {
      type: "device.prepared",
      operationId: read.operationId,
      ok: false,
      code: "denied",
    });
  }

  const approved = await prepare(
    message({ action: "update", path: "sub/sales", text: "获准内容" }),
  );
  for (const changed of [
    { ...approved, deviceId: randomUUID() },
    { ...approved, policyVersion: "b".repeat(64) },
    { ...approved, scope: "c".repeat(64) },
    { ...approved, expiresAt: approved.expiresAt + 1000 },
    { ...approved, fingerprint: "d".repeat(64) },
    { ...approved, deadline: approved.expiresAt + 1000 },
    {
      ...approved,
      operation: {
        ...approved.operation,
        action: "update" as const,
        path: "sub/sales",
        text: "未获准内容",
      },
    },
  ]) {
    await device.receive(changed);
    const rejected = sent.pop();
    assert(rejected?.type === "device.result" && rejected.outcome.kind === "error");
    assert.equal(await readFile(join(sub, "sales"), "utf8"), "原文件");
  }
  await rename(sub, join(root, "original"));
  await symlink(outside, sub);
  await device.receive(approved);
  const replaced = sent.pop();
  assert(replaced?.type === "device.result" && replaced.outcome.kind === "error");
  assert.equal(await readFile(join(outside, "sales"), "utf8"), "私有测试标记");
  assert.equal(await readFile(join(root, "original", "sales"), "utf8"), "原文件");

  const file = join(root, "target");
  await writeFile(file, "准备时的内容");
  const deletion = await prepare(message({ action: "delete", path: "target" }));
  await rename(file, join(root, "old-target"));
  await writeFile(file, "替换文件");
  await device.receive(deletion);
  assert.deepEqual(sent.pop(), {
    type: "device.result",
    operationId: deletion.operationId,
    outcome: { kind: "error", code: "changed" },
  });
  assert.equal(await readFile(file, "utf8"), "替换文件");
});

test(
  "文件新建、修改、删除和受限命令经过真实执行，重复和未知收据不重做",
  { skip: !supported },
  async (t) => {
    const { root, home, state, device, deviceId, connection, sent, message, prepare } =
      await fixture(t);
    const file = join(root, "sales");
    const create = await prepare(message({ action: "create", path: "sales", text: "一号" }));
    await assert.rejects(stat(file), { code: "ENOENT" });
    await Promise.all([device.receive(create), device.receive(create)]);
    assert.equal(await readFile(file, "utf8"), "一号");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(sent.splice(0), [
      { type: "device.result", operationId: create.operationId, outcome: { kind: "ok" } },
    ]);

    await writeFile(file, "本机修改");
    device.stop();
    const restarted = connection();
    await restarted.receive(create);
    assert.deepEqual(sent.pop(), {
      type: "device.result",
      operationId: create.operationId,
      outcome: { kind: "ok" },
    });
    assert.equal(await readFile(file, "utf8"), "本机修改");
    await restarted.receive({ ...create, deadline: create.deadline + 1 });
    assert.deepEqual(sent.pop(), {
      type: "device.result",
      operationId: create.operationId,
      outcome: { kind: "error", code: "invalid" },
    });

    async function execute(operation: DeviceAction) {
      const request = message(operation);
      await restarted.receive(request);
      const accepted = sent.pop();
      assert(accepted?.type === "device.prepared" && accepted.ok);
      await restarted.receive({
        ...request,
        type: "device.execute",
        deadline: Date.now() + 20_000,
        fingerprint: accepted.fingerprint,
      });
      const outcome = sent.pop();
      assert(outcome?.type === "device.result");
      return outcome.outcome;
    }
    assert.deepEqual(await execute({ action: "update", path: "sales", text: "新" }), {
      kind: "ok",
    });
    assert.equal(await readFile(file, "utf8"), "新");
    assert.deepEqual(await execute({ action: "delete", path: "sales" }), { kind: "ok" });
    await assert.rejects(stat(file), { code: "ENOENT" });
    assert.deepEqual(
      await execute({ action: "command", command: "/usr/bin/true", args: [], cwd: "." }),
      { kind: "command", text: "" },
    );
    const architecture = await execute({
      action: "command",
      command: "uname",
      args: ["-m"],
      cwd: ".",
    });
    assert.equal(architecture.kind, "command");
    assert.match(architecture.kind === "command" ? architecture.text : "", /^(arm64|x86_64|i386)$/);
    const report = await execute({ action: "command", command: "df", args: ["-h", "."], cwd: "." });
    assert.equal(report.kind, "command", JSON.stringify(report));
    assert.match(
      report.kind === "command" ? report.text : "",
      /^总计 [^/]+，可用 [^/]+，使用率 \d+%$/,
    );
    const arbitrary = message({
      action: "command",
      command: "sh",
      args: ["-c", "exit 0"],
      cwd: ".",
    });
    await restarted.receive(arbitrary);
    assert.deepEqual(sent.pop(), {
      type: "device.prepared",
      operationId: arbitrary.operationId,
      ok: false,
      code: "denied",
    });

    const disk = await execute({ action: "disk" });
    assert(disk.kind === "disk" && disk.total >= disk.available && disk.total > 0);
    assert.deepEqual(Object.keys(disk).toSorted(), ["available", "kind", "total"]);

    const pending = message({ action: "create", path: "unfinished", text: "可能已执行" });
    state.claim(deviceId, pending.operationId, scope, "a".repeat(64));
    await restarted.receive({ type: "device.query", operationId: pending.operationId, scope });
    assert.deepEqual(sent.pop(), {
      type: "device.result",
      operationId: pending.operationId,
      outcome: { kind: "unknown" },
    });
    await restarted.receive(pending);
    assert.deepEqual(sent.pop(), {
      type: "device.prepared",
      operationId: pending.operationId,
      ok: false,
      code: "invalid",
    });
    await assert.rejects(stat(join(root, "unfinished")), { code: "ENOENT" });
    const receipt = await readFile(
      join(home, "receipt-" + deviceId + "-" + create.operationId),
      "utf8",
    );
    assert(!receipt.includes("sales") && !receipt.includes("一号"));
  },
);

test("取消标记跨连接保留，过期请求和已取消请求均无副作用", { skip: !supported }, async (t) => {
  const { root, device, connection, sent, message, prepare } = await fixture(t);
  const approved = await prepare(
    message({ action: "create", path: "cancelled", text: "不能写入" }),
  );
  await device.receive({ type: "device.cancel", operationId: approved.operationId });
  device.stop();
  const restarted = connection();
  await restarted.receive(approved);
  assert.deepEqual(sent.pop(), {
    type: "device.result",
    operationId: approved.operationId,
    outcome: { kind: "error", code: "cancelled" },
  });
  await assert.rejects(stat(join(root, "cancelled")), { code: "ENOENT" });

  const request = message({ action: "disk" });
  await restarted.receive({ ...request, expiresAt: Date.now() - 1 });
  assert.deepEqual(sent.pop(), {
    type: "device.prepared",
    operationId: request.operationId,
    ok: false,
    code: "expired",
  });
});

test("拒绝身份与执行目录重叠、宽松根权限及根别名", { skip: !supported }, async (t) => {
  const { base, root, home, deviceId } = await fixture(t);
  assert.throws(() => devicePaths(root, join(root, "identity")));
  assert.throws(() => devicePaths(root, base));
  await symlink(root, join(base, "alias"));
  assert.throws(() => devicePaths(join(base, "alias"), home));
  await chmod(root, 0o755);
  await assert.rejects(createDevicePolicy(root, ["read"], deviceId));
});
