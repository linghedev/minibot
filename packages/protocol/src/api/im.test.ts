/** 草稿决定不接受外部地址、调用者身份或借确认改写正文。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { imDraftDecisionSchema } from "./im.ts";

test("所有操作都带正整数版本，确认只核对目标，编辑沿用单条外发的文字限制", () => {
  const revision = 1;
  const confirm = { action: "confirm", expectedTarget: randomUUID(), revision };
  const edit = { action: "edit", text: "请在周五前确认", revision };
  const cancel = { action: "cancel", revision };
  assert.deepEqual(imDraftDecisionSchema.parse({ ...edit, text: "  " + edit.text + "  " }), edit);
  assert.ok(imDraftDecisionSchema.safeParse({ ...edit, text: "好".repeat(1900) }).success);
  for (const body of [confirm, edit, cancel]) {
    assert.deepEqual(imDraftDecisionSchema.parse(body), body);
    for (const value of [undefined, "1", 0, 1.5])
      assert.equal(imDraftDecisionSchema.safeParse({ ...body, revision: value }).success, false);
    for (const key of ["memberId", "target", "accountId", "peer", "fileId"])
      assert.equal(
        imDraftDecisionSchema.safeParse({ ...body, [key]: randomUUID() }).success,
        false,
      );
  }
  for (const text of [" ", "a\0b", "字".repeat(1901)])
    assert.equal(imDraftDecisionSchema.safeParse({ ...edit, text }).success, false);
  assert.equal(imDraftDecisionSchema.safeParse({ ...confirm, text: "换掉正文" }).success, false);
  assert.equal(
    imDraftDecisionSchema.safeParse({ ...confirm, expectedTarget: "群名" }).success,
    false,
  );
  assert.equal(imDraftDecisionSchema.safeParse({ action: "confirm", revision }).success, false);
});
