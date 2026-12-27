import assert from "node:assert/strict";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { workspaceIsolationAvailable } from "./bash.ts";
import { truncate } from "./shared.ts";

const home = await mkdtemp(join(tmpdir(), "minibot-tools-"));
process.env.MINIBOT_HOME = home;
after(() => rm(home, { recursive: true, force: true }));
const { workspaceTools } = await import("./tools.ts");
const { importDeviceFile, workspaceDir, workspaceResourcesDir, writeWorkspaceResource } =
  await import("#machine/workspace.ts");
const dir = workspaceDir("alpha");
const tool = (name: string, botId = "alpha") =>
  workspaceTools(botId, "s1").find((t) => t.name === name)!;
const skip = !workspaceIsolationAvailable();
const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

test("bash 返回输出，退出码不为 0 时抛错", { skip }, async () => {
  assert.equal(await tool("bash").execute({ command: "echo 你好" }), "你好\n");
  await assert.rejects(
    tool("bash").execute({ command: "echo 坏了; exit 3" }),
    /坏了[\s\S]*退出码 3/,
  );
});

test("bash 禁止创建子进程，停止会结束命令", { skip }, async () => {
  await assert.rejects(tool("bash").execute({ command: "sleep 30 & wait" }), /fork/);
  const abort = new AbortController();
  const started = Date.now();
  const run = tool("bash").execute({ command: "exec /bin/sleep 30" }, abort.signal);
  setTimeout(() => abort.abort(), 250);
  await assert.rejects(run, /已停止/);
  assert.ok(Date.now() - started < 5000);
});

test("edit 只替换唯一的一处，不唯一或找不到时抛错", { skip }, async () => {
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

test("同一个文件上并行的几次 edit 都生效，不会互相覆盖", { skip }, async () => {
  const file = join(dir, "b.conf");
  await tool("write").execute({ path: file, content: "listen 9090;\nsize 200m;\nname a;\n" });
  await Promise.all([
    tool("edit").execute({ path: file, oldText: "listen 9090;", newText: "listen 8080;" }),
    tool("edit").execute({ path: file, oldText: "size 200m;", newText: "size 50m;" }),
    tool("edit").execute({ path: file, oldText: "name a;", newText: "name b;" }),
  ]);
  assert.equal(await readFile(file, "utf8"), "listen 8080;\nsize 50m;\nname b;\n");
});

test("工作区跨工具和任务复用，同名的另一个 Bot 文件独立", { skip }, async () => {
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
  assert.equal(await tool("bash").execute({ command: `exec /bin/cat ${quote(path)}` }), "1\n2\n3");
});

test("命令拒绝跨 Bot、宿主凭证、控制端口和宿主进程访问", { skip }, async (t) => {
  const fixtures = [
    join(home, "machine.json"),
    join(home, "pi", "auth.json"),
    join(workspaceDir("beta"), "marker"),
  ];
  for (const file of fixtures) {
    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, "PRIVATE_MARKER");
    await assert.rejects(
      tool("bash").execute({ command: `exec /bin/cat ${quote(file)}` }),
      /permitted/,
    );
  }
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  await assert.rejects(
    tool("bash").execute({ command: `echo forbidden > /dev/tcp/127.0.0.1/${port}` }),
  );
  assert.equal(connections, 0);
  t.mock.method(process as typeof process & { getuid: () => number }, "getuid", () => 0);
  assert.deepEqual(workspaceTools("alpha", "s1"), []);
});

test("命令进程不继承凭证，不能检查宿主进程或申请非工作区写入", { skip }, async () => {
  process.env.MINIBOT_SANDBOX_FIXTURE = "INHERITED_MARKER";
  try {
    assert.equal(
      await tool("bash").execute({ command: 'printf "%s" "${MINIBOT_SANDBOX_FIXTURE:-clean}"' }),
      "clean",
    );
  } finally {
    delete process.env.MINIBOT_SANDBOX_FIXTURE;
  }
  await assert.rejects(tool("bash").execute({ command: `kill -0 ${process.pid}` }), /permitted/);
  await assert.rejects(tool("bash").execute({ command: "exec /bin/ps -E -p " + process.pid }));
  await assert.rejects(
    tool("bash").execute({ command: `printf 'no' > ${quote(join(home, "machine.json"))}` }),
  );
  assert.equal(await readFile(join(home, "machine.json"), "utf8"), "PRIVATE_MARKER");
});

test("Bash 与文件工具都拒绝越界链接，资源只读，日志仅开放当前会话", { skip }, async () => {
  const bot = join(home, "bots", "alpha");
  const marker = join(bot, "memory.md");
  await writeFile(marker, "MEMORY");
  await mkdir(join(bot, "sessions"));
  await writeFile(join(bot, "sessions/s1.jsonl"), "ACTIVE_LOG");
  await writeFile(join(bot, "sessions/s2.jsonl"), "PRIVATE_LOG");
  await symlink(marker, join(dir, "alias"));
  await assert.rejects(tool("read").execute({ path: "alias" }), /无法打开普通文件/);
  await assert.rejects(
    tool("write").execute({ path: "alias", content: "changed" }),
    /无法打开普通文件/,
  );
  await assert.rejects(tool("bash").execute({ command: "exec /bin/cat alias" }), /permitted/);
  await assert.rejects(tool("bash").execute({ command: "echo changed > alias" }), /permitted/);
  assert.equal(await tool("read").execute({ path: marker }), "MEMORY");
  await tool("edit").execute({ path: marker, oldText: "MEMORY", newText: "UPDATED" });
  assert.equal(await readFile(marker, "utf8"), "UPDATED");
  assert.equal(await tool("read").execute({ path: join(bot, "sessions/s1.jsonl") }), "ACTIVE_LOG");
  await assert.rejects(tool("read").execute({ path: join(bot, "sessions/s2.jsonl") }), /超出/);
  await assert.rejects(
    tool("write").execute({ path: join(bot, "sessions/s1.jsonl"), content: "changed" }),
    /超出/,
  );
  const resource = await writeWorkspaceResource(
    "alpha",
    "skills/helper.sh",
    Buffer.from("echo data"),
  );
  assert.equal(await tool("read").execute({ path: resource }), "echo data");
  assert.equal(await tool("bash").execute({ command: `source ${quote(resource)}` }), "data\n");
  await assert.rejects(
    tool("bash").execute({ command: `echo changed > ${quote(resource)}` }),
    /permitted/,
  );
  await assert.rejects(
    tool("read", "beta").execute({
      path: join(workspaceResourcesDir("alpha"), "skills/helper.sh"),
    }),
    /超出/,
  );
});

test("硬链接不会被读写，目录替换期间不会接触外部文件", { skip }, async () => {
  const botId = "links";
  const work = workspaceDir(botId);
  await mkdir(work, { recursive: true });
  const outside = join(home, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "file"), "OUTSIDE");
  await link(join(outside, "file"), join(work, "hard"));
  await assert.rejects(tool("read", botId).execute({ path: "hard" }), /单链接/);
  await assert.rejects(tool("write", botId).execute({ path: "hard", content: "LEAK" }), /单链接/);
  await assert.rejects(tool("bash", botId).execute({ command: "exec /bin/cat hard" }), /硬链接/);
  await rm(join(work, "hard"));
  const flip = join(work, "flip");
  await mkdir(flip);
  await writeFile(join(flip, "file"), "INSIDE");
  const swap = (async () => {
    let replaced = 0;
    for (let i = 0; i < 30; i++) {
      const old = join(work, "old-" + i);
      await rename(flip, old);
      // 写入工具允许新建缺失的父目录，两个替换间隙都可能已经有了新的工作区目录。
      try {
        await symlink(outside, flip);
      } catch (error) {
        assert.equal((error as NodeJS.ErrnoException).code, "EEXIST");
        assert.ok((await lstat(flip)).isDirectory());
        continue;
      }
      replaced++;
      await rm(flip);
      try {
        await rename(old, flip);
      } catch (error) {
        assert.match((error as NodeJS.ErrnoException).code ?? "", /^(EEXIST|ENOTEMPTY)$/);
        assert.ok((await lstat(flip)).isDirectory());
      }
    }
    assert.ok(replaced > 0);
  })();
  const reads = Promise.allSettled(
    Array.from({ length: 8 }, () => tool("read", botId).execute({ path: "flip/file" })),
  );
  const writes = Promise.allSettled(
    Array.from({ length: 8 }, () =>
      tool("write", botId).execute({ path: "flip/file", content: "INSIDE" }),
    ),
  );
  const [results] = await Promise.all([reads, swap, writes]);
  for (const result of results) {
    if (result.status === "fulfilled") assert.equal(result.value, "INSIDE");
    else assert.doesNotMatch(String(result.reason), /OUTSIDE/);
  }
  await symlink(outside, join(work, "escaped"));
  await assert.rejects(tool("read", botId).execute({ path: "escaped/file" }));
  await assert.rejects(tool("write", botId).execute({ path: "escaped/file", content: "LEAK" }));
  assert.equal(await readFile(join(outside, "file"), "utf8"), "OUTSIDE");
});

test("设备文件原子创建，相同重传复用，拒绝不同内容或借链接写入", { skip }, async () => {
  const data = Buffer.from("已授权数据");
  const path = await importDeviceFile("alpha", "op1", "数据.csv", data);
  assert.equal(path, "device/op1/数据.csv");
  assert.equal(await importDeviceFile("alpha", "op1", "数据.csv", data), path);
  assert.equal(await tool("read").execute({ path }), data.toString());
  await assert.rejects(
    importDeviceFile("alpha", "op1", "数据.csv", Buffer.from("不同")),
    /内容不同/,
  );
  const where = join(dir, path);
  await rm(where);
  await symlink(join(home, "machine.json"), where);
  await assert.rejects(importDeviceFile("alpha", "op1", "数据.csv", data), /无法打开普通文件/);
  assert.equal(await readFile(join(home, "machine.json"), "utf8"), "PRIVATE_MARKER");
});

test("truncate 保留开头和结尾", () => {
  const out = truncate(`${"a".repeat(50)}${"b".repeat(50)}`, 30);
  assert.ok(out.startsWith("a".repeat(10)) && out.endsWith("b".repeat(20)));
  assert.match(out, /省略 70 个字符/);
});

test("Bash 不能列出、读取或改写设备副本，其他工作区文件仍可使用", { skip }, async () => {
  const botId = "device-scope";
  const work = workspaceDir(botId);
  const name = "synthetic-private-name.csv";
  const content = "synthetic-private-content";
  await mkdir(join(work, "DEVICE"), { recursive: true });
  const path = await importDeviceFile(botId, "op1", name, Buffer.from(content));
  await writeFile(join(work, "public.txt"), "合成普通文件");
  await symlink(path, join(work, "alias"));
  await symlink("device/op1", join(work, "directory-alias"));
  await symlink("directory-alias/" + name, join(work, "nested-alias"));
  await symlink("public.txt", join(work, "public-alias"));
  const bash = (command: string) => tool("bash", botId).execute({ command });
  for (const command of [
    "printf '%s\n' device/*/*",
    "exec /bin/ls -la device",
    "exec /bin/ls -la DEVICE",
    "exec /usr/bin/find . -type f",
    'folder=device; exec /bin/cat "$folder"/op1/*',
    "exec /bin/cat alias",
    "exec /bin/ls -l alias",
    "exec /bin/ls -l nested-alias",
    "exec /bin/ls -l directory-alias/",
    'set -- device/op1/*; printf changed > "$1"',
    "exec /bin/cp -R device output",
  ]) {
    try {
      const output = await bash(command);
      assert.doesNotMatch(String(output), new RegExp(name + "|" + content));
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error;
      assert.doesNotMatch(String(error), new RegExp(name + "|" + content));
    }
  }
  assert.equal(await tool("read", botId).execute({ path }), content);
  assert.equal(await bash("exec /bin/cat public.txt"), "合成普通文件");
  assert.equal(await bash("exec /bin/cat public-alias"), "合成普通文件");
  assert.match(String(await bash("exec /bin/ls -l public-alias")), /public-alias -> public.txt/);
  await assert.rejects(lstat(join(work, "output", "op1", name)), { code: "ENOENT" });
});
