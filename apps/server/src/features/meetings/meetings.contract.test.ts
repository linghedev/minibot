/** 经登录接口验证草稿、正式记录和原文之间的关系。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Meeting, MeetingSummary } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队会议记录", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("逐条确认，编辑撤回，旧版本不能覆盖新内容", async () => {
    const web = testClient((await testDeps(t.db)).http);
    const path = "/api/meetings";
    assert.equal((await web.get(path)).status, 401);
    await web.post("/api/setup", {
      name: "小乔",
      email: "qiao@example.test",
      password: "meeting test",
    });
    assert.equal((await web.post(path, { title: "", source: "  " })).status, 400);
    const source =
      " # 周会\r\n讨论：发布范围\n## 决定\n- 采用方案二\n## 待办\n- [ ] @李明 2027-01-04 更新文档\n";
    const { body: m } = await web.post<Meeting>(path, { title: "", source });
    assert.equal(m.title, "周会");
    const url = path + "/" + m.id;
    const history = async () =>
      (await web.get<MeetingSummary[]>(path)).body.find((row) => row.id === m.id)!;
    assert.deepEqual(
      m.items.map((i) => i.kind),
      ["point", "decision", "task"],
    );
    const [point, decision, task] = m.items;
    assert.equal(task!.owner, "李明");
    assert.equal(task!.due, "2027-01-04");
    assert.deepEqual((await history()).records, []);
    const apply = (revision: number, action: string, id: string, item?: unknown) =>
      web.patch<Meeting>(url, { revision, change: { action, id, item } });
    assert.equal((await apply(0, "toggle", task!.id)).status, 400);
    assert.equal((await apply(0, "confirm", decision!.id)).status, 200);
    assert.equal((await apply(0, "delete", decision!.id)).status, 409);
    await apply(1, "confirm", task!.id);
    await apply(2, "toggle", task!.id);
    assert.equal((await history()).records[1]?.done, true);
    await apply(3, "edit", task!.id, { ...task, owner: "小李", confirmed: true });
    assert.deepEqual(
      (await history()).records.map((i) => i.id),
      [decision!.id],
    );
    await apply(4, "delete", point!.id);
    const current = (await web.get<Meeting>(url)).body;
    assert.equal(current.source, source);
    assert.equal(current.items.length, 2);
    assert.equal(current.items[1]?.owner, "小李");
    assert.equal(current.items[1]?.confirmed, false);
  });
});
