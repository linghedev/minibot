import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { SharedTable, TableRecord } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
describe("共享数据表接口", { skip: skipWithoutDatabase }, () => {
  const database = useTestDatabase();
  test("自定义列、整批校验和局部更新", async () => {
    const deps = await testDeps(database.db);
    const web = testClient(deps.http);
    const path = "/api/tables";
    assert.equal((await web.get(path)).status, 401);
    const email = "lin@example.test";
    await web.post("/api/setup", { name: "小林", email, password: "correct horse" });
    const list = async () => (await web.get<SharedTable[]>(path)).body;
    assert.deepEqual(new Set((await list()).map((t) => t.name)), new Set(["需求池", "内容排期"]));
    const table = "客户";
    const create = {
      action: "create",
      name: table,
      columns: [
        { name: "客户", type: "text" },
        { name: "状态", type: "select", options: ["待联系"] },
        { name: "时间", type: "date" },
        { name: "成员", type: "member" },
        { name: "链接", type: "link" },
      ],
    };
    assert.equal((await web.post(path, create)).status, 200);
    assert.equal((await web.post(path, create)).status, 409);
    await web.post(path, { action: "column", table, column: { name: "金额", type: "number" } });
    const cells = {
      客户: "小店",
      状态: "待联系",
      时间: "2028-02-29",
      成员: email,
      链接: "https://example.org",
      金额: "1.5",
    };
    for (const invalid of [
      { 金额: "NaN" },
      { 时间: "2027-02-29" },
      { 状态: "已联系" },
      { 链接: "abc" },
      { 成员: "陌生人" },
      { 缺列: "值" },
    ]) {
      assert.equal(
        (await web.post(path, { action: "add", table, rows: [cells, invalid] })).status,
        400,
      );
    }
    assert.equal((await list()).at(-1)!.rows.length, 0);
    const [row] = (await web.post<TableRecord[]>(path, { action: "add", table, rows: [cells] }))
      .body;
    assert.ok(row && row.updatedAt > 0);
    assert.equal(row.updatedBy, "小林");
    assert.notEqual(row.cells.成员, email);
    const patch = { action: "update", table, id: row.id, cells: { 金额: "2" } };
    assert.equal(
      (await web.post(path, { ...patch, table: "需求池", cells: { 票数: "2" } })).status,
      404,
    );
    await Promise.all([
      web.post(path, patch),
      web.post(path, { ...patch, cells: { 客户: "新店" } }),
    ]);
    const saved = (await list()).at(-1)!.rows[0]!;
    assert.deepEqual(saved.cells, { ...row.cells, 金额: "2", 客户: "新店" });
    assert.ok(saved.updatedAt >= row.updatedAt);
  });
});
