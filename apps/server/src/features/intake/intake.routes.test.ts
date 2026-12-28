import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { IntakeForm, IntakeResults } from "@minibot/protocol/api";
import { testClient } from "#testing/client.ts";
import { testDeps } from "#testing/app.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("匿名填写和团队管理", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("校验五种回答，关闭后保留明细并拒绝已打开页面的提交", async () => {
    const { http } = await testDeps(t.db);
    const team = testClient(http),
      guest = testClient(http);
    await team.post("/api/setup", {
      name: "成员",
      email: "member@example.com",
      password: "correct horse",
    });
    const questions = ["text", "long", "date", "single", "multiple"].map((kind) => ({
      kind,
      label: kind,
      options: ["single", "multiple"].includes(kind) ? ["甲", "乙"] : [],
    }));
    const body = { title: "报名", questions };
    assert.equal((await guest.post("/api/intake", body)).status, 401);
    assert.equal(
      (
        await team.post("/api/intake", {
          ...body,
          questions: [{ kind: "single", label: "方向", options: ["甲", "甲"] }],
        })
      ).status,
      400,
    );
    const form = (await team.post<IntakeForm>("/api/intake", body)).body;
    const manage = "/api/intake/" + form.id,
      fill = "/api/fill/" + form.id;
    assert.equal((await guest.get(manage)).status, 401);
    assert.equal((await guest.post(manage + "/close")).status, 401);
    const answers = [["小明"], ["说明\n第二行"], ["2028-02-29"], ["甲"], ["甲", "乙"]];
    for (const bad of [
      [],
      [[""], ...answers.slice(1)],
      answers.with(2, ["2027-02-29"]),
      answers.with(3, ["丙"]),
      answers.with(3, ["甲", "乙"]),
      answers.with(4, ["甲", "甲"]),
    ])
      assert.equal((await guest.post(fill, { answers: bad })).status, 400);
    assert.equal((await guest.post(fill, { answers })).status, 200);
    assert.deepEqual((await guest.get(fill)).body, form);
    assert.equal((await team.post(manage + "/close")).status, 200);
    assert.equal((await guest.post(fill, { answers })).status, 410);
    assert.deepEqual((await guest.get(fill)).body, { ...form, closed: true });
    const results = (await team.get<IntakeResults>(manage)).body;
    assert.deepEqual(
      results.entries.map((e) => e.answers),
      [answers],
    );
    assert.deepEqual((await team.get("/api/intake")).body, [
      { id: form.id, title: "报名", closed: true, count: 1 },
    ]);
  });
});
