import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CalendarRecord, Member } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队日历", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("校验负责人和日期，跨会话读取并完成事项", async () => {
    const { http } = await testDeps(t.db);
    const client = testClient(http);
    const credentials = { email: "test@example.com", password: "calendar example" };
    await client.post("/api/setup", { ...credentials, name: "小林" });
    const member = (await client.get<Member[]>("/api/members")).body[0]!;
    const input = {
      title: " 发布预告 ",
      day: "2028-02-29",
      owner: "member:" + member.id,
      note: "社区",
      kind: "content",
    };
    assert.equal(
      (await client.post("/api/calendar", { ...input, owner: "bot:missing" })).status,
      400,
    );
    assert.equal((await client.post("/api/calendar", { ...input, day: "2027-02-29" })).status, 400);
    const created = (await client.post<CalendarRecord>("/api/calendar", input)).body;
    assert.equal(created.title, "发布预告");
    const other = testClient(http);
    await other.post("/api/login", credentials);
    assert.deepEqual((await other.get("/api/calendar")).body, [created]);
    await other.patch("/api/calendar/" + created.id, { done: true });
    assert.deepEqual((await client.get("/api/calendar")).body, [{ ...created, done: true }]);
  });
});
