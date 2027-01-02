import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { truncate } from "./shared.ts";

const home = await mkdtemp(join(tmpdir(), "minibot-tools-"));
process.env.MINIBOT_HOME = home;
after(() => rm(home, { recursive: true, force: true }));
const { workspaceTools } = await import("./tools.ts");
const { importDeviceFile, workspaceDir, writeWorkspaceResource } =
  await import("#machine/workspace.ts");
const dir = workspaceDir("alpha");
const tool = (name: string, botId = "alpha") => workspaceTools(botId).find((t) => t.name === name)!;
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    // 进程已经不在。
    return false;
  }
};
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

test("bash 返回输出，退出码不为 0 时抛错", async () => {
  assert.equal(await tool("bash").execute({ command: "echo 你好" }), "你好\n");
  await assert.rejects(
    tool("bash").execute({ command: "echo 坏了; exit 3" }),
    /坏了[\s\S]*退出码 3/,
  );
});

test("bash 能用管道和子进程，在工作区里执行，用得到本机的程序", async () => {
  const bash = tool("bash");
  assert.equal(await bash.execute({ command: "printf 'b\\na\\n' | sort | head -1" }), "a\n");
  assert.equal(String(await bash.execute({ command: "pwd -P" })).trim(), await realpath(dir));
  const node = `${quote(process.execPath)} -p '20 + 22'`;
  assert.equal(await bash.execute({ command: node }), "42\n");
  assert.equal(await bash.execute({ command: "true" }), "（没有输出）");
});

test("bash 停止和超时会结束整个进程组，保留已有的输出", async () => {
  const abort = new AbortController();
  const started = Date.now();
  const run = tool("bash").execute(
    { command: "sleep 30 & echo $! > child.pid; echo 开始; wait" },
    abort.signal,
  );
  setTimeout(() => abort.abort(), 1000);
  await assert.rejects(run, /开始[\s\S]*已停止/);
  const pid = Number(await readFile(join(dir, "child.pid"), "utf8"));
  assert.ok(pid > 0);
  // 被结束的进程要等系统回收，才查不到。
  for (let i = 0; i < 50 && alive(pid); i++) await new Promise((done) => setTimeout(done, 50));
  assert.ok(!alive(pid));
  await assert.rejects(tool("bash").execute({ command: "sleep 30", timeout: 1 }), /超时（1 秒）/);
  assert.ok(Date.now() - started < 10_000);
});

test("bash 正常结束后不等后台进程，也不结束它", async () => {
  const started = Date.now();
  const out = String(await tool("bash").execute({ command: "sleep 20 & echo $!" }));
  const pid = Number(out);
  try {
    assert.ok(Date.now() - started < 10_000);
    assert.ok(alive(pid));
  } finally {
    process.kill(pid, "SIGKILL");
  }
});

test("bash 输出过长时保留开头和结尾", async () => {
  const command = `${quote(process.execPath)} -e 'process.stdout.write("头" + "x".repeat(5e6) + "尾")'`;
  const out = String(await tool("bash").execute({ command }));
  assert.ok(out.startsWith("头") && out.endsWith("尾"));
  assert.match(out, /省略 \d+ 个字节/);
  assert.ok(out.length < 2.1 * 1024 * 1024);
});
test("edit 只替换唯一的一处，不唯一或找不到时抛错", async () => {
  const file = join(dir, "a.conf");
  await tool("write").execute({ path: file, content: "port=80\nhost=a\nhost=b\n" });
  await tool("edit").execute({ path: file, oldText: "port=80", newText: "port=$&8080" });
  assert.equal(await readFile(file, "utf8"), "port=$&8080\nhost=a\nhost=b\n");
  await assert.rejects(tool("edit").execute({ path: file, oldText: "host=", newText: "" }), /2 次/);
  await assert.rejects(
    tool("edit").execute({ path: file, oldText: "nope", newText: "" }),
    /没有找到/,
  );
});

test("同一个文件上并行的几次 edit 都生效，不会互相覆盖", async () => {
  const file = join(dir, "b.conf");
  await tool("write").execute({ path: file, content: "listen 9090;\nsize 200m;\nname a;\n" });
  await Promise.all([
    tool("edit").execute({ path: file, oldText: "listen 9090;", newText: "listen 8080;" }),
    tool("edit").execute({ path: file, oldText: "size 200m;", newText: "size 50m;" }),
    tool("edit").execute({ path: file, oldText: "name a;", newText: "name b;" }),
  ]);
  assert.equal(await readFile(file, "utf8"), "listen 8080;\nsize 50m;\nname b;\n");
});

test("工作区跨工具和任务复用，同名的另一个 Bot 文件独立", async () => {
  const path = "sub/临时.txt";
  await Promise.all([
    tool("write").execute({ path, content: "1\n2\n3" }),
    tool("write", "beta").execute({ path, content: "4\n5\n6" }),
  ]);
  assert.match(
    String(await tool("read").execute({ path, offset: 2, limit: 1 })),
    /^2\n\n（共 3 行，以上是第 2–2 行）/,
  );
  assert.equal(await tool("read", "beta").execute({ path }), "4\n5\n6");
  assert.equal(await tool("bash").execute({ command: `cat ${quote(path)}` }), "1\n2\n3");
});

test("命令不继承 runner 的 MINIBOT_ 设置", async () => {
  process.env.MINIBOT_TEST_SECRET = "INHERITED_MARKER";
  try {
    const command = 'printf "%s" "${MINIBOT_TEST_SECRET:-clean}"';
    assert.equal(await tool("bash").execute({ command }), "clean");
  } finally {
    delete process.env.MINIBOT_TEST_SECRET;
  }
});

test("文件工具能读写工作区以外的路径，改写时保留权限和链接", async () => {
  const outside = join(home, "service.conf");
  const alias = join(dir, "alias.conf");
  await writeFile(outside, "port=80\n");
  await chmod(outside, 0o640);
  await symlink(outside, alias);
  assert.equal(await tool("read").execute({ path: outside }), "port=80\n");
  await tool("edit").execute({ path: "alias.conf", oldText: "80", newText: "8080" });
  assert.equal(await readFile(outside, "utf8"), "port=8080\n");
  assert.equal((await stat(outside)).mode & 0o777, 0o640);
  await assert.rejects(tool("read").execute({ path: "nope" }), /nope 不存在/);
  await assert.rejects(tool("read").execute({ path: home }), /是一个目录/);
});

test("读命名管道时报错，不会一直等", { timeout: 10_000 }, async () => {
  await tool("bash").execute({ command: "mkfifo pipe" });
  await assert.rejects(tool("read").execute({ path: "pipe" }), /不是普通文件/);
  await rm(join(dir, "pipe"));
});

test("下载的脚本保留可执行位，可以直接运行", async () => {
  const script = Buffer.from("#!/bin/sh\necho data\n");
  const path = await writeWorkspaceResource("alpha", "skills/helper.sh", script, true);
  assert.equal(await tool("bash").execute({ command: quote(path) }), "data\n");
  await assert.rejects(writeWorkspaceResource("alpha", "../x", script), /资源路径无效/);
});

test("设备文件原子创建，相同重传复用，不同内容不覆盖", async () => {
  const data = Buffer.from("已授权数据");
  const path = await importDeviceFile("alpha", "op1", "数据.csv", data);
  assert.equal(path, join(home, "bots", "alpha", "device", "op1", "数据.csv"));
  assert.equal(await importDeviceFile("alpha", "op1", "数据.csv", data), path);
  assert.equal(await tool("read").execute({ path }), data.toString());
  await assert.rejects(
    importDeviceFile("alpha", "op1", "数据.csv", Buffer.from("不同")),
    /内容不同/,
  );
  assert.equal(await readFile(path, "utf8"), data.toString());
});

test("在工作区里搜索碰不到设备副本", async () => {
  await importDeviceFile("alpha", "op2", "私人.txt", Buffer.from("synthetic-private-content"));
  const found = await tool("bash").execute({
    command: "grep -r synthetic-private-content . || true; find . -name '私人*'",
  });
  assert.equal(found, "（没有输出）");
});

test("truncate 保留开头和结尾", () => {
  const out = truncate(`${"a".repeat(50)}${"b".repeat(50)}`, 30);
  assert.ok(out.startsWith("a".repeat(10)) && out.endsWith("b".repeat(20)));
  assert.match(out, /省略 70 个字符/);
});
