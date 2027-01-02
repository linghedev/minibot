import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ProviderAuthInteraction, Usage } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import type { LoginStep } from "@minibot/protocol/api";
import {
  createLogins,
  createModels,
  credentialEnvNames,
  findJobModel,
  type LoginTarget,
  listProviders,
  modelProblem,
  streamHandler,
} from "./llm.ts";
import { loginableProvider } from "#testing/models.ts";

async function setup(model = { provider: "faux", id: "m" }) {
  const models = await createModels(mkdtempSync(join(tmpdir(), "minibot-llm-")));
  const faux = fauxProvider({ provider: "faux", models: [{ id: "m" }] });
  models.registerNativeProvider(faux.provider);
  const usages: Usage[] = [];
  const handle = streamHandler(models, (token) =>
    token === "ok" ? { session: "s1", model, onUsage: (u) => usages.push(u) } : undefined,
  );
  return { models, faux, usages, handle };
}

function request(token: string, body: unknown) {
  return new Request("http://x/api/stream", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

async function readEvents(res: Response) {
  const text = await res.text();
  return text
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
}

test("转发去掉 partial，工具调用带 id 和名称，结束时记用量", async () => {
  const { faux, usages, handle } = await setup();
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("bash", { command: "df" }, { id: "t1" })]),
  ]);
  const res = await handle(
    request("ok", { model: { provider: "faux", id: "m" }, context: { messages: [] } }),
  );
  assert.equal(res.status, 200);
  const events = await readEvents(res);
  assert.equal(events[0].type, "start");
  assert.ok(events.every((e) => !("partial" in e)));
  const start = events.find((e) => e.type === "toolcall_start");
  assert.deepEqual([start.id, start.toolName], ["t1", "bash"]);
  const end = events.find((e) => e.type === "toolcall_end");
  assert.deepEqual(end.toolCall.arguments, { command: "df" });
  assert.equal(events.at(-1).type, "done");
  assert.equal(usages.length, 1);
});

test("令牌无效返回 401，擅自换模型返回 403，获准的模型不存在返回 400", async () => {
  const { handle } = await setup();
  const body = { model: { provider: "faux", id: "m" }, context: { messages: [] } };
  assert.equal((await handle(request("bad", body))).status, 401);
  const missing = { ...body, model: { provider: "faux", id: "nope" } };
  assert.equal((await handle(request("ok", missing))).status, 403);
  const unavailable = await setup(missing.model);
  assert.equal((await unavailable.handle(request("ok", missing))).status, 400);
  assert.equal((await handle(request("ok", { model: {} }))).status, 400);
});

test("电脑截图按原调用核对一次，禁止上游重试、缓存和会话续传，普通请求保持原策略", async (t) => {
  const { models, faux, handle } = await setup();
  const model = { provider: "faux", id: "m" };
  const image = {
    type: "image",
    data: Buffer.from("合成图片").toString("base64"),
    mimeType: "image/png",
  };
  const result = {
    role: "toolResult",
    toolName: "computer",
    toolCallId: "c1",
    content: [image],
    isError: false,
    timestamp: 42,
  };
  const payload = (messages: unknown[]) =>
    request("ok", {
      model,
      context: { messages },
      options: {
        maxRetries: 8,
        disableContinuation: false,
        cacheRetention: "long",
        sessionId: "伪造",
        samplingParams: { store: true },
      },
    });
  const send = t.mock.method(models, "streamSimple");
  const digest = createHash("sha256").update("合成图片").digest("hex");
  let used = false;
  const stream = streamHandler(
    models,
    () => ({ model, session: "普通会话", onUsage: () => undefined }),
    (token, id, hash, mime) => {
      if (used || token !== "ok" || id !== "c1" || digest !== hash || mime !== image.mimeType)
        return false;
      used = true;
      return true;
    },
  );
  assert.equal((await handle(payload([result]))).status, 403);
  for (const invalid of [
    [result, result],
    [{ ...result, content: [image, image] }],
    [{ ...result, content: [{ ...image, data: "!" }] }],
    [{ ...result, isError: true }],
    [{ ...result, toolName: "pi__computer" }],
    [{ ...result, toolName: "pi__pi__computer" }],
    [{ ...result, toolName: 0 }],
    [{ ...result, toolCallId: "c2" }],
    [{ ...result, content: [{ ...image, data: "bm8=" }] }],
  ])
    assert.equal((await stream(payload(invalid))).status, 403);
  assert.equal(send.mock.calls.length, 0);
  faux.setResponses([fauxAssistantMessage("已核对"), fauxAssistantMessage("后续")]);
  const approved = await stream(payload([result]));
  assert.equal(approved.status, 200);
  await readEvents(approved);
  assert.equal((await stream(payload([result]))).status, 403);
  const first = send.mock.calls.at(0)?.arguments[2];
  assert.match(first?.sessionId ?? "", /^[a-f0-9]{32}$/);
  assert.equal(first?.maxRetries, 0);
  assert.equal(first?.disableContinuation, true);
  assert.equal(first?.cacheRetention, "none");
  assert.equal(first?.transport, "sse");
  assert.equal(first?.samplingParams, undefined);
  const follow = await stream(
    payload([{ ...result, content: [{ type: "text", text: "截图已提供" }] }]),
  );
  assert.equal(follow.status, 200);
  await readEvents(follow);
  const second = send.mock.calls.at(1)?.arguments[2];
  assert.equal(second?.sessionId, "普通会话");
  assert.equal(second?.cacheRetention, "long");
  assert.equal(second?.maxRetries, undefined);
});

test("findJobModel 去掉 headers", async () => {
  const { models } = await setup();
  const model = findJobModel(models, "faux/m");
  assert.equal(model?.id, "m");
  assert.ok(!("headers" in (model ?? {})));
  assert.equal(findJobModel(models, "faux/nope"), undefined);
});

test("模型的 provider 没有接入时，转发直接拒绝并写明原因", async () => {
  const { models, handle } = await setup({ provider: "acme", id: "a1" });
  models.registerNativeProvider(
    loginableProvider({ id: "acme", name: "Acme", models: ["a1"], envVar: "ACME_STREAM_KEY" }),
  );
  const res = await handle(
    request("ok", { model: { provider: "acme", id: "a1" }, context: { messages: [] } }),
  );
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /Acme 还没有接入.*acme\/a1/);
});

// ---- provider 列表、模型校验 ----

type Script = (interaction: ProviderAuthInteraction) => Promise<void>;

// 一份空的 pi 配置目录，加一个可以登录的假 provider `acme`（环境变量是 `envVar`）。
async function acme(envVar: string, oauth?: Script) {
  const dir = mkdtempSync(join(tmpdir(), "minibot-llm-"));
  const models = await createModels(dir);
  models.registerNativeProvider(
    loginableProvider({ id: "acme", name: "Acme", models: ["a1", "a2"], envVar, oauth }),
  );
  const find = async () => (await listProviders(models)).find((p) => p.id === "acme")!;
  const stored = () => JSON.parse(readFileSync(join(dir, "auth.json"), "utf8"));
  return { dir, models, find, stored };
}

test("provider 列表：接入方式、模型、支持思考的模型，已接入的排在前面", async () => {
  const { models } = await acme("ACME_LIST_KEY", async () => {});
  models.registerNativeProvider(
    fauxProvider({ provider: "faux", models: [{ id: "m" }, { id: "r", reasoning: true }] })
      .provider,
  );
  const list = await listProviders(models);
  const byId = new Map(list.map((p) => [p.id, p]));

  assert.deepEqual(byId.get("acme"), {
    id: "acme",
    name: "Acme",
    connected: false,
    auth: ["apiKey", "oauth"],
    models: ["acme/a1", "acme/a2"],
    thinkingModels: [],
  });
  // faux 不用凭证，一直是已接入；它没有登录这一步，所以没有接入方式。
  assert.deepEqual(byId.get("faux"), {
    id: "faux",
    name: "faux",
    connected: true,
    source: "server",
    auth: [],
    models: ["faux/m", "faux/r"],
    thinkingModels: ["faux/r"],
  });
  // pi 自带的：只有账号登录的、两种都有的。
  assert.deepEqual(byId.get("openai-codex")?.auth, ["oauth"]);
  assert.deepEqual(byId.get("anthropic")?.auth, ["apiKey", "oauth"]);
  assert.ok(byId.get("opencode-go")!.models.includes("opencode-go/deepseek-v4.1-flash"));
  assert.ok(byId.get("opencode-go")!.thinkingModels.includes("opencode-go/deepseek-v4.1-flash"));

  const firstOff = list.findIndex((p) => !p.connected);
  assert.ok(list.slice(firstOff).every((p) => !p.connected));
  assert.ok(list.findIndex((p) => p.id === "faux") < firstOff);
});

test("已接入的三种来源：环境变量、存下的凭证、models.json", async () => {
  const { dir, find } = await acme("ACME_SOURCES_KEY");
  assert.equal((await find()).connected, false);

  process.env.ACME_SOURCES_KEY = "from-env";
  try {
    assert.equal((await find()).connected, true);
    assert.equal((await find()).source, "server");
  } finally {
    delete process.env.ACME_SOURCES_KEY;
  }
  assert.equal((await find()).connected, false);

  // 终端里的 `minibot auth login` 是另一个进程，直接改凭证文件；server 不用重启就能看到。
  writeFileSync(join(dir, "auth.json"), JSON.stringify({ acme: { type: "api_key", key: "k" } }));
  assert.equal((await find()).connected, true);
  assert.equal((await find()).source, "apiKey");

  const custom = mkdtempSync(join(tmpdir(), "minibot-llm-"));
  const gateway = {
    name: "自建网关",
    baseUrl: "http://127.0.0.1:9/v1",
    api: "openai-completions",
    apiKey: "sk-local",
    models: [{ id: "qwen-local" }],
  };
  writeFileSync(join(custom, "models.json"), JSON.stringify({ providers: { gateway } }));
  const list = await listProviders(await createModels(custom));
  const found = list.find((p) => p.id === "gateway");
  assert.equal(found?.source, "server");
  assert.deepEqual(
    [found?.name, found?.connected, found?.models],
    ["自建网关", true, ["gateway/qwen-local"]],
  );
});

test("模型校验：目录里没有的、provider 没接入的都不能选", async () => {
  const { models } = await acme("ACME_CHECK_KEY");
  assert.match((await modelProblem(models, "acme/nope"))!, /server 上没有模型 acme\/nope/);
  assert.match((await modelProblem(models, "nobody/x"))!, /server 上没有模型/);
  assert.match((await modelProblem(models, "acme/a1"))!, /Acme 还没有接入/);
  // 任务下发用的 findJobModel 不看有没有接入。
  assert.equal(findJobModel(models, "acme/a1")?.id, "a1");

  process.env.ACME_CHECK_KEY = "k";
  try {
    assert.equal(await modelProblem(models, "acme/a1"), undefined);
  } finally {
    delete process.env.ACME_CHECK_KEY;
  }
});

// ---- 网页登录 ----

const tick = () => new Promise((r) => setTimeout(r, 2));

async function until(check: () => boolean) {
  for (let i = 0; i < 1000 && !check(); i++) await tick();
  assert.ok(check(), "等的事情一直没有发生");
}

async function logins(envVar: string, oauth?: Script, timeoutMs?: number) {
  const base = await acme(envVar, oauth);
  const sent: { to: LoginTarget; step: LoginStep }[] = [];
  const connected: string[] = [];
  const hooks = {
    send: (to: LoginTarget, step: LoginStep) => void sent.push({ to, step }),
    connected: (id: string) => void connected.push(id),
  };
  const manager = createLogins(base.models, hooks, timeoutMs);
  /** 等到一共发出了 `count` 步，返回最后那一步。 */
  const step = async (count: number) => {
    await until(() => sent.length >= count);
    assert.equal(sent.length, count, JSON.stringify(sent.map((s) => s.step)));
    return sent[count - 1]!.step;
  };
  const kinds = () => sent.map((s) => s.step.kind);
  return { ...base, logins: manager, sent, connected, step, kinds };
}

test("API key：一步密钥输入，存下后就是已接入", async () => {
  const t = await logins("ACME_KEY_1");
  const started = t.logins.start("s1", "acme", { loginId: "l1", method: "apiKey" });
  assert.deepEqual(started, { ok: true });
  assert.deepEqual(await t.step(1), {
    kind: "prompt",
    message: "Enter Acme API key",
    secret: true,
  });
  assert.deepEqual(t.sent[0]!.to, { sessionId: "s1", loginId: "l1", providerId: "acme" });

  // 空的密钥不算回答，继续等；首尾的空白去掉。
  t.logins.answer("s1", "l1", "   ");
  await tick();
  assert.equal(t.sent.length, 1);
  t.logins.answer("s1", "l1", "  sk-acme \n");
  assert.equal((await t.step(2)).kind, "done");
  assert.deepEqual(t.connected, ["acme"]);
  assert.deepEqual(t.stored().acme, { type: "api_key", key: "sk-acme" });
  assert.equal((await t.find()).connected, true);
  assert.equal(await modelProblem(t.models, "acme/a1"), undefined);

  // 结束之后：回答、取消都没有反应，同一个 loginId 不能再发起。
  t.logins.answer("s1", "l1", "x");
  t.logins.cancel("s1", "l1");
  const again = t.logins.start("s1", "acme", { loginId: "l1", method: "apiKey" });
  assert.deepEqual([again.ok, !again.ok && again.status], [false, 409]);
  await tick();
  assert.equal(t.sent.length, 2);
});

test("更换 API key：取消或账号授权失败时保留原凭证，保存成功才替换", async () => {
  const t = await logins("ACME_REPLACE_KEY", async () => {
    throw new Error("授权已拒绝");
  });
  t.logins.start("s1", "acme", { loginId: "first", method: "apiKey" });
  assert.equal((await t.step(1)).kind, "prompt");
  t.logins.answer("s1", "first", "original");
  assert.equal((await t.step(2)).kind, "done");

  t.logins.start("s1", "acme", { loginId: "cancel", method: "apiKey" });
  assert.equal((await t.step(3)).kind, "prompt");
  t.logins.cancel("s1", "cancel");
  assert.equal((await t.step(4)).kind, "error");
  assert.equal(t.stored().acme.key, "original");

  t.logins.start("s1", "acme", { loginId: "denied", method: "oauth" });
  assert.equal((await t.step(5)).kind, "error");
  assert.equal(t.stored().acme.key, "original");

  t.logins.start("s1", "acme", { loginId: "replace", method: "apiKey" });
  assert.equal((await t.step(6)).kind, "prompt");
  t.logins.answer("s1", "replace", "updated");
  assert.equal((await t.step(7)).kind, "done");
  assert.deepEqual(t.stored().acme, { type: "api_key", key: "updated" });
  assert.deepEqual(t.connected, ["acme", "acme"]);
});

test("没指定方式、provider 有两种时先 choose；只有一种时直接开始", async () => {
  const t = await logins("ACME_KEY_2", async () => {});
  t.logins.start("s1", "acme", { loginId: "l1" });
  assert.deepEqual(await t.step(1), {
    kind: "choose",
    options: [
      { id: "apiKey", label: "API key", hint: "填写 Acme API key" },
      { id: "oauth", label: "账号登录", hint: "Acme 订阅" },
    ],
  });
  // 不是给出的选项：丢掉，继续等。
  t.logins.answer("s1", "l1", "password");
  await tick();
  assert.equal(t.sent.length, 1);
  t.logins.answer("s1", "l1", "apiKey");
  assert.deepEqual(await t.step(2), {
    kind: "prompt",
    message: "Enter Acme API key",
    secret: true,
  });

  const single = await logins("ACME_KEY_3");
  single.logins.start("s1", "acme", { loginId: "l1" });
  assert.equal((await single.step(1)).kind, "prompt");
});

test("账号登录：选项、文本、授权链接、粘贴回来的地址、等待，一步一步转成 LoginStep", async () => {
  const got: string[] = [];
  const url = "https://auth.example.com/authorize?state=1";
  const t = await logins("ACME_KEY_4", async (i) => {
    const options = [
      { id: "browser", label: "Browser login" },
      { id: "device", label: "Device code", description: "headless" },
    ];
    got.push(await i.prompt({ type: "select", message: "Select login method:", options }));
    got.push(await i.prompt({ type: "text", message: "Enterprise domain", placeholder: "x.com" }));
    i.notify({ type: "auth_url", url, instructions: "Complete login in your browser." });
    got.push(await i.prompt({ type: "manual_code", message: "Paste the redirect URL:" }));
    i.notify({ type: "progress", message: "Exchanging code..." });
    await tick();
  });
  t.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });

  assert.deepEqual(await t.step(1), {
    kind: "select",
    message: "Select login method:",
    options: ["Browser login", "Device code（headless）"],
  });
  // 回答的是选项的原文，交给 pi 的是选项的 id。
  t.logins.answer("s1", "l1", "browser");
  await tick();
  assert.equal(t.sent.length, 1);
  t.logins.answer("s1", "l1", "Browser login");

  assert.deepEqual(await t.step(2), {
    kind: "prompt",
    message: "Enterprise domain",
    secret: false,
    placeholder: "x.com",
  });
  // 普通的文本可以留空。
  t.logins.answer("s1", "l1", "");

  // 授权链接先单独发一步，紧接着的「粘贴回来」和它合成带 pasteBack 的一步。
  await t.step(4);
  assert.deepEqual(t.sent[2]!.step, {
    kind: "open-url",
    message: "Complete login in your browser.",
    url,
    pasteBack: false,
  });
  assert.deepEqual(t.sent[3]!.step, {
    kind: "open-url",
    message: "Paste the redirect URL:",
    url,
    pasteBack: true,
  });
  t.logins.answer("s1", "l1", " http://localhost:1455/cb?code=abc ");

  await t.step(6);
  assert.deepEqual(t.sent[4]!.step, { kind: "waiting", message: "Exchanging code..." });
  assert.equal(t.sent[5]!.step.kind, "done");
  assert.deepEqual(got, ["browser", "", "http://localhost:1455/cb?code=abc"]);
  assert.equal(t.stored().acme.type, "oauth");
  assert.equal((await t.find()).source, "oauth");
  assert.deepEqual(t.connected, ["acme"]);
});

test("账号登录：设备码；浏览器直接跳回 server 时不用粘贴；info 接在下一步前面", async () => {
  const gate: { open?: () => void } = {};
  const device = await logins("ACME_KEY_5", async (i) => {
    i.notify({ type: "device_code", userCode: "ABCD-1234", verificationUri: "https://x.dev/go" });
    await new Promise<void>((resolve) => (gate.open = resolve));
  });
  device.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });
  assert.deepEqual(await device.step(1), {
    kind: "device-code",
    url: "https://x.dev/go",
    code: "ABCD-1234",
  });
  // 设备码这一步不等回答，发来的回答丢掉。
  device.logins.answer("s1", "l1", "x");
  gate.open?.();
  assert.equal((await device.step(2)).kind, "done");

  const callback = await logins("ACME_KEY_6", async (i) => {
    i.notify({ type: "auth_url", url: "https://x.dev/auth" });
    const won = new AbortController();
    const pasted = i.prompt({ type: "manual_code", message: "Paste:", signal: won.signal });
    pasted.catch(() => {});
    await tick();
    won.abort();
  });
  callback.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });
  await callback.step(4);
  assert.deepEqual(callback.kinds(), ["open-url", "open-url", "waiting", "done"]);
  assert.match((callback.sent[2]!.step as { message: string }).message, /已经收到授权/);

  const info = await logins("ACME_KEY_7", async (i) => {
    i.notify({
      type: "info",
      message: "Needs a profile.",
      links: [{ label: "Docs", url: "https://x.dev/docs" }],
    });
    await i.prompt({ type: "text", message: "Profile name" });
  });
  info.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });
  assert.deepEqual(await info.step(2), {
    kind: "prompt",
    message: "Needs a profile.\nDocs：https://x.dev/docs\n\nProfile name",
    secret: false,
  });
});

test("只认发起者：别的登录会话发来的回答和取消都丢掉；取消后以 error 结束", async () => {
  let aborted = false;
  const t = await logins("ACME_KEY_8", async (i) => {
    i.signal.addEventListener("abort", () => (aborted = true));
    await i.prompt({ type: "secret", message: "Token" });
  });
  t.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });
  await t.step(1);

  t.logins.answer("s2", "l1", "stolen");
  t.logins.cancel("s2", "l1");
  t.logins.answer("s1", "no-such-login", "x");
  await tick();
  assert.equal(t.sent.length, 1);
  assert.equal(aborted, false);

  t.logins.cancel("s1", "l1");
  assert.deepEqual(await t.step(2), { kind: "error", message: "已经取消接入。" });
  assert.equal(aborted, true);
  t.logins.answer("s1", "l1", "late");
  await tick();
  await tick();
  assert.equal(t.sent.length, 2);
  assert.deepEqual(t.connected, []);
  assert.equal((await t.find()).connected, false);
});

test("超时、网页断开：接入以 error 结束，pi 那边也停下来", async () => {
  let aborted = 0;
  const script: Script = async (i) => {
    i.signal.addEventListener("abort", () => aborted++);
    await i.prompt({ type: "secret", message: "Token" });
  };
  const slow = await logins("ACME_KEY_9", script, 30);
  slow.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });
  const timedOut = await slow.step(2);
  assert.equal(timedOut.kind, "error");
  assert.match((timedOut as { message: string }).message, /没有完成，已经取消/);
  assert.equal(aborted, 1);

  const gone = await logins("ACME_KEY_10", script);
  gone.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });
  await gone.step(1);
  gone.logins.dropSession("s2");
  await tick();
  assert.equal(gone.sent.length, 1);
  gone.logins.dropSession("s1");
  assert.match(((await gone.step(2)) as { message: string }).message, /连接断开了/);
  assert.equal(aborted, 2);
});

test("重复的 loginId 只重发最近一步；同一个 provider 新的一次接入取代旧的", async () => {
  const t = await logins("ACME_KEY_11");
  t.logins.start("s1", "acme", { loginId: "l1", method: "apiKey" });
  const first = await t.step(1);

  // 网页重试了请求：不重新开始，把最近的一步再发一遍。
  assert.deepEqual(t.logins.start("s1", "acme", { loginId: "l1", method: "apiKey" }), { ok: true });
  assert.deepEqual(await t.step(2), first);
  // 别的登录会话拿同一个 loginId 来发起：拒绝，原来的不受影响。
  const stolen = t.logins.start("s2", "acme", { loginId: "l1", method: "apiKey" });
  assert.deepEqual([stolen.ok, !stolen.ok && stolen.status], [false, 409]);

  // 小王也来接入同一个 provider：老板那一次结束，小王的接着走完。
  assert.deepEqual(t.logins.start("s2", "acme", { loginId: "l2", method: "apiKey" }), { ok: true });
  await t.step(4);
  assert.deepEqual(
    t.sent.slice(2).map((s) => [s.to.sessionId, s.to.loginId, s.step.kind]),
    [
      ["s1", "l1", "error"],
      ["s2", "l2", "prompt"],
    ],
  );
  assert.match((t.sent[2]!.step as { message: string }).message, /被重新发起了/);
  t.logins.answer("s1", "l1", "sk-boss");
  t.logins.answer("s2", "l2", "sk-wang");
  assert.equal((await t.step(5)).kind, "done");
  assert.equal(t.stored().acme.key, "sk-wang");
});

test("发起被拒绝的几种情况；pi 的登录出错时说明怎么办", async () => {
  const t = await logins("ACME_KEY_12", async () => {
    throw new Error("Acme device authorization was denied");
  });
  t.models.registerNativeProvider(
    fauxProvider({ provider: "faux", models: [{ id: "m" }] }).provider,
  );
  t.models.registerNativeProvider(
    loginableProvider({ id: "keyonly", name: "KeyOnly", models: ["k"], envVar: "KEYONLY_KEY" }),
  );
  const rejected = (providerId: string, method?: "apiKey" | "oauth") => {
    const result = t.logins.start("s1", providerId, { loginId: `r-${providerId}`, method });
    return result.ok ? "ok" : `${result.status} ${result.reason}`;
  };
  assert.match(rejected("nobody"), /^404 没有这个 provider/);
  assert.match(rejected("faux"), /^409 faux 不能在网页里接入/);
  assert.match(rejected("keyonly", "oauth"), /^400 KeyOnly 不支持用账号登录接入/);
  assert.equal(t.sent.length, 0);

  t.logins.start("s1", "acme", { loginId: "l1", method: "oauth" });
  const failed = await t.step(1);
  assert.equal(failed.kind, "error");
  assert.match(
    (failed as { message: string }).message,
    /接入 Acme 没有成功。授权被拒绝了.*\n（Acme device authorization was denied）/,
  );
  assert.deepEqual(t.connected, []);
});

// ---- 退出 ----

test("退出：删掉存下的凭证；靠环境变量的、没接入的给出原因", async () => {
  const t = await logins("ACME_KEY_13");
  const reason = async (id: string) => {
    const result = await t.logins.logout(id);
    return result.ok ? `ok ${result.connected}` : `${result.status} ${result.reason}`;
  };
  assert.match(await reason("nobody"), /^404/);
  assert.match(await reason("acme"), /^409 Acme 还没有接入/);

  process.env.ACME_KEY_13 = "from-env";
  try {
    assert.match(await reason("acme"), /^409 Acme 不能在网页里退出.*环境里的凭证（ACME_KEY_13）/);
    assert.equal((await t.find()).connected, true);

    // 存的凭证和环境变量都有：删掉存的那份，之后用环境变量，仍然是已接入。
    t.logins.start("s1", "acme", { loginId: "l1", method: "apiKey" });
    await t.step(1);
    t.logins.answer("s1", "l1", "sk-stored");
    await t.step(2);
    assert.equal((await t.find()).source, "apiKey");
    assert.equal(await reason("acme"), "ok true");
    assert.equal((await t.find()).source, "server");
    assert.equal(t.stored().acme, undefined);
  } finally {
    delete process.env.ACME_KEY_13;
  }

  t.logins.start("s1", "acme", { loginId: "l2", method: "apiKey" });
  await t.step(3);
  t.logins.answer("s1", "l2", "sk-stored");
  await t.step(4);
  assert.equal(await reason("acme"), "ok false");
  assert.equal((await t.find()).source, undefined);
  assert.equal(t.stored().acme, undefined);
  assert.equal((await t.find()).connected, false);

  // 存着凭证、同时又有一次接入正在进行：退出时那次接入先结束。
  writeFileSync(join(t.dir, "auth.json"), JSON.stringify({ acme: { type: "api_key", key: "k" } }));
  t.logins.start("s1", "acme", { loginId: "l3", method: "apiKey" });
  await t.step(5);
  assert.equal(await reason("acme"), "ok false");
  assert.match(((await t.step(6)) as { message: string }).message, /被退出了/);
});

// ---- 主机 runner 不该继承的环境变量 ----

test("被 pi 当成模型凭证的环境变量：备用的、成对的、models.json 引用的都问得出来", async () => {
  const dir = mkdtempSync(join(tmpdir(), "minibot-llm-"));
  const gateway = {
    baseUrl: "http://127.0.0.1:9/v1",
    api: "openai-completions",
    apiKey: "$MY_GATEWAY_TOKEN",
    models: [{ id: "x" }],
  };
  writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { gateway } }));
  const models = await createModels(dir);
  const env = {
    PATH: "/usr/bin",
    HOME: "/home/minibot",
    DATABASE_URL: "postgres://x",
    OPENCODE_API_KEY: "1",
    ANTHROPIC_API_KEY: "2",
    ANTHROPIC_OAUTH_TOKEN: "3",
    // 同一个 provider 的两个变量：前一个有值时 pi 不会再读后一个。
    QWEN_TOKEN_PLAN_TEAM_API_KEY: "4",
    QWEN_TOKEN_PLAN_API_KEY: "5",
    // 排在后面的一组，其中访问密钥是成对的。
    AWS_BEARER_TOKEN_BEDROCK: "6",
    AWS_ACCESS_KEY_ID: "7",
    AWS_SECRET_ACCESS_KEY: "8",
    MY_GATEWAY_TOKEN: "9",
    DEEPSEEK_API_KEY: "  ",
  };
  const names = new Set(await credentialEnvNames(models, env));
  const others = ["PATH", "HOME", "DATABASE_URL", "DEEPSEEK_API_KEY"];
  for (const name of Object.keys(env)) assert.equal(names.has(name), !others.includes(name), name);
});
