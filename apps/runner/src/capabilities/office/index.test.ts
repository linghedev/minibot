/** 在独立的临时数据目录验证 Office 能力及其系统隔离。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { after, test } from "node:test";
import { officeArgsSchema, officeConversions } from "@minibot/protocol";
import { runProcess } from "#runtime/process.ts";
import { workspaceIsolationAvailable } from "#tools/bash.ts";
import { officeFixture as fixture, zipOfficeFixture } from "./fixture.ts";

const temporary = await mkdtemp("/tmp/minibot-office-test-");
const home = join(temporary, "home");
await mkdir(home, { mode: 0o700 });
process.env.MINIBOT_HOME = home;
after(() => rm(temporary, { recursive: true, force: true }));

const { checkOffice, createOffice } = await import("./index.ts");
const { inspectOfficeArchive } = await import("./files.ts");
const { installedPath, runOfficeProcess, withOfficeScratch } = await import("./sandbox.ts");
const { storeWorkspaceOutput, workspaceDir, writeWorkspaceResource } =
  await import("#machine/workspace.ts");
const skip = !workspaceIsolationAvailable();
const botId = "office-test";
const sessionId = "s1";
const python = process.env.MINIBOT_TEST_OFFICE_PYTHON;
const dsoffice = process.env.MINIBOT_TEST_DSOFFICE;

test("自检只返回固定诊断，取消原因和安装路径不出现在结果中", async () => {
  const options = { python: join(temporary, "missing"), dsoffice: join(temporary, "missing") };
  assert.deepEqual(await checkOffice({}), {
    ok: false,
    lines: ["请先安装并启用 office 或 office-render 组件。"],
  });
  assert.deepEqual(await checkOffice(options, AbortSignal.abort(temporary)), {
    ok: false,
    lines: ["Office 自检已取消。"],
  });
  if (skip) return;
  assert.deepEqual(await checkOffice(options), {
    ok: false,
    lines: [
      "Office 读写失败。请检查或重新安装 office 组件。",
      "Office 渲染失败。请检查或重新安装 office-render 组件。",
    ],
  });
  const stop = new AbortController();
  const result = checkOffice(options, stop.signal);
  stop.abort(temporary);
  assert.deepEqual(await result, { ok: false, lines: ["Office 自检已取消。"] });
});

test("隔离临时目录在失败和取消后删除", { skip }, async () => {
  const stop = new AbortController();
  for (const cancel of [false, true]) {
    let path = "";
    await assert.rejects(
      withOfficeScratch(async (scratch) => {
        path = scratch.root;
        assert.equal((await stat(path)).mode & 0o777, 0o700);
        const input = join(scratch.incoming, "sample.docx");
        await writeFile(input, cancel ? zipOfficeFixture(fixture) : Buffer.from("invalid"));
        const checked = inspectOfficeArchive(scratch, { path: input, format: "docx" }, stop.signal);
        if (cancel) stop.abort();
        await checked;
      }),
      cancel ? /已取消/ : /归档结构/,
    );
    await assert.rejects(stat(path), { code: "ENOENT" });
  }
});

test("自检可独立使用固定 Python", { skip: skip || !python, timeout: 60_000 }, async () => {
  assert.deepEqual(await checkOffice({ python }), {
    ok: true,
    lines: ["Office 读写通过（DOCX、XLSX、PPTX）。"],
  });
});

test("自检可独立渲染合成文档", { skip: skip || !dsoffice, timeout: 60_000 }, async () => {
  const options = { dsoffice, node: process.execPath };
  assert.deepEqual(await checkOffice(options), {
    ok: true,
    lines: ["Office 渲染通过。"],
  });
  assert.deepEqual(await checkOffice({ ...options, python: join(temporary, "missing") }), {
    ok: false,
    lines: ["Office 读写失败。请检查或重新安装 office 组件。", "Office 渲染通过。"],
  });
});

test(
  "自检用两个引擎验证公式重算结果",
  { skip: skip || !python || !dsoffice, timeout: 90_000 },
  async () => {
    assert.deepEqual(await checkOffice({ python, dsoffice, node: process.execPath }), {
      ok: true,
      lines: [
        "Office 读写通过（DOCX、XLSX、PPTX）。",
        "Office 渲染通过。",
        "Office 公式重算通过（21 × 2 = 42）。",
      ],
    });
  },
);

test("只接受各格式的操作及字段，转换目标与模型参数一致", () => {
  for (const [format, targets] of Object.entries(officeConversions)) {
    for (const target of targets)
      assert.ok(
        officeArgsSchema.safeParse({
          op: "convert",
          path: `文件.${format.toUpperCase()}`,
          format: target,
        }).success,
      );
  }
  for (const example of [
    { op: "convert", path: "file.xlsx", format: "csv" },
    { op: "convert", path: "file.xlsx", format: "odt" },
    { op: "read", path: "../file.docx" },
    { op: "render", path: "file.xlsx", sheet: "Sheet", range: "A1:XFD1048576" },
    { op: "render", path: "file.docx", pages: [1, 1] },
    { op: "read", path: "file.xlsx", offset: 2 },
    { op: "create", format: "docx", name: "sub/file.docx" },
    { op: "create", format: "pptx", changes: [{ kind: "addSlide", title: "标题", extra: true }] },
    {
      op: "create",
      format: "xlsx",
      changes: [{ kind: "setCell", sheet: "Sheet", cell: "A1", value: 1, formula: "=1" }],
    },
  ])
    assert.ok(!officeArgsSchema.safeParse(example).success, JSON.stringify(example));
});

test("OOXML 检查拒绝越界成员、外链、动态字段和压缩炸弹", { skip }, async () => {
  await withOfficeScratch(async (scratch) => {
    async function inspect(parts: Record<string, string>) {
      const path = join(scratch.incoming, `${randomUUID()}.docx`);
      await writeFile(path, zipOfficeFixture(parts));
      await inspectOfficeArchive(scratch, { path, format: "docx" });
    }
    await inspect(fixture);
    await assert.rejects(inspect({ ...fixture, "word/../extra.xml": "<x/>" }), /归档结构/);
    await assert.rejects(
      inspect({ ...fixture, "word/vbaProject.bin": "synthetic" }),
      /宏、外部引用/,
    );
    const rels = fixture["_rels/.rels"].replace(
      'Target="word/document.xml"',
      'TargetMode="External" Target="https://example.invalid/document"',
    );
    await assert.rejects(inspect({ ...fixture, "_rels/.rels": rels }), /宏、外部引用/);
    const doc = fixture["word/document.xml"].replace(
      "<w:t>Minibot Office</w:t>",
      "<w:instrText>INCLUDETEXT</w:instrText>",
    );
    await assert.rejects(inspect({ ...fixture, "word/document.xml": doc }), /动态字段/);
    await assert.rejects(
      inspect({ ...fixture, "docProps/extra.xml": `<x>${"a".repeat(2_000_000)}</x>` }),
      /展开量/,
    );
  });
});

test("成果同名也保留各自的内容，隔离进程读不到宿主和 Bot 文件", { skip }, async () => {
  const [first, second] = await Promise.all(
    ["first", "second"].map((value) =>
      storeWorkspaceOutput(botId, "月报.docx", Buffer.from(value)),
    ),
  );
  assert.ok(first && second);
  assert.notEqual(first, second);
  assert.equal(basename(first), "月报.docx");
  assert.equal(await readFile(join(workspaceDir(botId), first), "utf8"), "first");
  assert.equal(await readFile(join(workspaceDir(botId), second), "utf8"), "second");
  await assert.rejects(storeWorkspaceOutput(botId, "../外部.docx", Buffer.from("x")), /单个文件名/);
  const marker = join(home, "private-marker");
  await writeFile(marker, "private");
  let scratchPath = "";
  await withOfficeScratch(async (scratch) => {
    scratchPath = scratch.root;
    const output = await runOfficeProcess({
      scratch,
      program: "/usr/bin/perl",
      timeoutMs: 1000,
      maxBytes: 1000,
      args: [
        "-e",
        'for my $path (@ARGV) { die "unexpected access" if open(my $f, "<", $path); } print "ok";',
        marker,
        join(workspaceDir(botId), first),
      ],
    });
    assert.equal(output, "ok");
  });
  await assert.rejects(realpath(scratchPath), { code: "ENOENT" });
});

test("托管安装只开放对应组件的独立目录", { skip }, async () => {
  const components = join(home, "components");
  const editor = join(components, `office-${randomUUID()}`);
  const renderer = join(components, `office-render-${randomUUID()}`);
  for (const dir of [components, editor, renderer]) await mkdir(dir, { mode: 0o700 });
  assert.equal(
    installedPath(join(editor, "venv/lib"), "office"),
    join(await realpath(editor), "venv/lib"),
  );
  assert.equal(
    installedPath(join(renderer, "node_modules"), "office-render"),
    join(await realpath(renderer), "node_modules"),
  );
  assert.throws(() => installedPath(join(renderer, "node_modules"), "office"), /独立/);
  assert.throws(() => installedPath(join(home, "bots", botId, "workspace"), "office"), /独立/);
  assert.throws(() => installedPath(components, "office-render"), /独立/);
  await chmod(editor, 0o755);
  assert.throws(() => installedPath(join(editor, "venv/lib"), "office"), /独立/);
});

test(
  "固定 Python 在符号链接 venv 和托管复制 venv 中读写三种 Office 格式",
  { skip: skip || !python, timeout: 30_000 },
  async () => {
    assert.ok(python);
    const component = join(home, "components", `office-${randomUUID()}`);
    await mkdir(component, { recursive: true, mode: 0o700 });
    for (const [mode, venv] of [
      ["--symlinks", join(temporary, "linked")],
      ["--copies", join(component, "venv")],
    ] as const) {
      await runProcess({
        command: python,
        args: ["-I", "-m", "venv", "--without-pip", "--system-site-packages", mode, venv],
        cwd: temporary,
        env: { HOME: temporary, PATH: "/usr/bin:/bin" },
        timeoutMs: 10_000,
      });
      const office = createOffice({ botId, sessionId, python: join(venv, "bin", "python") });
      assert.ok(office);
      const run = async (args: unknown) =>
        JSON.parse((await office.execute(officeArgsSchema.parse(args))).text);
      const support = await run({ op: "capabilities" });
      assert.deepEqual(support.read, ["docx", "xlsx", "pptx"]);
      assert.deepEqual(support.convert, {});
      const original = await run({
        op: "create",
        format: "docx",
        changes: [{ kind: "appendParagraph", text: "周报初稿" }],
      });
      const bytes = await readFile(join(workspaceDir(botId), original.path));
      const attachment = await writeWorkspaceResource(
        botId,
        "attachments/msg/file/周报.docx",
        bytes,
      );
      const copy = await run({
        op: "edit",
        path: attachment,
        changes: [{ kind: "replaceText", find: "初稿", text: "终稿" }],
      });
      assert.match(JSON.stringify(await run({ op: "read", path: copy.path })), /周报终稿/);
      assert.deepEqual(await readFile(attachment), bytes);
      const link = join(workspaceDir(botId), `${randomUUID()}.docx`);
      await symlink(attachment, link);
      await assert.rejects(run({ op: "read", path: link }), /无法打开普通文件/);
      const workbook = await run({
        op: "create",
        format: "xlsx",
        changes: [
          { kind: "setCell", sheet: "Sheet", cell: "A1", value: "=literal" },
          { kind: "setCell", sheet: "Sheet", cell: "B1", formula: "=SUM(20,22)" },
        ],
      });
      assert.deepEqual((await run({ op: "read", path: workbook.path, range: "a1:b1" })).cells, [
        { cell: "A1", value: "=literal" },
        { cell: "B1", formula: "=SUM(20,22)" },
      ]);
      await assert.rejects(
        run({
          op: "edit",
          path: workbook.path,
          changes: [
            {
              kind: "setCell",
              sheet: "Sheet",
              cell: "B1",
              formula: '=WEBSERVICE("https://example.invalid/")',
            },
          ],
        }),
        /不允许的公式/,
      );
      const slides = await run({
        op: "create",
        format: "pptx",
        changes: [{ kind: "addSlide", title: "初稿" }],
      });
      const revised = await run({
        op: "edit",
        path: slides.path,
        changes: [{ kind: "setSlide", slide: 1, title: "修订", text: "正文" }],
      });
      assert.deepEqual((await run({ op: "read", path: revised.path })).slides, [
        { slide: 1, text: ["修订", "正文"] },
      ]);
    }
  },
);

test(
  "LibreOffice 只公布协议支持的转换，能独立转换、渲染和重算",
  { skip: skip || !python || !dsoffice, timeout: 30_000 },
  async () => {
    const documents = createOffice({ botId, sessionId, python });
    const layout = createOffice({ botId, sessionId, dsoffice, node: process.execPath });
    assert.ok(layout && documents);
    const capabilities = JSON.parse((await layout.execute({ op: "capabilities" })).text);
    assert.deepEqual(capabilities.read, []);
    assert.deepEqual(capabilities.convert, officeConversions);
    const created = await documents.execute({
      op: "create",
      format: "xlsx",
      changes: [
        { kind: "setCell", sheet: "Sheet", cell: "A1", value: 21 },
        { kind: "setCell", sheet: "Sheet", cell: "B1", formula: "=A1*2" },
      ],
    });
    const { path } = JSON.parse(created.text);
    const before = await readFile(join(workspaceDir(botId), path));
    const converted = JSON.parse(
      (await layout.execute({ op: "convert", path, format: "pdf" })).text,
    );
    assert.equal(
      (await readFile(join(workspaceDir(botId), converted.path))).subarray(0, 5).toString(),
      "%PDF-",
    );
    const image = await layout.execute({ op: "render", path, sheet: "Sheet", range: "A1:B2" });
    assert.equal(image.images?.length, 1);
    const png = await readFile(join(workspaceDir(botId), JSON.parse(image.text).images[0].path));
    assert.deepEqual(png, Buffer.from(image.images![0]!.data, "base64"));
    const recalculated = JSON.parse((await layout.execute({ op: "recalculate", path })).text);
    const result = await documents.execute({
      op: "read",
      path: recalculated.path,
      cached: true,
      range: "B1",
    });
    assert.deepEqual(JSON.parse(result.text).cells, [{ cell: "B1", value: 42 }]);
    assert.deepEqual(await readFile(join(workspaceDir(botId), path)), before);
  },
);
