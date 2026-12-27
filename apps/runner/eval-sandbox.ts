/**
 * 仅由评测命令启动。macOS 不允许对已有策略的进程再次应用 Seatbelt，因此由这里分别
 * 启动评测沙箱里的 Runner 和生产沙箱里的工具。私有 IPC 只传工作区操作，不接收程序、环境或沙箱策略。
 * 此入口不随 Runner 发布。未建立 IPC、校验失败、隔离不可用时都不能直接执行命令。
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { workspaceTools } from "#tools/tools.ts";
import { workspaceProcess } from "#tools/workspace-process.ts";

const path = Type.String({ minLength: 1, maxLength: 4096, pattern: "^[^\\u0000]+$" });
const id = Type.String({ maxLength: 64 });
const request = Type.Union([
  Type.Object(
    {
      kind: Type.Literal("command"),
      work: path,
      resources: path,
      command: Type.String({ maxLength: 256 * 1024 }),
      timeout: Type.Number(),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("file"),
      allow: Type.Union([Type.Literal("literal"), Type.Literal("subpath")]),
      root: path,
      path,
      temp: Type.Optional(path),
      exclusive: Type.Optional(Type.Boolean()),
      mutate: Type.Optional(Type.Boolean()),
      input: Type.String({ maxLength: 30 * 1024 * 1024 }),
      outputBytes: Type.Optional(Type.Integer({ minimum: 1, maximum: 32 * 1024 * 1024 })),
    },
    { additionalProperties: false },
  ),
]);
const callSchema = Type.Object(
  { id, request: Type.Optional(request) },
  { additionalProperties: false },
);
const reply = Type.Object(
  { id, error: Type.Optional(Type.String()), value: Type.Optional(Type.String()) },
  { additionalProperties: false },
);

function validate(home: string, input: Parameters<typeof workspaceProcess.run>[0]) {
  function inside(file: string) {
    if (resolve(file) !== file) throw new Error("评测路径未规范化");
    return relative(home, file);
  }
  if (input.kind === "command") {
    if (
      !/^bots\/[\w-]+\/workspace$/.test(inside(input.work)) ||
      input.resources !== join(dirname(input.work), "workspace-resources") ||
      realpathSync(input.work) !== input.work ||
      realpathSync(input.resources) !== input.resources
    )
      throw new Error("评测命令越出测试工作区");
    return;
  }
  const root = inside(input.root);
  const file = inside(input.path);
  const bot = /^bots\/[\w-]+/.exec(file)?.[0];
  const writing = input.mutate || input.temp || input.exclusive;
  const permitted =
    input.allow === "literal"
      ? root === bot &&
        (file === bot + "/memory.md" ||
          (!writing && /^bots\/[\w-]+\/sessions\/[\w-]+\.jsonl$/.test(file)))
      : (file === root || file.startsWith(root + "/")) &&
        ((root === "builtin-skills" && !writing) ||
          /^bots\/[\w-]+\/(workspace|workspace-resources(\/attachments)?)$/.test(root));
  if (
    !permitted ||
    (input.temp &&
      (dirname(inside(input.temp)) !== bot + "/workspace-staging" ||
        !/^\.minibot-[\da-f-]+\.part$/.test(input.temp.split("/").at(-1)!)))
  )
    throw new Error("评测文件越出测试工作区");
}

function supervise() {
  const home = join(realpathSync(process.cwd()), ".minibot");
  if (process.env.MINIBOT_HOME !== home || !process.argv[2])
    throw new Error("缺少独立评测目录或隔离配置");
  const child = spawn(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      process.argv[2],
      process.execPath,
      "--import",
      import.meta.url,
      ...process.argv.slice(3),
    ],
    { stdio: ["inherit", "inherit", "inherit", "ipc"] },
  );
  const running = new Map<string, AbortController>();
  const stop = () => {
    for (const entry of running.values()) entry.abort();
    child.kill();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  child.on("exit", (code, signal) => {
    for (const entry of running.values()) entry.abort();
    process.exitCode = code ?? (signal === "SIGTERM" ? 0 : 1);
  });
  child.on("message", (message) => {
    if (!Value.Check(callSchema, message)) {
      stop();
      return;
    }
    const { id: operation, request: options } = message;
    if (!options) {
      running.get(operation)?.abort();
      return;
    }
    if (running.has(operation) || running.size >= 48) {
      stop();
      return;
    }
    const controller = new AbortController();
    running.set(operation, controller);
    void (async () => {
      try {
        validate(home, options);
        const value = await workspaceProcess.run(options, controller.signal);
        if (child.connected) child.send({ id: operation, value }, () => undefined);
      } catch (error) {
        if (child.connected)
          child.send(
            { id: operation, error: error instanceof Error ? error.message : "隔离工具失败" },
            () => undefined,
          );
      } finally {
        running.delete(operation);
      }
    })();
  });
}

function connect() {
  const pending = new Map<string, (error?: string, value?: string) => void>();
  process.on("message", (message) => {
    if (Value.Check(reply, message)) pending.get(message.id)?.(message.error, message.value);
  });
  process.on("disconnect", () => {
    for (const done of pending.values()) done("评测进程断开");
    process.exitCode = 1;
    process.kill(process.pid, "SIGTERM");
  });
  workspaceProcess.run = async (options, signal) => {
    signal?.throwIfAborted();
    if (!process.connected) throw new Error("未连接到评测进程");
    const operation = randomUUID();
    return new Promise<string>((accept, reject) => {
      const cancel = () => process.send?.({ id: operation }, () => undefined);
      const done = (error?: string, value?: string) => {
        signal?.removeEventListener("abort", cancel);
        pending.delete(operation);
        if (error !== undefined || value === undefined)
          reject(new Error(error ?? "评测进程未返回结果"));
        else accept(value);
      };
      pending.set(operation, done);
      signal?.addEventListener("abort", cancel, { once: true });
      process.send?.({ id: operation, request: options }, (error: Error | null) => {
        if (error) done(error.message);
      });
    });
  };
}

// 在花费模型额度前检查两个方向。Runner 不能写出评测目录，命令也不能读取同一评测目录中工作区以外的资料。
async function checkSandbox() {
  const name = randomUUID();
  const marker = join(process.cwd(), name);
  await assert.rejects(writeFile(join(dirname(process.cwd()), name), "denied", { flag: "wx" }), {
    code: "EPERM",
  });
  await writeFile(marker, "private", { flag: "wx" });
  try {
    const tools = workspaceTools(name, "probe");
    const call = (tool: string, args: Record<string, unknown>) =>
      tools.find((t) => t.name === tool)!.execute(args);
    await call("write", { path: "sample", content: "test" });
    assert.equal(await call("read", { path: "sample" }), "test");
    assert.equal(await call("bash", { command: "exec cat sample" }), "test");
    await assert.rejects(
      call("bash", { command: `exec cat ../../../../${name}` }),
      /permitted|denied/i,
    );
    await assert.rejects(
      workspaceProcess.run({
        kind: "command",
        work: process.cwd(),
        resources: process.cwd(),
        command: "echo",
        timeout: 1,
      }),
      /越出/,
    );
  } finally {
    await rm(marker, { force: true });
    await rm(join(process.cwd(), ".minibot", "bots", name), { force: true, recursive: true });
  }
}

if (process.send) {
  connect();
  await checkSandbox();
  process.channel?.unref();
} else supervise();
