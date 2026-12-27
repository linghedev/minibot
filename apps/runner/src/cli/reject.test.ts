import assert from "node:assert/strict";
import { test } from "node:test";
import { REJECT_REASON } from "@minibot/protocol";
import { rejectHint, missingKeyHint } from "./reject.ts";

test("工作环境身份失效时先建议恢复原始数据，不自动创建空工作区", () => {
  for (const reason of [
    REJECT_REASON.credential,
    REJECT_REASON.unknown,
    REJECT_REASON.removed,
    REJECT_REASON.taken,
    REJECT_REASON.hostRecovery,
  ]) {
    const hint = rejectHint(reason, "/x/machine.json")!;
    assert.match(hint, /恢复原数据目录.*\/x\/machine\.json/);
    assert.doesNotMatch(hint, /删掉/);
  }
  for (const reason of [REJECT_REASON.joinKey, REJECT_REASON.workspace])
    assert.match(rejectHint(reason, "/x")!, /MINIBOT_WORKSPACE_KEY.*device/);
  assert.match(missingKeyHint("/x"), /恢复原数据目录/);
  assert.equal(rejectHint("同一台机器有了新的连接", "/x"), undefined);
});
