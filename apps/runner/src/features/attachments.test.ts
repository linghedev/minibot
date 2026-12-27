import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { workspaceIsolationAvailable } from "#tools/bash.ts";
import type { JobAttachment, JobModel } from "@minibot/protocol";

// 数据目录在模块加载时确定，先设好再导入。
const home = mkdtempSync(join(tmpdir(), "minibot-attach-"));
process.env.MINIBOT_HOME = home;
after(() => rm(home, { recursive: true, force: true }));
const skip = !workspaceIsolationAvailable();
const attachments = join(home, "bots", "b1", "workspace-resources", "attachments");
const { describeAttachments, formatSize, localNames, planCleanup, receiveAttachments, safeName } =
  await import("./attachments.ts");

const DAY = 24 * 60 * 60 * 1000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

test("safeName 让文件名留在目录里，过长时按字节截断并保留扩展名", () => {
  assert.equal(safeName("../../etc/passwd"), ".._.._etc_passwd");
  assert.equal(safeName("a\\b"), "a_b");
  assert.equal(safeName(".."), "file");
  assert.equal(safeName("\u0000"), "file");
  assert.equal(safeName("错误 日志.log"), "错误 日志.log");
  const long = safeName(`${"长".repeat(200)}.log`);
  assert.ok(Buffer.byteLength(long) <= 200);
  assert.ok(long.endsWith("长.log"));
});

test("localNames 同名的（不区分大小写）加序号，结果只由清单决定", () => {
  assert.deepEqual(localNames(["a.log", "A.log", "a.log", "a (2).log", "b"]), [
    "a.log",
    "A (2).log",
    "a (3).log",
    "a (2) (2).log",
    "b",
  ]);
  assert.deepEqual(localNames(["x", "x"]), localNames(["x", "x"]));
});

const fake = (name: string, mime: string, size = 2048): JobAttachment => ({
  id: name,
  messageId: "m",
  name,
  size,
  mime,
});

test("describeAttachments 写明路径、大小、类型，图片给没给看，没拿到的写原因", () => {
  const text = describeAttachments([
    { attachment: fake("x.log", "text/plain"), path: "/d/x.log" },
    { attachment: fake("s.png", "image/png"), path: "/d/s.png", image: "shown" },
    { attachment: fake("t.png", "image/png"), path: "/d/t.png", image: "no-model" },
    { attachment: fake("u.png", "image/png", 9 * 1024 * 1024), path: "/d/u.png", image: "too-big" },
    { attachment: fake("y.log", "text/plain"), path: "/d/y.log", error: "server 返回 404" },
  ]);
  assert.match(text, /^【附件】成员随这次的消息附了 5 个文件/);
  assert.match(text, /- \/d\/x\.log（2\.0 KB，text\/plain）/);
  assert.match(text, /- \/d\/s\.png（2\.0 KB，image\/png，图片内容已经一并给你看了）/);
  assert.match(text, /- \/d\/t\.png（.*你现在用的模型看不了图片，只给了路径）/);
  assert.match(text, /- \/d\/u\.png（9\.0 MB，image\/png，图片超过 5\.0 MB，没有给你看图片内容）/);
  assert.match(text, /- 「y\.log」没有拿到：server 返回 404。需要的话请成员重新发送。/);
  assert.match(text, /换一个支持图片的模型，或者用文字描述/);
  assert.equal(describeAttachments([]), "");
  assert.match(
    describeAttachments([{ attachment: fake("x", "text/plain"), path: "/x" }], true),
    /^【附件】成员在插话里附了 1 个文件/,
  );
  assert.equal(formatSize(512), "512 B");
});

test("planCleanup 删 7 天没动过的，总量超过 1 GB 时从最旧的删起，这次要用的不删", () => {
  const now = 100 * DAY;
  const GB = 1024 * 1024 * 1024;
  assert.deepEqual(
    planCleanup(
      [
        { name: "old", mtimeMs: now - 8 * DAY, size: 1 },
        { name: "old-but-used", mtimeMs: now - 8 * DAY, size: 1 },
        { name: "new", mtimeMs: now - DAY, size: 1 },
      ],
      now,
      new Set(["old-but-used"]),
    ),
    ["old"],
  );
  assert.deepEqual(
    planCleanup(
      [
        { name: "a", mtimeMs: now - 3 * DAY, size: 0.45 * GB },
        { name: "b", mtimeMs: now - 2 * DAY, size: 0.45 * GB },
        { name: "c", mtimeMs: now - DAY, size: 0.45 * GB },
      ],
      now,
      new Set(["a"]),
    ),
    ["b"],
  );
});

// 假的 server：按 id 返回内容，记下每个 id 被下载了几次。
const contents = new Map<string, Buffer>();
const hits = new Map<string, number>();
const server = createServer((req, res) => {
  const id = decodeURIComponent(req.url!.split("/").at(-1)!);
  hits.set(id, (hits.get(id) ?? 0) + 1);
  const body = contents.get(id);
  if (req.headers.authorization !== "Bearer tok" || !body) {
    res.writeHead(404, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "没有这个附件，或者它不在这次任务的附件里" }));
  }
  // 慢一点，让并发的两次下载撞在一起。
  setTimeout(() => res.end(body), 20);
});
let url = "";
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const textModel: JobModel = { provider: "p", id: "m", contextWindow: 1000, input: ["text"] };
const imageModel: JobModel = { ...textModel, input: ["text", "image"] };
const att = (id: string, name: string, body: Buffer, mime = "text/plain", messageId = "msg1") => {
  contents.set(id, body);
  return { id, messageId, name, size: body.length, mime };
};

test(
  "receiveAttachments 下载到 attachments/<消息 id>/，同名的都在，失败的照常说明",
  { skip },
  async () => {
    const list = [
      att("f1", "错误 日志.log", Buffer.from("502 Bad Gateway")),
      att("f2", "错误 日志.log", Buffer.from("第二份")),
      att("f3", "../escape.txt", Buffer.from("x")),
      { id: "gone", messageId: "msg1", name: "gone.log", size: 3, mime: "text/plain" },
    ];
    const out = await receiveAttachments("b1", url, "tok", textModel, list);
    const dir = await realpath(join(attachments, "msg1"));
    assert.deepEqual((await readdir(dir)).toSorted(), ["f1", "f2", "f3"]);
    assert.equal(await readFile(join(dir, "f1", "错误 日志.log"), "utf8"), "502 Bad Gateway");
    assert.equal(await readFile(join(dir, "f2", "错误 日志 (2).log"), "utf8"), "第二份");
    assert.equal(await readFile(join(dir, "f3", ".._escape.txt"), "utf8"), "x");
    assert.ok(out.text.includes(`- ${join(dir, "f1", "错误 日志.log")}（15 B，text/plain）`));
    assert.match(
      out.text,
      /「gone\.log」没有拿到：没有这个附件，或者它不在这次任务的附件里。需要的话请成员重新发送。/,
    );
    assert.deepEqual(out.images, []);
  },
);

test(
  "receiveAttachments 同一条消息的两个任务同时来：只下载一次，共用文件；已经有了的不再下载",
  { skip },
  async () => {
    const list = [att("shared", "a.log", Buffer.from("shared"), "text/plain", "msg2")];
    const [a, b] = await Promise.all([
      receiveAttachments("b1", url, "tok", textModel, list),
      receiveAttachments("b1", url, "tok", textModel, list),
    ]);
    assert.equal(a.text, b.text);
    assert.equal(hits.get("shared"), 1);
    await receiveAttachments("b1", url, "tok", textModel, list);
    assert.equal(hits.get("shared"), 1);
  },
);

test(
  "receiveAttachments 图片：模型支持时给图片内容，不支持时只给路径并说明",
  { skip },
  async () => {
    const list = [att("img", "截图.png", PNG, "image/png", "msg3")];
    const seen = await receiveAttachments("b1", url, "tok", imageModel, list);
    assert.deepEqual(seen.images, [{ mime: "image/png", data: PNG.toString("base64") }]);
    assert.match(seen.text, /图片内容已经一并给你看了/);
    const blind = await receiveAttachments("b1", url, "tok", textModel, list);
    assert.deepEqual(blind.images, []);
    assert.match(blind.text, /你现在用的模型看不了图片，只给了路径/);
    assert.match(blind.text, /换一个支持图片的模型/);
    // 消息 id 不安全的不下载。
    const bad = await receiveAttachments("b1", url, "tok", textModel, [
      { ...list[0]!, messageId: "../x" },
    ]);
    assert.match(bad.text, /没有拿到：消息 id 含有不允许的字符/);
  },
);

test("receiveAttachments 顺带清掉 7 天没动过的附件目录", { skip }, async () => {
  // 清理一小时最多一次，前面的用例已经清过；这里换一个新的模块实例来测。
  const stale = join(attachments, "stale");
  await mkdir(stale, { recursive: true });
  await writeFile(join(stale, "x"), "x");
  const old = new Date(Date.now() - 8 * DAY);
  await utimes(stale, old, old);
  const fresh = await import(`./attachments.ts?again=${Date.now()}`);
  await fresh.receiveAttachments("b1", url, "tok", textModel, [
    att("n", "n.log", Buffer.from("n"), "text/plain", "msg4"),
  ]);
  const left = await readdir(attachments);
  assert.ok(!left.includes("stale"));
  assert.ok(left.includes("msg1") && left.includes("msg4"));
});

test("附件路径按 Bot 隔离，预置的缓存链接无法重定向下载", { skip }, async () => {
  const marker = join(home, "attachment-marker");
  await writeFile(marker, "NO");
  const list = [att("cached", "x.txt", Buffer.from("OK"), "text/plain", "msg-link")];
  const planted = join(attachments, "msg-link", "cached");
  await mkdir(planted, { recursive: true });
  await symlink(marker, join(planted, "x.txt"));
  const blocked = await receiveAttachments("b1", url, "tok", textModel, list);
  const allowed = await receiveAttachments("b2", url, "tok", textModel, list);
  assert.match(blocked.text, /没有拿到/);
  assert.match(allowed.text, /bots\/b2\/workspace-resources/);
  assert.equal(await readFile(marker, "utf8"), "NO");
});
