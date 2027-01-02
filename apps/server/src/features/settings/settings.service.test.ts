import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { settings } from "#core/db/schema/index.ts";
import { loadSettings } from "./settings.service.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("设置", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("第一次读时插入默认设置，之后不变", async () => {
    const first = await loadSettings(t.db);
    assert.equal(first.teamMemory, "");
    assert.equal(first.defaultModel, null);
    assert.ok(
      Intl.supportedValuesOf("timeZone").includes(first.defaultTimezone) ||
        first.defaultTimezone === "UTC",
    );

    const second = await loadSettings(t.db);
    assert.deepEqual(second, first);
    assert.equal((await t.db.select().from(settings)).length, 1);
  });

  test("同时第一次读也只有一行", async () => {
    await Promise.all(Array.from({ length: 5 }, () => loadSettings(t.db)));
    assert.equal((await t.db.select().from(settings)).length, 1);
  });
});
