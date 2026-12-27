import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { type Job, type SkillBundle, parseRunnerMessage } from "@minibot/protocol";
import type { FeatureContext } from "./features.ts";
import { workspaceIsolationAvailable } from "#tools/bash.ts";

// `home.ts` 在加载时读 `MINIBOT_HOME`，所以先设好再加载被测的模块。
const home = await mkdtemp(join(tmpdir(), "minibot-skill-home-"));
process.env.MINIBOT_HOME = home;
after(() => rm(home, { recursive: true, force: true }));
const skip = !workspaceIsolationAvailable();
const { materialize, readSkillFolder, skillTool } = await import("./skill.ts");

const job: Job = {
  type: "job",
  jobId: "j1",
  sessionId: "s1",
  token: "tok",
  bot: { id: "b1", name: "主机", prompt: "" },
  model: { provider: "p", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "hi",
};

async function folder(name: string) {
  const root = join(home, "bots", job.bot.id, "workspace", name);
  await mkdir(join(root, "scripts"), { recursive: true });
  await mkdir(join(root, ".git", "objects"), { recursive: true });
  await writeFile(
    join(root, "SKILL.md"),
    `---\nname: ${name}\ndescription: 查磁盘\n---\n# 做法\n运行 scripts/top.sh\n`,
  );
  await writeFile(join(root, "scripts", "top.sh"), "#!/bin/sh\ndu -a\n");
  await chmod(join(root, "scripts", "top.sh"), 0o755);
  await writeFile(join(root, ".git", "objects", "x"), "git 的东西");
  return root;
}

// 记下请求并按路径回应的假 `fetch`。
function fakeFetch(respond: (url: string, init?: RequestInit) => Response) {
  const seen: { url: string; init?: RequestInit | undefined }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return respond(url, init);
  }) as typeof fetch;
  return { seen, restore: () => (globalThis.fetch = original) };
}

function context(calls: unknown[]): FeatureContext {
  return {
    job,
    serverUrl: "http://s",
    call: async (tool, args) => {
      const msg = { type: "call", jobId: "j1", callId: "c1", tool, args };
      assert.ok(parseRunnerMessage(JSON.stringify(msg)), JSON.stringify(args));
      calls.push(args);
      return { content: "好了" };
    },
  };
}

test("读文件夹：跳过 .git，记下可执行位，按路径排序", { skip }, async () => {
  const files = await readSkillFolder(job.bot.id, await folder("disk-check"));
  assert.deepEqual(
    files.map((f) => [f.path, f.executable]),
    [
      ["SKILL.md", false],
      ["scripts/top.sh", true],
    ],
  );
});

test("读文件夹：符号链接报错，不跟随；不是文件夹、不存在时报错", { skip }, async () => {
  const root = await folder("linked");
  const marker = join(home, "fixture");
  await writeFile(marker, "PRIVATE_MARKER");
  await symlink(marker, join(root, "hosts"));
  await assert.rejects(readSkillFolder(job.bot.id, root), /hosts 是符号链接/);
  await assert.rejects(readSkillFolder(job.bot.id, join(root, "SKILL.md")), /无法打开目录/);
  await assert.rejects(readSkillFolder(job.bot.id, join(root, "nope")), /无法打开目录/);
});

test("读文件夹：超过文件数、单个文件和合计大小的上限时报错", { skip }, async () => {
  const many = await folder("many");
  for (let i = 0; i < 200; i++) await writeFile(join(many, `f${i}`), "x");
  await assert.rejects(readSkillFolder(job.bot.id, many), /超过 200 个/);
  const big = await folder("big");
  await writeFile(join(big, "big.bin"), Buffer.alloc(5 * 1024 * 1024 + 1));
  await assert.rejects(readSkillFolder(job.bot.id, big), /单个文件最多 5 MB/);
  const total = await folder("total");
  for (const n of [1, 2]) await writeFile(join(total, `p${n}`), Buffer.alloc(4.5 * 1024 * 1024));
  await assert.rejects(readSkillFolder(job.bot.id, total), /合计超过 8 MB/);
});

test("写技能目录：先清空再写，恢复可执行位；路径逃出目录时不动原来的", async () => {
  const dir = join(home, "skills", "demo");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "old.txt"), "旧的");
  await materialize(dir, [
    { path: "SKILL.md", executable: false, content: Buffer.from("md") },
    { path: "scripts/a.sh", executable: true, content: Buffer.from("echo") },
  ]);
  assert.deepEqual((await readdir(dir)).toSorted(), ["SKILL.md", "scripts"]);
  assert.equal((await stat(join(dir, "scripts/a.sh"))).mode & 0o777, 0o755);
  assert.equal((await stat(join(dir, "SKILL.md"))).mode & 0o777, 0o644);
  await assert.rejects(
    materialize(dir, [{ path: "../evil", executable: false, content: Buffer.from("x") }]),
    /技能目录外面/,
  );
  assert.equal(await readFile(join(dir, "SKILL.md"), "utf8"), "md");
  // 临时目录清掉了。
  assert.deepEqual((await readdir(join(home, "skills"))).toSorted(), ["demo"]);
});

test("同一台机器上几个任务同时取用同一条技能：都成功，目录里是完整的一份，不留临时目录", async () => {
  const dir = join(home, "skills", "shared");
  const files = Array.from({ length: 30 }, (_, i) => ({
    path: `references/f${i}.md`,
    executable: false,
    content: Buffer.from(`第 ${i} 个`),
  }));
  const bundle = [{ path: "SKILL.md", executable: false, content: Buffer.from("md") }, ...files];
  for (let round = 0; round < 3; round++)
    await Promise.all(Array.from({ length: 6 }, () => materialize(dir, bundle)));
  assert.equal((await readdir(join(dir, "references"))).length, 30);
  const left = (await readdir(join(home, "skills"))).filter((name) => name.startsWith("shared"));
  assert.deepEqual(left, ["shared"]);
});

test("install：读文件夹、带着文件夹名上传、再发 call；归属不写就不带", { skip }, async () => {
  const root = await folder("disk-check");
  const calls: unknown[] = [];
  const http = fakeFetch(() => Response.json({ uploadId: "u1" }));
  try {
    const tool = skillTool(context(calls));
    assert.equal(await tool.execute({ action: "install", path: root }), "好了");
    assert.equal(await tool.execute({ action: "install", path: root, owner: "team" }), "好了");
  } finally {
    http.restore();
  }
  assert.equal(http.seen[0]!.url, "http://s/api/runner/skill-uploads");
  assert.equal((http.seen[0]!.init!.headers as Record<string, string>).authorization, "Bearer tok");
  const body = JSON.parse(String(http.seen[0]!.init!.body)) as SkillBundle;
  assert.equal(body.folder, "disk-check");
  assert.deepEqual(
    body.files.map((f) => f.path),
    ["SKILL.md", "scripts/top.sh"],
  );
  assert.deepEqual(calls, [
    { action: "install", uploadId: "u1" },
    { action: "install", uploadId: "u1", owner: "team" },
  ]);
});

test("install：上传被拒绝时把 server 的原因告诉模型", { skip }, async () => {
  const http = fakeFetch(() =>
    Response.json({ error: "一条技能最多 200 个文件" }, { status: 413 }),
  );
  try {
    const tool = skillTool(context([]));
    await assert.rejects(
      tool.execute({ action: "install", path: await folder("x") }),
      /上传技能失败：一条技能最多 200 个文件/,
    );
  } finally {
    http.restore();
  }
});

test(
  "use：先找自己的，没有再找团队的；写到对应目录，给出正文、目录和文件清单",
  { skip },
  async () => {
    const bundle: SkillBundle = {
      files: [
        {
          path: "SKILL.md",
          executable: false,
          data: Buffer.from(
            "---\nname: log-tail\ndescription: d\n---\n# 看日志\n运行 scripts/t.sh",
          ).toString("base64"),
        },
        { path: "scripts/t.sh", executable: true, data: Buffer.from("tail").toString("base64") },
      ],
    };
    const http = fakeFetch((url) =>
      url.endsWith("owner=team")
        ? Response.json(bundle)
        : Response.json({ error: "没有" }, { status: 404 }),
    );
    let out: string;
    try {
      out = String(await skillTool(context([])).execute({ action: "use", name: "log-tail" }));
    } finally {
      http.restore();
    }
    assert.deepEqual(
      http.seen.map((s) => s.url),
      [
        "http://s/api/runner/skills/log-tail?owner=bot",
        "http://s/api/runner/skills/log-tail?owner=team",
      ],
    );
    const parent = join(home, "bots", "b1", "workspace-resources", "skills", "team", "log-tail");
    const dir = join(parent, (await readdir(parent))[0]!);
    assert.match(out, /已取用技能 log-tail（团队共享的）/);
    assert.ok(out.includes(`文件都在 ${await realpath(dir)}`));
    assert.match(out, /- scripts\/t\.sh（4 字节，可执行）/);
    assert.match(out, /---- SKILL.md 正文 ----\n# 看日志\n运行 scripts\/t\.sh$/);
    assert.equal((await stat(join(dir, "scripts/t.sh"))).mode & 0o777, 0o700);
  },
);

test("use：Bot 自己的写到它自己的目录；都没有时报错；名字不合法时不发请求", { skip }, async () => {
  const bundle = { files: [{ path: "SKILL.md", executable: false, data: "" }] };
  const http = fakeFetch((url) =>
    url.includes("/mine?") ? Response.json(bundle) : Response.json({}, { status: 404 }),
  );
  try {
    const tool = skillTool(context([]));
    assert.match(String(await tool.execute({ action: "use", name: "mine" })), /你自己的/);
    const parent = join(home, "bots", "b1", "workspace-resources", "skills", "bot", "mine");
    assert.ok((await stat(join(parent, (await readdir(parent))[0]!, "SKILL.md"))).isFile());
    await assert.rejects(tool.execute({ action: "use", name: "nope" }), /没有你能用的技能 nope/);
    await assert.rejects(tool.execute({ action: "use", name: "../x" }), /没有叫 \.\.\/x 的技能/);
    assert.equal(http.seen.length, 3);
  } finally {
    http.restore();
  }
});

test("use：server 给的路径逃出目录时整条拒绝", { skip }, async () => {
  const http = fakeFetch(() =>
    Response.json({ files: [{ path: "../../evil", executable: false, data: "" }] }),
  );
  try {
    await assert.rejects(
      skillTool(context([])).execute({ action: "use", name: "evil" }),
      /不合法的路径/,
    );
  } finally {
    http.restore();
  }
});

test("list、remove、move 经 call；缺参数时不发", async () => {
  const calls: unknown[] = [];
  const tool = skillTool(context(calls));
  await tool.execute({ action: "list" });
  await tool.execute({ action: "remove", name: " a ", owner: "team" });
  await tool.execute({ action: "move", name: "a", to: "team" });
  await assert.rejects(tool.execute({ action: "move", name: "a" }), /move 需要 to/);
  await assert.rejects(tool.execute({ action: "remove" }), /remove 需要 name/);
  assert.deepEqual(calls, [
    { action: "list" },
    { action: "remove", name: "a", owner: "team" },
    { action: "move", name: "a", to: "team" },
  ]);
});

test("内置参考文件只按登记的路径读取，同名成员技能和归属不能改读其他内容", async () => {
  const tool = skillTool({
    job: { ...job, skills: [{ name: "minibot", owner: "bot", description: "同名技能" }] },
    serverUrl: "http://s",
    call: async () => assert.fail("内置参考文件不能发给 server"),
  });
  const reference = (path: string) =>
    tool.execute({ action: "reference", path, name: "minibot", owner: "bot" });
  for (const [path, expected] of [
    ["references/deliver.md", /交付文件/],
    ["references/office.md", /原件/],
    ["references/browser.md", /登录/],
    ["references/computer.md", /设备所有者/],
    ["references/find-skills.md", /skills\.sh/],
    ["references/grill-me.md", /分轮追问/],
  ] as const) {
    const content = await reference(path);
    assert.ok(typeof content === "string");
    assert.match(content, expected);
  }
  for (const path of [
    "",
    "SKILL.md",
    "summary.md",
    "../summary.md",
    "references/../SKILL.md",
    "/etc/passwd",
    "__proto__",
    "constructor",
  ]) {
    await assert.rejects(reference(path), /没有这个内置参考文件/);
  }
});

test("草案只发流程和本次调用编号，不能用工具参数代替成员确认", async () => {
  const seen: unknown[] = [];
  const tool = skillTool({
    ...context([]),
    call: async (_name, args) => {
      seen.push(args);
      return { content: "尚未保存" };
    },
  });
  const draft = {
    action: "draft",
    name: "report",
    description: "简报",
    inputs: "日期",
    steps: "计算",
    exceptions: "无数据说明",
    example: "周一有三项",
  };
  await tool.execute({ ...draft, owner: "team", toolCallId: "fake" }, undefined, "trusted");
  assert.deepEqual(seen, [{ ...draft, toolCallId: "trusted" }]);
  await assert.rejects(tool.execute({ ...draft, example: "" }, undefined, "bad"), /草案需要/);
});
