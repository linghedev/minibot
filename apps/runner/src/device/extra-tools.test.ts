/** 以临时仓库和合成文档验证设备端新增的只读操作。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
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
import { after, test, type TestContext } from "node:test";
import {
  DEVICE_FILE_MAX,
  deviceCommand,
  validCommandOutput,
  type DeviceAction,
} from "@minibot/protocol";
import { runProcess } from "#runtime/process.ts";
import { deviceGitProgram } from "./process.ts";

const fixtures = await mkdtemp(join(await realpath(tmpdir()), "minibot-device-tools-"));
process.env.MINIBOT_HOME = join(fixtures, "runner");
after(() => rm(fixtures, { recursive: true, force: true }));

const { prepareExtraTool, executeExtraTool } = await import("./extra-tools.ts");
const { createDevicePolicy, prepareDeviceOperation, executeDeviceOperation } =
  await import("./policy.ts");

const supported = process.platform === "darwin" && !!process.getuid?.() && !!process.geteuid?.();
const gitProgram = deviceGitProgram();
const officePython = process.env.MINIBOT_TEST_OFFICE_PYTHON;
const status = { action: "git", op: "status", cwd: "repo" } as const;
const signal = () => AbortSignal.timeout(15_000);
const deadline = () => Date.now() + 15_000;

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(fixtures, "case-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "root");
  await mkdir(root, { mode: 0o700 });
  const capabilities = gitProgram ? (["git", "command"] as const) : (["command"] as const);
  const local = await createDevicePolicy(root, [...capabilities], randomUUID());
  const repo = join(root, "repo");
  await mkdir(repo, { mode: 0o700 });
  return { base, root, local, repo };
}

function git(repo: string, args: string[]) {
  assert(gitProgram);
  return runProcess({
    command: gitProgram,
    args,
    cwd: repo,
    env: { LANG: "C.UTF-8", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  });
}

async function init(repo: string) {
  await git(repo, ["init", "-qb", "main", "--template="]);
  await writeFile(join(repo, "tracked.txt"), "初始内容");
  await git(repo, ["add", "--", "tracked.txt"]);
  await git(repo, [
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.test",
    "commit",
    "-qm",
    "合成记录",
  ]);
}

test(
  "Git 读取真实仓库的状态、历史和分支，保留索引并禁止配置指定的后台程序",
  { skip: !gitProgram },
  async (t) => {
    const { base, local, repo } = await fixture(t);
    const log = { ...status, op: "log" } as const;
    await git(repo, ["init", "-qb", "main", "--template="]);
    const empty = await prepareExtraTool(local, log, signal());
    assert.deepEqual(await executeExtraTool(local, log, empty.fingerprint, deadline(), signal()), {
      kind: "text",
      text: "仓库还没有提交。",
    });
    await init(repo);
    const marker = join(base, "marker");
    const monitor = join(repo, "monitor.sh");
    await writeFile(monitor, `#!/bin/sh\nprintf invoked > "${marker}"\n`, { mode: 0o700 });
    await git(repo, ["config", "core.fsmonitor", monitor]);
    await writeFile(join(repo, "tracked.txt"), "已修改");
    await writeFile(join(repo, "new.txt"), "新文件");
    await git(repo, ["branch", "local-review"]);
    const index = join(repo, ".git", "index");
    const before = await readFile(index);

    for (const [op, expected] of [
      ["status", /## main\n M tracked\.txt\n(?:\?\? .*\n)*\?\? new\.txt/],
      ["log", /^[a-f0-9]{7,64} 合成记录$/],
      ["branch", /^  local-review\n\* main$/],
    ] as const) {
      const operation = { ...status, op };
      const prepared = await prepareExtraTool(local, operation, signal());
      assert.equal(prepared.target, repo);
      const result = await executeExtraTool(
        local,
        operation,
        prepared.fingerprint,
        deadline(),
        signal(),
      );
      assert.equal(result.kind, "text");
      assert.match(result.text, expected);
    }
    assert.deepEqual(await readFile(index), before);
    await assert.rejects(stat(marker), { code: "ENOENT" });

    await git(repo, [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.test",
      "commit",
      "--allow-empty",
      "-qm",
      "🧪".repeat(13_000),
    ]);
    const prepared = await prepareExtraTool(local, log, signal());
    const result = await executeExtraTool(local, log, prepared.fingerprint, deadline(), signal());
    assert.equal(result.kind, "text");
    assert.ok(result.text.length <= 24_000);
    assert.match(result.text, /（已截断）$/u);
    assert.doesNotMatch(result.text, /\p{Cs}/u);
  },
);

test(
  "Git 拒绝父目录发现、目录替换、跨目录配置、外部对象库和硬链接",
  { skip: !gitProgram },
  async (t) => {
    const { base, root, local, repo } = await fixture(t);
    await init(repo);
    const child = join(repo, "child");
    await mkdir(child);
    await assert.rejects(prepareExtraTool(local, { ...status, cwd: "repo/child" }, signal()), {
      code: "denied",
    });
    await symlink(repo, join(root, "repo-link"));
    await assert.rejects(prepareExtraTool(local, { ...status, cwd: "repo-link" }, signal()), {
      code: "denied",
    });
    const prepared = await prepareExtraTool(local, status, signal());
    const original = join(root, "original");
    await rename(repo, original);
    await mkdir(repo, { mode: 0o700 });
    await init(repo);
    await assert.rejects(
      executeExtraTool(local, status, prepared.fingerprint, deadline(), signal()),
      { code: "changed" },
    );

    const external = join(base, "external.cfg");
    await writeFile(external, "[core]\n\tbare = true\n");
    let fresh = await prepareExtraTool(local, status, signal());
    await git(repo, ["config", "include.path", external]);
    await assert.rejects(executeExtraTool(local, status, fresh.fingerprint, deadline(), signal()), {
      code: "failed",
    });
    await git(repo, ["config", "--unset", "include.path"]);
    const alternates = join(repo, ".git", "objects", "info", "alternates");
    await writeFile(alternates, join(original, ".git", "objects") + "\n");
    const log = { ...status, op: "log" } as const;
    fresh = await prepareExtraTool(local, log, signal());
    await assert.rejects(executeExtraTool(local, log, fresh.fingerprint, deadline(), signal()), {
      code: "denied",
    });
    await rm(alternates);
    await link(external, join(repo, "linked"));
    fresh = await prepareExtraTool(local, status, signal());
    await assert.rejects(executeExtraTool(local, status, fresh.fingerprint, deadline(), signal()), {
      code: "denied",
    });
    await assert.rejects(
      executeExtraTool(local, status, fresh.fingerprint, Date.now() - 1, signal()),
      { code: "expired" },
    );
    await assert.rejects(prepareExtraTool(local, status, AbortSignal.abort()), {
      code: "cancelled",
    });
  },
);

test("Office 预检和执行复用设备文件的权限、指纹和大小上限", { skip: !supported }, async (t) => {
  const { base, root, local } = await fixture(t);
  const operation = { action: "office", path: "sample.docx" } as const;
  const source = join(root, operation.path);
  await assert.rejects(prepareExtraTool(local, operation, signal()), { code: "denied" });
  local.policy.capabilities.push("office");
  await assert.rejects(prepareExtraTool(local, operation, signal()), { code: "unavailable" });
  local.officePython = join(base, "missing-python");
  const external = join(base, "external.docx");
  await writeFile(external, "合成样本");
  await symlink(external, source);
  await assert.rejects(prepareExtraTool(local, operation, signal()), { code: "denied" });
  await rm(source);
  await link(external, source);
  await assert.rejects(prepareExtraTool(local, operation, signal()), { code: "denied" });
  await rm(source);
  await writeFile(source, Buffer.alloc(DEVICE_FILE_MAX + 1));
  await assert.rejects(prepareExtraTool(local, operation, signal()), { code: "limit" });
  await writeFile(source, "合成样本");
  const prepared = await prepareExtraTool(local, operation, signal());
  await writeFile(source, "审批以后改了内容");
  await assert.rejects(
    executeExtraTool(local, operation, prepared.fingerprint, deadline(), signal()),
    { code: "changed" },
  );
});

test(
  "Office 在设备端读取三种合成文档的摘要，不创建 Bot 工作区",
  { skip: !supported || !officePython },
  async (t) => {
    assert(officePython);
    const { root, local } = await fixture(t);
    local.policy.capabilities.push("office");
    local.officePython = officePython;
    await runProcess({
      command: officePython,
      args: [
        "-I",
        "-B",
        "-c",
        `
from docx import Document
from openpyxl import Workbook
from pptx import Presentation
doc = Document()
doc.add_paragraph("设备文档示例")
doc.save("sample.docx")
book = Workbook()
book.active["A1"] = "设备表格示例"
book.save("sample.xlsx")
slides = Presentation()
slide = slides.slides.add_slide(slides.slide_layouts[0])
slide.shapes.title.text = "设备幻灯片示例"
slides.save("sample.pptx")
`,
      ],
      cwd: root,
      env: { LANG: "en_US.UTF-8" },
    });
    for (const [extension, expected] of [
      ["docx", /设备文档示例/],
      ["xlsx", /设备表格示例/],
      ["pptx", /设备幻灯片示例/],
    ] as const) {
      const operation = { action: "office", path: `sample.${extension}` } as const;
      const prepared = await prepareExtraTool(local, operation, signal());
      const result = await executeExtraTool(
        local,
        operation,
        prepared.fingerprint,
        deadline(),
        signal(),
      );
      assert.equal(result.kind, "text");
      assert.match(result.text, expected);
    }
    await assert.rejects(stat(join(fixtures, "runner", "bots")), { code: "ENOENT" });
  },
);

type Command = Extract<DeviceAction, { action: "command" }>;

const diagnostics = [
  [{ command: "date", args: ["-u"] }, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/],
  [{ command: "uname", args: ["-s"] }, /^Darwin$/],
  [{ command: "sw_vers", args: ["-productVersion"] }, /^\d+\.\d+(?:\.\d+)?$/],
] satisfies [Pick<Command, "command" | "args">, RegExp][];

test("诊断命令逐项校验参数和输出，拒绝其他参数与多余输出", () => {
  for (const [input] of diagnostics) {
    const action: Command = { action: "command", cwd: ".", ...input };
    assert.ok(deviceCommand(action));
    assert.equal(deviceCommand({ ...action, args: [...action.args, ";"] }), undefined);
    assert.equal(validCommandOutput(action, "Darwin\n"), false);
  }
  assert.equal(
    validCommandOutput({ action: "command", command: "uname", args: ["-s"], cwd: "." }, "arm64"),
    false,
  );
});

test("设备在现有命令入口执行三条新增诊断命令", { skip: !supported }, async (t) => {
  const { local } = await fixture(t);
  for (const [input, output] of diagnostics) {
    const action: Command = { action: "command", cwd: ".", ...input };
    const prepared = await prepareDeviceOperation(local, action, signal());
    const result = await executeDeviceOperation(
      local,
      action,
      prepared.fingerprint,
      deadline(),
      signal(),
      () => {
        throw new Error("诊断命令不能上传文件");
      },
    );
    assert.equal(result.kind, "command");
    assert.match(result.text, output);
  }
});
