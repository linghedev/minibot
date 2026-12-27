import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { DELIVER_PATH, FILE_MAX_BYTES, type Job } from "@minibot/protocol";
import { workspaceIsolationAvailable } from "#tools/bash.ts";

const home = await mkdtemp(join(tmpdir(), "minibot-deliver-"));
process.env.MINIBOT_HOME = home;
const { deliverTool, formatSize, readDeliverable } = await import("./deliver.ts");
const dir = join(home, "bots", "b1", "workspace");
await mkdir(dir, { recursive: true });
after(() => rm(home, { recursive: true, force: true }));
const skip = !workspaceIsolationAvailable();

const job = { token: "tok", bot: { id: "b1", name: "主机", prompt: "" } } as Job;

test("formatSize 按 B、KB、MB 写", () => {
  assert.equal(formatSize(12), "12 B");
  assert.equal(formatSize(2048), "2.0 KB");
  assert.equal(formatSize(FILE_MAX_BYTES), "20.0 MB");
});

test("目录、不存在、超过上限的文件在本地就报错，并写明怎么办", { skip }, async () => {
  await mkdir(join(dir, "logs"));
  await assert.rejects(readDeliverable(job.bot.id, join(dir, "logs")), /是一个目录.*先打包/);
  await assert.rejects(readDeliverable(job.bot.id, join(dir, "nope.txt")), /不存在/);
  const big = join(dir, "big.bin");
  await writeFile(big, Buffer.alloc(FILE_MAX_BYTES + 1));
  await assert.rejects(readDeliverable(job.bot.id, big), /超过了 20\.0 MB 的上限.*压缩/);
  await writeFile(join(dir, "ok.txt"), "hi");
  assert.equal((await readDeliverable(job.bot.id, join(dir, "ok.txt"))).data.toString(), "hi");
});

test(
  "上传时带任务令牌、编码过的文件名和说明、工具调用的 id；server 的错误原样交给模型",
  { skip },
  async () => {
    const seen: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
    let status = 200;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        assert.equal(req.url, DELIVER_PATH);
        seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            status === 200
              ? { id: "d1", name: "巡检 报告.md", size: 5 }
              : { error: "任务令牌无效或任务已结束" },
          ),
        );
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    after(() => server.close());
    const port = (server.address() as { port: number }).port;
    const tool = deliverTool({ serverUrl: `http://127.0.0.1:${port}`, job });
    const path = join(dir, "巡检 报告.md");
    await writeFile(path, "# 报告");
    const out = await tool.execute({ path, note: "本周巡检" }, undefined, "call-1");
    assert.match(String(out), /已交付 巡检 报告\.md（5 B）/);
    // 旧版本的 server 不给文件 id 和预览方式：照旧只说交付了
    assert.doesNotMatch(String(out), /!\[/);
    const { headers, body } = seen[0]!;
    assert.equal(body, "# 报告");
    assert.equal(headers.authorization, "Bearer tok");
    assert.equal(headers["x-file-name"], encodeURIComponent("巡检 报告.md"));
    assert.equal(headers["x-note"], encodeURIComponent("本周巡检"));
    assert.equal(headers["x-tool-call-id"], "call-1");
    assert.equal(headers["content-type"], "text/markdown");
    status = 401;
    await assert.rejects(tool.execute({ path }, undefined, "call-2"), /交付失败：任务令牌无效/);
    await assert.rejects(tool.execute({ path, note: "x".repeat(501) }), /最多 500 个字符/);
  },
);

test("交付了图片时告诉模型怎么写进正文，网页写明脚本会运行", { skip }, async () => {
  let reply: object = {};
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => server.close());
  const port = (server.address() as { port: number }).port;
  const tool = deliverTool({ serverUrl: `http://127.0.0.1:${port}`, job });
  const path = join(dir, "cpu.png");
  await writeFile(path, "png");

  reply = { id: "d1", name: "cpu.png", size: 3, fileId: "f-1", preview: "image" };
  const image = String(await tool.execute({ path }, undefined, "c1"));
  assert.match(image, /^已交付 cpu\.png（3 B）。/);
  assert.ok(image.includes("\n![一句说明](/api/files/f-1?inline=1)\n"), image);

  reply = { id: "d2", name: "dash.html", size: 3, fileId: "f-2", preview: "html" };
  const page = String(await tool.execute({ path }, undefined, "c2"));
  assert.match(page, /脚本会运行/);
  assert.doesNotMatch(page, /!\[/);
});

test("交付路径不能访问本 Bot 记忆、其他 Bot 或链接指向的宿主文件", { skip }, async () => {
  const secret = join(home, "bots", "b1", "memory.md");
  await writeFile(secret, "PRIVATE_MARKER");
  await symlink(secret, join(dir, "alias.md"));
  const tool = deliverTool({ serverUrl: "http://invalid", job });
  await assert.rejects(tool.execute({ path: secret }), /超出/);
  await assert.rejects(
    tool.execute({ path: join(home, "bots", "b2", "workspace", "secret") }),
    /超出/,
  );
  await assert.rejects(tool.execute({ path: "alias.md" }), /无法打开普通文件/);
});
