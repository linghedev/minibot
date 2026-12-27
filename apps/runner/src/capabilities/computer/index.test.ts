/** 通过合成的单次进程核对 Swift 协议、安装变更、输出限制和进程清理。 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { ComputerAction } from "@minibot/protocol";
import { checkComputer, createComputerDriver, requestComputerPermissions } from "./index.ts";

const window = {
  pid: 48,
  identity: "/Applications/TextEdit.app",
  windowId: "21",
  bounds: [10, -20, 100, 80],
} as const;
const access = {
  ownerId: "owner",
  memberId: "owner",
  memberName: "小林",
  botName: "助手",
  chatName: "测试",
  model: "test/model",
};
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2Nk+M/wHwAEAQH/IKkCkgAAAABJRU5ErkJggg==";
const bytes = Buffer.from(png, "base64");
const frame = {
  mime: "image/png" as const,
  width: 1,
  height: 1,
  digest: createHash("sha256").update(bytes).digest("hex"),
  axDigest: "b".repeat(64),
  inputs: ["7"],
};
const signal = new AbortController().signal;
const success = (result: unknown) => JSON.stringify({ v: 1, ok: true, result }) + "\n";

function action(step: ComputerAction["step"]): ComputerAction {
  return { action: "computer", appId: "com.apple.TextEdit", window: "周报.txt", step };
}

async function fixture(t: TestContext, body: string, timeoutMs?: number) {
  const folder = await mkdtemp(join(tmpdir(), "minibot-computer-test-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const executable = join(folder, "stub.cjs");
  const calls = join(folder, "calls");
  const script = `#!${process.execPath}
const fs = require("node:fs");
const input = fs.readFileSync(0, "utf8");
const request = JSON.parse(input);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({
  pid: process.pid, request, input, args: process.argv.slice(2), env: process.env, cwd: process.cwd()
}) + "\\n");
${body}
`;
  await writeFile(executable, script, { mode: 0o700 });
  let enabled: string | undefined = executable;
  let local = true;
  const driver = await createComputerDriver(executable, {
    enabled: async () => enabled,
    terminal: async () => local,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
  return {
    executable,
    script,
    calls,
    driver,
    enable: (value?: string) => {
      enabled = value;
    },
    setLocal: (value: boolean) => {
      local = value;
    },
  };
}

test("逐步传递同一窗口和帧及发起人，使用固定参数、空环境和标准输入 EOF", async (t) => {
  const stub = await fixture(
    t,
    `
const results = {
  observe: { kind: "window", window: ${JSON.stringify(window)} },
  screenshot: { kind: "image", data: ${JSON.stringify(png)}, frame: ${JSON.stringify(frame)} },
  input: { kind: "dispatched" }
};
process.stdout.write(JSON.stringify({v: 1, ok: true, result: results[request.action.step.kind]}) + "\\n");
`,
  );
  const observe = action({ kind: "observe" });
  const screenshot = action({ kind: "screenshot", windowId: randomUUID(), destination: "model" });
  const input = action({ kind: "input", frameId: randomUUID(), elementId: "7", text: "正文" });
  assert.deepEqual(await stub.driver(observe, {}, signal, access), { kind: "window", window });
  assert.deepEqual(await stub.driver(screenshot, { window }, signal, access), {
    kind: "image",
    bytes,
    frame,
  });
  assert.deepEqual(await stub.driver(input, { window, frame }, signal, access), {
    kind: "dispatched",
  });
  const records = (await readFile(stub.calls, "utf8"))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const requests = [
    { v: 1, op: "perform", action: observe, expected: {}, access },
    { v: 1, op: "perform", action: screenshot, expected: { window }, access },
    { v: 1, op: "perform", action: input, expected: { window, frame }, access },
  ];
  assert.deepEqual(
    records.map(({ pid, input: line, env, ...entry }) => {
      assert.ok(pid > 0);
      assert.equal(line, JSON.stringify(entry.request) + "\n");
      // macOS 会给新进程补上系统编码设置。
      assert.deepEqual(
        Object.keys(env).filter((key) => key !== "__CF_USER_TEXT_ENCODING"),
        [],
      );
      return entry;
    }),
    requests.map((request) => ({ request, args: ["--stdio"], cwd: "/" })),
  );
});

test("停用、换版本、同路径替换或离开本机终端都会拒绝派发", async (t) => {
  const stub = await fixture(t, "process.exitCode = 1;");
  const invoke = () => stub.driver(action({ kind: "observe" }), {}, signal, access);
  stub.setLocal(false);
  await assert.rejects(invoke, { message: "unavailable" });
  stub.setLocal(true);
  stub.enable();
  await assert.rejects(invoke, { message: "unavailable" });
  stub.enable(stub.executable + ".other");
  await assert.rejects(invoke, { message: "unavailable" });
  stub.enable(stub.executable);
  await writeFile(stub.executable + ".new", stub.script, { mode: 0o700 });
  await rename(stub.executable + ".new", stub.executable);
  await assert.rejects(invoke, { message: "unavailable" });
  await assert.rejects(readFile(stub.calls), { code: "ENOENT" });
});

test("发起人不是所有者或缺少执行绑定时不会启动组件", async (t) => {
  const stub = await fixture(t, "process.exitCode = 1;");
  await assert.rejects(
    stub.driver(action({ kind: "observe" }), {}, signal, { ...access, memberId: "other" }),
    { message: "denied" },
  );
  await assert.rejects(
    stub.driver(
      action({ kind: "click", frameId: randomUUID(), x: 0, y: 0 }),
      { window },
      signal,
      access,
    ),
    { message: "changed" },
  );
  await assert.rejects(readFile(stub.calls), { code: "ENOENT" });
});

test("拒绝畸形图片、错误响应和泄露进程输出的错误", async (t) => {
  const result = { kind: "image", data: png, frame };
  const responses = [
    {
      line: success({ ...result, frame: { ...frame, digest: "a".repeat(64) } }),
      message: "failed",
    },
    { line: success({ ...result, frame: { ...frame, width: 2 } }), message: "failed" },
    {
      line: success({ ...result, frame: { ...frame, inputs: ["7", "7"] } }),
      message: "无法核实电脑组件的响应。",
    },
    { line: success({ ...result, data: png.trimEnd() + " " }), message: "failed" },
    { line: success({ ...result, data: "A".repeat(2_796_208) }), message: "limit" },
    { line: success({ ...result, extra: "秘密正文" }), message: "无法核实电脑组件的响应。" },
    { line: success(result) + success(result), message: "无法核实电脑组件的响应。" },
    {
      line: success(result).replace('"ok":true', '"ok":false,"ok":true'),
      message: "无法核实电脑组件的响应。",
    },
    { line: '{"v":1,"ok":false,"code":"changed"}\n', message: "changed" },
    { line: '{"v":1,"ok":false,"code":"unknown"}\n', message: "无法核实电脑组件的响应。" },
  ];
  for (const { line, message } of responses) {
    const stub = await fixture(
      t,
      `process.stderr.write("私密输出"); process.stdout.write(${JSON.stringify(line)});`,
    );
    await assert.rejects(
      stub.driver(
        action({ kind: "screenshot", windowId: randomUUID(), destination: "model" }),
        { window },
        signal,
        access,
      ),
      { message },
    );
  }
});

test("超时、取消及标准错误超限终止进程，未知派发状态不重试", async (t) => {
  for (const failure of ["timeout", "abort", "overflow"]) {
    const stub = await fixture(
      t,
      `
if (${JSON.stringify(failure)} === "overflow") process.stderr.write("隐私".repeat(4096));
setInterval(() => {}, 1000);
`,
      failure === "timeout" ? 4000 : 10_000,
    );
    const abort = new AbortController();
    const attempt = assert.rejects(
      stub.driver(
        action({ kind: "click", frameId: randomUUID(), x: 0, y: 0 }),
        { window, frame },
        abort.signal,
        access,
      ),
      {
        message: "无法核实电脑组件的响应。",
      },
    );
    let record = "";
    for (let index = 0; index < 500 && !record.endsWith("\n"); index++) {
      record = await readFile(stub.calls, "utf8").catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return "";
        throw err;
      });
      if (!record.endsWith("\n")) await delay(10);
    }
    if (failure === "abort") abort.abort();
    await attempt;
    assert.ok(record.endsWith("\n"));
    const { pid } = JSON.parse((await readFile(stub.calls, "utf8")).trimEnd()) as { pid: number };
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  }
});

test("预先取消的自检和权限请求不会启动进程", async (t) => {
  const stub = await fixture(t, "process.exitCode = 1;");
  const abort = AbortSignal.abort();
  for (const probe of [checkComputer, requestComputerPermissions])
    assert.deepEqual(await probe(stub.executable, abort), {
      ok: false,
      lines: ["电脑组件检查已取消。"],
    });
  await assert.rejects(readFile(stub.calls), { code: "ENOENT" });
});
