/** 摘要按实际送达情况区分任务结果和各目标的发送结果。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ImDraft, ImReceipt } from "@minibot/protocol/api";
import { splitWork } from "#lib/chats/work-log.ts";
import { deliverySummary, draftStatus } from "./im-messages.logic.ts";

test("外发草稿卡留在原消息正文，普通聊天软件操作仍收进工作记录", () => {
  const send = { kind: "tool", id: "1", tool: "im", target: "send", state: "ok" } as const;
  const draft = { ...send, id: "2", target: "draft", imDraft: { id: "draft" } };
  assert.deepEqual(splitWork([send, draft]), {
    steps: [send],
    body: [{ part: draft, index: 1 }],
  });
});

test("确认草稿后仍按实际回执显示状态，送达未知时不显示已发送", () => {
  const draft: ImDraft = {
    id: "d",
    target: "g",
    platform: "feishu",
    name: "飞书群「项目组」",
    account: "助手",
    text: "请核对时间",
    revision: 2,
    state: "confirmed",
    participant: true,
  };
  const receipt: ImReceipt = {
    id: "a",
    draftId: draft.id,
    place: { platform: draft.platform, group: true, placeId: draft.target, name: "项目组" },
    text: draft.text,
    time: 0,
    kind: "explicit",
    state: "queued",
  };
  assert.equal(draftStatus({ ...draft, state: "pending" }), "待确认");
  assert.equal(draftStatus({ ...draft, state: "expired" }), "已失效");
  assert.equal(draftStatus({ ...draft, state: "cancelled" }), "已取消");
  assert.equal(draftStatus(draft), "已确认");
  assert.equal(draftStatus({ ...draft, receipt }), "发送中");
  assert.equal(draftStatus({ ...draft, receipt: { ...receipt, state: "unknown" } }), "送达未知");
  assert.equal(draftStatus({ ...draft, receipt: { ...receipt, state: "sent" } }), "已发送");
});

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
