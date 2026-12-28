import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Chat, Invite, Poll, MessagePage } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { polls } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("群聊投票", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("两人改票、匿名、到期、结束和写回", async () => {
    const { http } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http);
    await a.post("/api/setup", { name: "小田", email: "a@example.com", password: "correct horse" });
    const invite = (await a.post<Invite>("/api/invites")).body;
    await b.post(`/api/invites/${invite.token}/accept`, {
      name: "小王",
      email: "b@example.com",
      password: "correct horse",
    });
    const group = (await a.post<Chat>("/api/chats", { name: "发布" })).body;
    const base = `/api/chats/${group.id}`,
      url = base + "/polls",
      action = url + "/action";
    const create = {
      question: "哪天发布？",
      options: ["周一", "周二"],
      multiple: false,
      anonymous: false,
      deadline: null,
    };
    for (const bad of [{ options: ["一"] }, { options: ["一", " 一 "] }, { deadline: 1 }])
      assert.equal((await a.post(url, { ...create, ...bad })).status, 400);
    const { id } = (await a.post<Poll>(url, create)).body;
    const vote = { id, kind: "vote", choices: [0] };
    for (const choices of [[0, 1], [0, 0], [2], []])
      assert.equal((await b.post(action, { ...vote, choices })).status, 400);
    await Promise.all([a.post(action, vote), b.post(action, vote)]);
    const changed = (await b.post<Poll>(action, { ...vote, choices: [1] })).body;
    assert.equal(changed.participants, 2);
    assert.deepEqual(
      changed.options.map((o) => [o.percent, o.voters]),
      [
        [50, ["小田"]],
        [50, ["小王"]],
      ],
    );
    const publish = { id, kind: "publish" },
      close = { id, kind: "close" };
    assert.equal((await b.post(action, close)).status, 409);
    assert.equal((await a.post(action, publish)).status, 409);
    assert.equal((await a.post<Poll>(action, close)).body.closed, true);
    assert.equal((await b.post(action, vote)).status, 409);
    assert.equal((await b.post(action, publish)).status, 409);
    assert.deepEqual(
      (await Promise.all([a.post(action, publish), a.post(action, publish)]))
        .map((r) => r.status)
        .toSorted(),
      [200, 409],
    );
    const page = (await b.get<MessagePage>(base + "/messages")).body;
    assert.equal(JSON.stringify(page).split("投票结果").length, 2);
    assert.match(JSON.stringify(page), /周一：1 票（50%）/);
    const secret = (
      await a.post<Poll>(url, {
        ...create,
        multiple: true,
        anonymous: true,
        deadline: Date.now() + 60000,
      })
    ).body;
    const multi = { ...vote, id: secret.id, choices: [0, 1] };
    assert.deepEqual((await b.post<Poll>(action, multi)).body.choices, [0, 1]);
    const results = (await a.get<Poll[]>(url)).body;
    assert.equal(results.length, 2);
    assert.deepEqual(results[0]?.choices, []);
    assert.deepEqual(
      results[0]?.options.map((o) => o.percent),
      [100, 100],
    );
    assert.doesNotMatch(JSON.stringify(results[0]), /小王|voters|memberId/);
    await t.db
      .update(polls)
      .set({ deadline: new Date(0) })
      .where(eq(polls.id, secret.id));
    assert.equal((await b.post(action, multi)).status, 409);
    assert.equal((await b.get<Poll[]>(url)).body[0]?.closed, true);
  });
});
