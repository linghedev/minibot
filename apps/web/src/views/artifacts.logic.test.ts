import assert from "node:assert/strict";
import test from "node:test";
import { lineChanges } from "./artifacts.logic.ts";
test("增删行分别标原文和新版行号，忽略换行符差异", () => {
  assert.deepEqual(lineChanges("甲\r\n乙\r\n丙", "甲\n新\n乙\n丁"), {
    removed: ["− 3  丙"],
    added: ["+ 2  新", "+ 4  丁"],
  });
  assert.deepEqual(lineChanges("甲", "甲"), { removed: [], added: [] });
  assert.deepEqual(lineChanges("甲", "乙\n甲"), { removed: [], added: ["+ 1  乙"] });
});
