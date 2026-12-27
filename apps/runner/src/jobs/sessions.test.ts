import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// home.ts 在加载时读取 MINIBOT_HOME，必须在导入前设置。
process.env.MINIBOT_HOME = mkdtempSync(join(tmpdir(), "minibot-sessions-"));
const { DROPPED_IMAGE_TEXT, KEPT_IMAGES, openSession, planCompaction, toolHistory } =
  await import("./sessions.ts");

const msg = (role: string, size = 10) => ({ role, content: "x".repeat(size) });
const assistant = (content: unknown) => ({ role: "assistant", content });
const readResult = (toolCallId: string, text: string) => ({
  role: "toolResult",
  toolName: "read",
  toolCallId,
  content: [{ type: "text", text }],
});

test("同一条回复里读取设备副本和普通文件时，按调用编号分别保存结果", () => {
  const history = toolHistory();
  const calls = history(
    assistant([
      { type: "thinking", thinking: "个人资料" },
      { type: "toolCall", id: "a", name: "read", arguments: { path: "device/1/私人文件" } },
      { type: "toolCall", id: "b", name: "read", arguments: { path: "team/public.txt" } },
    ]),
  );
  const ordinary = readResult("b", "团队文件");
  assert.deepEqual(history(ordinary), ordinary);
  const messages = JSON.stringify([
    calls,
    history(readResult("a", "私人数据")),
    history(assistant([{ type: "thinking", thinking: "个人资料" }])),
  ]);
  assert.doesNotMatch(messages, /个人资料|私人文件|私人数据/);
  assert.match(messages, /team\/public.txt/);
  assert.match(messages, /工具步骤已结束/);
});

test("会话追加后能读回，压缩后只读回摘要和保留的消息", async () => {
  const s = await openSession("b1", "t1");
  assert.deepEqual(s.messages, []);
  const [a, b, c] = [msg("user"), msg("assistant"), msg("user")];
  for (const m of [a, b, c]) await s.append(m);
  assert.deepEqual((await openSession("b1", "t1")).messages, [a, b, c]);

  await s.compact("之前查过磁盘", c);
  const d = msg("assistant");
  await s.append(d);
  const reopened = await openSession("b1", "t1");
  assert.equal(reopened.messages.length, 3);
  assert.match(JSON.stringify(reopened.messages[0]), /之前查过磁盘/);
  assert.equal(reopened.summary, reopened.messages[0]);
  // 摘要里写明原文在哪个文件，Bot 可以自己去查。
  const file = join(process.env.MINIBOT_HOME!, "bots", "b1", "sessions", "t1.jsonl");
  assert.ok(JSON.stringify(reopened.messages[0]).includes(file));
  assert.deepEqual(reopened.messages.slice(1), [c, d]);

  // 读回的消息再压缩一次，firstKept 指向读回的那条（上面断言过读回 3 条）。
  await reopened.compact("第二次摘要", reopened.messages[2]!);
  const again = await openSession("b1", "t1");
  assert.deepEqual(again.messages.slice(1), [d]);

  // 一条都不保留：读回来只有摘要，之后追加的照常读回。
  await again.compact("第三次摘要", undefined);
  await again.append(a);
  const last = await openSession("b1", "t1");
  assert.match(JSON.stringify(last.messages[0]), /第三次摘要/);
  assert.deepEqual(last.messages.slice(1), [a]);
});

test("旧对话读回前清理私有参数、思考、图片和未脱敏摘要，保留编号和公开对话", async () => {
  const folder = join(process.env.MINIBOT_HOME!, "bots", "legacy", "sessions");
  const path = join(folder, "chat.jsonl");
  const secret = "私密路径与截图";
  const records = [
    { type: "message", message: msg("user") },
    {
      type: "message",
      source: "job/one",
      message: assistant([
        { type: "thinking", thinking: secret },
        {
          type: "toolCall",
          id: "c1",
          name: "computer",
          arguments: { window: secret },
          argumentsError: secret,
        },
        {
          type: "toolCall",
          id: "c2",
          name: "office",
          arguments: { op: "read", path: secret },
          thoughtSignature: secret,
        },
      ]),
    },
    {
      type: "message",
      source: "job/two",
      message: {
        role: "toolResult",
        toolName: "computer",
        toolCallId: "c1",
        isError: false,
        timestamp: 10,
        details: secret,
        content: [{ type: "image", data: secret, mimeType: "image/png" }],
      },
    },
    {
      type: "message",
      message: assistant([
        { type: "thinking", thinking: secret },
        { type: "text", text: "公开正文" },
      ]),
    },
    { type: "compaction", summary: secret, firstKept: 3 },
  ];
  await mkdir(folder, { recursive: true });
  await writeFile(
    path,
    records.map((record) => JSON.stringify(record)).join("\n") + '\n{"torn":"' + secret,
  );
  const opened = await openSession("legacy", "chat");
  assert.equal(opened.summary, undefined);
  assert.deepEqual([...(opened.recorded ?? [])], ["job/one", "job/two"]);
  assert.deepEqual(
    opened.sources?.get("job/one"),
    assistant([
      { type: "toolCall", id: "c1", name: "computer", arguments: {} },
      { type: "toolCall", id: "c2", name: "office", arguments: { op: "read" } },
    ]),
  );
  assert.equal(opened.sources?.get("job/two"), opened.messages[2]);
  assert.doesNotMatch(await readFile(path, "utf8"), new RegExp(secret));
  assert.doesNotMatch(JSON.stringify(opened.messages), new RegExp(secret));
  assert.match(JSON.stringify(opened.messages), /公开正文/);
  await opened.compact("清理后的摘要", opened.messages[2]);
  const again = await openSession("legacy", "chat");
  assert.match(JSON.stringify(again.summary), /清理后的摘要/);
  assert.equal(again.sources?.has("job/one"), false);
  assert.equal(again.recorded?.has("job/one"), true);
});

test("扩展记录只在原会话恢复，不占模型上下文，按日志行号随旧消息一起压缩", async () => {
  const s = await openSession("b1", "web");
  const entry = { customType: "web-search-results", data: { id: "r1" } };
  const last = msg("assistant");
  await s.append(msg("user"));
  await s.appendExtension(entry);
  await s.append(last);
  const reopened = await openSession("b1", "web");
  assert.deepEqual(reopened.extensions, [entry]);
  assert.equal(reopened.messages.length, 2);
  assert.deepEqual((await openSession("b2", "web")).extensions, []);
  await reopened.compact("已查完", reopened.messages[1]);
  const compacted = await openSession("b1", "web");
  assert.deepEqual(compacted.extensions, []);
  assert.deepEqual(compacted.messages.slice(1), [last]);
});

test("旧版已标记脱敏的摘要也不能转述后来被隐藏的设备副本", async () => {
  const folder = join(process.env.MINIBOT_HOME!, "bots", "legacy-device", "sessions");
  const path = join(folder, "chat.jsonl");
  const rows = [
    { type: "message", message: msg("user") },
    { type: "compaction", firstKept: 1, projected: true, summary: "此前的公开讨论" },
    {
      type: "message",
      message: assistant([
        { type: "toolCall", id: "a", name: "read", arguments: { path: "device/1/旧私人文件" } },
      ]),
    },
    { type: "message", message: readResult("a", "旧私人正文") },
    { type: "compaction", firstKept: 4, projected: true, summary: "旧私人正文" },
  ];
  await mkdir(folder, { recursive: true });
  await writeFile(path, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  for (let i = 0; i < 2; i++) {
    const session = await openSession("legacy-device", "chat");
    assert.match(JSON.stringify(session.summary), /此前的公开讨论/);
    assert.doesNotMatch(JSON.stringify(session.messages), /旧私人/);
    assert.doesNotMatch(await readFile(path, "utf8"), /旧私人/);
  }
});

test("planCompaction 没超过阈值时不压缩，切点不落在工具结果上", () => {
  const small = [msg("system"), msg("user"), msg("assistant")];
  assert.equal(planCompaction(small, 10_000), undefined);

  // 每条约 100 token，共 10 条，上下文 1000：超过 750，保留不超过 300 的尾部。
  const big = [
    msg("system", 400),
    msg("user", 400),
    msg("assistant", 400),
    msg("toolResult", 400),
    msg("assistant", 400),
    msg("toolResult", 400),
    msg("user", 400),
    msg("assistant", 400),
    msg("toolResult", 400),
    msg("toolResult", 400),
  ];
  const cut = planCompaction(big, 1000);
  assert.ok(cut !== undefined && cut > 1);
  assert.notEqual(big[cut]?.role, "toolResult");
});

// 约 `tokens` 个 token 的一条消息。
const sized = (role: string, tokens: number) => msg(role, tokens * 4);
// 一来一回的 `n` 条，每条 5000 token。
const turns = (n: number) =>
  Array.from({ length: n }, (_, i) => sized(i % 2 ? "assistant" : "user", 5000));
// 最后一轮有两个工具结果，每个 `tokens` 个 token。
const round = (tokens: number) => [
  msg("system"),
  sized("user", 500),
  sized("assistant", 20),
  sized("toolResult", tokens),
  sized("toolResult", tokens),
];

test("planCompaction 上下文很长的模型到 20 万 token 就压缩，保留最近约 4 万", () => {
  assert.equal(planCompaction([msg("system"), ...turns(38)], 1_000_000), undefined);
  const messages = [msg("system"), ...turns(42)];
  // 每条 5000 token 出头，4 万里放得下 7 条。
  assert.equal(planCompaction(messages, 1_000_000), messages.length - 7);
});

test("planCompaction 最后一条消息很长时也保留它", () => {
  const messages = [msg("system"), sized("user", 400), sized("assistant", 200), sized("user", 400)];
  assert.equal(planCompaction(messages, 1000), 3);
});

test("planCompaction 最后一批工具结果连同发起调用的回复一起保留，大到放不下时整批交给摘要", () => {
  assert.equal(planCompaction(round(200), 1000), 2);
  assert.equal(planCompaction(round(300), 1000), 2);
  assert.equal(planCompaction(round(400), 1000), 5);
});

test("planCompaction 图片按固定的 token 数算，不按 base64 的长度", () => {
  const image = { type: "image", data: "A".repeat(4_000_000), mimeType: "image/png" };
  const withImage = [
    msg("system"),
    { role: "user", content: [{ type: "text", text: "看看这张截图" }, image] },
  ];
  assert.equal(planCompaction(withImage, 128_000), undefined);
  // 图片本身也占地方：上下文很小时照样会压缩。
  assert.notEqual(planCompaction([...withImage, msg("assistant")], 2000), undefined);
});

const image = (n: number) => ({ type: "image", data: `img${n}`, mimeType: "image/png" });

test("读回会话时只留最近的几张图片，更早的换成一行说明；文件里的原图不动", async () => {
  const s = await openSession("b1", "imgs");
  const total = KEPT_IMAGES + 2;
  for (let n = 0; n < total; n++)
    await s.append({
      role: "user",
      content: [{ type: "text", text: `第 ${n} 张` }, image(n)],
    } as never);
  const back = (await openSession("b1", "imgs")).messages as unknown as {
    content: { type: string; data?: string; text?: string }[];
  }[];
  const kinds = back.map((m) => m.content[1]!.type);
  assert.deepEqual(kinds, [...Array(2).fill("text"), ...Array(KEPT_IMAGES).fill("image")]);
  assert.equal(back[0]!.content[1]!.text, DROPPED_IMAGE_TEXT);
  assert.equal(back.at(-1)!.content[1]!.data, `img${total - 1}`);
  // 再打开一次，原图还在文件里，结果一样。
  const again = (await openSession("b1", "imgs")).messages as unknown as {
    content: { type: string }[];
  }[];
  assert.deepEqual(
    again.map((m) => m.content[1]!.type),
    kinds,
  );
});

test("换过图片的消息作为保留的第一条时，压缩记下的行号仍然对", async () => {
  const s = await openSession("b1", "imgs2");
  for (let n = 0; n < KEPT_IMAGES + 3; n++)
    await s.append({ role: "user", content: [{ type: "text", text: `${n}` }, image(n)] } as never);
  const reopened = await openSession("b1", "imgs2");
  await reopened.compact("摘要", reopened.messages[1]!);
  const after = (await openSession("b1", "imgs2")).messages as unknown as { content: unknown }[];
  // 摘要 + 从第 1 条起的 KEPT_IMAGES + 2 条。
  assert.equal(after.length, 1 + KEPT_IMAGES + 2);
});

test("完整但过大的摘要不推进压缩行号，重开仍能看到原始请求", async () => {
  const local = await openSession("oversize", "one");
  await local.append(msg("user", 50));
  assert.equal(await local.compact("超出预算".repeat(200), undefined, 100), undefined);
  const restored = await openSession("oversize", "one");
  assert.equal(restored.summary, undefined);
  assert.equal(restored.messages.length, 1);
});
