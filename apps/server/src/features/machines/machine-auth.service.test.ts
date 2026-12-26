import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { REJECT_CODE, REJECT_REASON } from "@minibot/protocol";
import { eq } from "drizzle-orm";
import { hashCredential, sameSecret } from "./machine-auth.service.ts";
import { bots, machines } from "#core/db/schema/index.ts";
import {
  connectRunner,
  credentialOf,
  joinRunner,
  TEST_HOST_KEY,
  TEST_JOIN_KEY,
} from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testDeps } from "#testing/app.ts";

const job = {
  machineId: "m2",
  sessionId: "s1",
  bot: { id: "b1", name: "备份助手", prompt: "" },
  model: { provider: "faux", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "看看磁盘",
};

test("sameSecret 只在完全相同时为真，长度不同也不抛错", () => {
  assert.ok(sameSecret("abc", "abc"));
  assert.ok(!sameSecret("abc", "abd"));
  assert.ok(!sameSecret("abc", "abcd"));
  assert.ok(!sameSecret("", "x"));
});

describe("机器凭证", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  const row = async (id: string) =>
    (await t.db.select().from(machines).where(eq(machines.id, id)))[0];

  test("新机器用加入密钥加入：welcome 里带机器凭证，库里只有它的哈希", async () => {
    const deps = await testDeps(t.db);
    const ws = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    assert.equal(ws.closed, undefined);
    const credential = ws.sent[0].credential as string;
    assert.match(credential, /^[\w-]{43}$/);
    const saved = (await row("m2"))!;
    assert.equal(saved.credentialHash, hashCredential(credential));
    assert.notEqual(saved.credentialHash, credential);
    assert.equal(saved.isHost, false);
    assert.ok(deps.hub.isOnline("m2"));
  });

  test("带对的机器凭证重连：照常接受，不再发凭证", async () => {
    const deps = await testDeps(t.db);
    const ws = await joinRunner(deps.hub, {
      machineId: "m2",
      host: false,
      credential: credentialOf(deps.hub, "m2"),
    });
    assert.equal(ws.closed, undefined);
    assert.deepEqual(ws.sent[0], { type: "welcome", acked: {} });
    assert.ok(deps.hub.isOnline("m2"));
  });

  test("报已有的机器 id 却拿不出对的凭证：拒绝，原来的连接和上面执行中的任务不受影响，库里不变", async () => {
    const deps = await testDeps(t.db);
    await t.db.insert(bots).values({ id: "b1", name: "备份助手", machineId: "m2" });
    const owner = await joinRunner(deps.hub, { machineId: "m2", host: false });
    await deps.persist.settled();
    const jobId = deps.hub.startJob(job)!;
    const before = (await row("m2"))!;

    // 只有加入密钥：当成新机器加入，但这个 id 已经有机器了。
    const intruder = await joinRunner(deps.hub, {
      machineId: "m2",
      host: false,
      joinKey: TEST_JOIN_KEY,
      os: "darwin",
    });
    assert.deepEqual(intruder.closed, { code: REJECT_CODE, reason: REJECT_REASON.taken });
    // 凭证不对。
    const guess = await joinRunner(deps.hub, {
      machineId: "m2",
      host: false,
      credential: "x".repeat(43),
    });
    assert.deepEqual(guess.closed, { code: REJECT_CODE, reason: REJECT_REASON.credential });
    // 拿着别的机器的凭证。
    await joinRunner(deps.hub, { machineId: "m3", host: false });
    const borrowed = await joinRunner(deps.hub, {
      machineId: "m2",
      host: false,
      credential: credentialOf(deps.hub, "m3"),
    });
    assert.equal(borrowed.closed?.reason, REJECT_REASON.credential);
    // 被拒绝之前发来的消息不会被当成这台机器的。
    const early = connectRunner(deps.hub, {
      machineId: "m2",
      host: false,
      credential: "y".repeat(43),
    });
    early.receive({ type: "done", jobId, seq: 1, status: "failed", error: "冒充" });
    while (!early.closed) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(early.sent, []);

    await deps.persist.settled();
    assert.equal(owner.closed, undefined);
    assert.ok(deps.hub.isOnline("m2"));
    assert.equal(deps.hub.job(jobId)?.status, "running");
    assert.deepEqual(await row("m2"), before);
    // 原来那台照常收发。
    owner.receive({ type: "done", jobId, seq: 1, status: "succeeded" });
    assert.deepEqual(owner.sent.at(-1), { type: "ack", jobId });
  });

  test("机器被移除后凭证作废，再连被拒绝", async () => {
    const deps = await testDeps(t.db);
    await joinRunner(deps.hub, { machineId: "m4", host: false });
    const credential = credentialOf(deps.hub, "m4");
    await t.db.delete(machines).where(eq(machines.id, "m4"));
    const ws = await joinRunner(deps.hub, { machineId: "m4", host: false, credential });
    assert.deepEqual(ws.closed, { code: REJECT_CODE, reason: REJECT_REASON.unknown });
  });

  test("加入密钥不对的新机器被拒绝，表里不多出它", async () => {
    const deps = await testDeps(t.db);
    const ws = await joinRunner(deps.hub, { machineId: "m5", host: false, joinKey: "x" });
    assert.deepEqual(ws.closed, { code: REJECT_CODE, reason: REJECT_REASON.joinKey });
    assert.equal(await row("m5"), undefined);
  });

  test("主机：只能用主机加入密钥加入；之后是不是主机以库里记的为准，不看 hello", async () => {
    const deps = await testDeps(t.db);
    const claimed = await joinRunner(deps.hub, {
      machineId: "fake-host",
      host: true,
      joinKey: TEST_JOIN_KEY,
    });
    assert.deepEqual(claimed.closed, { code: REJECT_CODE, reason: REJECT_REASON.notHost });
    assert.equal(await row("fake-host"), undefined);

    // 用主机加入密钥加入的一定是主机，即使 hello 里没说。
    const host = await joinRunner(deps.hub, {
      machineId: "h1",
      host: false,
      joinKey: TEST_HOST_KEY,
    });
    assert.equal(host.closed, undefined);
    assert.equal((await row("h1"))!.isHost, true);
    const seen: boolean[] = [];
    deps.hub.listen({ onConnect: (hello) => void seen.push(hello.host) });
    // 普通机器用自己的凭证连接时说自己是主机，也还是普通机器。
    await joinRunner(deps.hub, {
      machineId: "m2",
      host: true,
      credential: credentialOf(deps.hub, "m2"),
    });
    await joinRunner(deps.hub, {
      machineId: "h1",
      host: false,
      credential: credentialOf(deps.hub, "h1"),
    });
    assert.deepEqual(seen, [false, true]);
    await deps.persist.settled();
    assert.equal((await row("m2"))!.isHost, false);
  });

  test("鉴权查库出错：用 1011 关闭（runner 会重连），不算拒绝", async () => {
    const deps = await testDeps(t.db, {});
    const original = console.error;
    console.error = () => {};
    try {
      // 机器 id 里有 0 字节，查库时被 PostgreSQL 拒绝。
      const ws = await joinRunner(deps.hub, { machineId: "m\0", host: false, credential: "c" });
      assert.equal(ws.closed?.code, 1011);
    } finally {
      console.error = original;
    }
  });
});
