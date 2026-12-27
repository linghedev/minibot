/** 摘要按实际送达情况区分任务结果和各目标的发送结果。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ImReceipt } from "@minibot/protocol/api";
import { deliverySummary } from "./im-messages.logic.ts";
test("分片、群和话题按编号区分，补发前展示不确定的状态", () => {
  const row: ImReceipt = {
    id: "a",
    place: { platform: "feishu", group: true, placeId: "g", name: "项目组" },
    text: "收到",
    time: 0,
    kind: "reply",
    state: "sent",
  };
  const inTopic = { ...row, place: { ...row.place, topic: "发布安排" } };
  assert.equal(deliverySummary([inTopic], true), "已发回飞书群「项目组」");
  assert.match(deliverySummary([inTopic]), /发布安排/);
  assert.match(deliverySummary([{ ...inTopic, kind: "explicit" }], true), /发布安排/);
  assert.equal(deliverySummary([row, row]), "已发回飞书群「项目组」");
  assert.equal(deliverySummary([row, { ...row, state: "unknown", file: "附件" }]), "送达未知");
  assert.equal(deliverySummary([row, { ...row, state: "failed" }]), "发送失败");
  assert.match(
    deliverySummary([
      { ...row, kind: "status" },
      { ...row, kind: "status", place: { ...row.place, placeId: "other" } },
    ]),
    /2 个会话只收到处理提示/,
  );
});
