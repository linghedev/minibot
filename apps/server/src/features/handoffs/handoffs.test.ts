/** 通过登录接口验证交接包发布、并发更新和上一版快照。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Handoff, HandoffSummary } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队交接包", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("只有登录成员能读写，同一基准只接受一次发布", async () => {
    const app = await testDeps(t.db);
    const web = testClient(app.http);
    const url = "/api/handoffs";
    const draft = {
      title: "交付",
      background: "上线说明",
      decisions: "",
      tasks: "检查",
      people: "",
      resources: "",
      sources: [],
    };
    assert.equal((await web.get(url)).status, 401);
    await web.post("/api/setup", {
      name: "小林",
      email: "lin@example.com",
      password: "correct horse",
    });
    assert.equal((await web.post(url, { ...draft, title: " " })).status, 400);
    const first = (await web.post<Handoff>(url, draft)).body;
    assert.equal(first.publisher, "小林");
    const path = url + "/" + first.id;
    assert.equal((await testClient(app.http).get(path)).status, 401);
    const update = { ...draft, title: "新版", base: { id: first.id, version: 1 } };
    const responses = await Promise.all([web.post(url, update), web.post(url, update)]);
    assert.deepEqual(responses.map((r) => r.status).toSorted(), [200, 409]);
    const versions = (await web.get<Handoff[]>(path)).body;
    assert.deepEqual(versions[1], first);
    assert.equal(versions[0]?.version, 2);
    assert.deepEqual(
      (await web.get<HandoffSummary[]>(url)).body.map((r) => r.title),
      ["新版"],
    );
  });
});
