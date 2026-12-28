import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Announcement, Invite } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队公告", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("两位成员发布、确认、更新和归档，回执只对作者可见", async () => {
    const { http } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http);
    const path = "/api/announcements";
    assert.equal((await b.get(path)).status, 401);
    await a.post("/api/setup", {
      name: "阿林",
      email: "lin@example.com",
      password: "correct horse",
    });
    const { token } = (await a.post<Invite>("/api/invites")).body;
    await b.post("/api/invites/" + token + "/accept", {
      name: "小周",
      email: "zhou@example.com",
      password: "battery staple",
    });
    const draft = { title: "周会", body: "周五上午", deadline: Date.now() + 60000, pinned: true };
    assert.equal((await a.post(path, { ...draft, title: " " })).status, 400);
    assert.equal((await a.post(path, draft)).status, 200);
    await b.post(path, { ...draft, pinned: false, title: "其他" });
    const first = async (client: typeof a) => (await client.get<Announcement[]>(path)).body[0]!;
    const post = await first(b);
    assert.equal(post.title, draft.title);
    assert.equal(post.deadline, draft.deadline);
    assert.equal(post.read, false);
    assert.equal(post.receipts, null);
    const url = path + "/" + post.id;
    const receipt = async () => (await first(a)).receipts?.[0];
    assert.equal((await receipt())?.name, "小周");
    assert.equal((await receipt())?.read, false);
    assert.equal((await b.patch(url, draft)).status, 404);
    assert.equal((await b.post(url + "/archive")).status, 404);
    for (let i = 0; i < 2; i++)
      assert.equal((await b.post(url + "/read", { version: 1 })).status, 200);
    assert.equal((await receipt())?.read, true);
    assert.equal((await first(b)).read, true);
    await a.patch(url, { ...draft, pinned: false });
    await a.patch(url, draft);
    assert.equal((await receipt())?.read, true);
    await a.patch(url, { ...draft, body: "改到下午" });
    assert.ok((await first(b)).updatedAt);
    assert.equal((await first(b)).read, false);
    assert.equal((await b.post(url + "/read", { version: 1 })).status, 409);
    assert.equal((await b.post(url + "/read", { version: 2 })).status, 200);
    assert.equal((await a.post(url + "/archive")).status, 200);
    assert.equal((await first(b)).archived, true);
    assert.equal((await receipt())?.read, true);
    assert.equal((await a.patch(url, draft)).status, 409);
  });
});
