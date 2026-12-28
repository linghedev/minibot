/** 接入页面的独立演示。所有授权都在内存内完成，避免发送凭证或通知。 */
import { ImHistorySheet, type ImConversation } from "#components/chat/im-messages.tsx";
import { ImDraftCard } from "#components/chat/im-draft.tsx";
import type { ImDraft, Message, ImHistory, ImReceipt, ImSource } from "@minibot/protocol/api";
import { useState } from "react";
import type { Bot, ImApp, ImPlatform } from "@minibot/protocol/api";
import { ImSettings } from "#views/bot/im-settings.tsx";

/** 只在设计稿内编辑和确认，模拟平台没有返回明确结果时保留正文的状态。 */
export function ImDraftSample() {
  const [draft, save] = useState<ImDraft>({
    id: "demo-draft",
    platform: "feishu",
    target: "demo-topic",
    name: "飞书群「项目组」 · 发布安排",
    account: "团队助手",
    text: "今晚 20:00 开始发布，预计 20:15 完成。\n如有变动，我会在群里同步。",
    state: "pending",
    participant: true,
    revision: 1,
  });
  return (
    <ImDraftCard
      draft={draft}
      actor="小周"
      decide={async (body) => {
        const next = { ...draft, revision: draft.revision + 1 };
        if (body.action === "edit") next.text = body.text.trim();
        else {
          next.decidedAt = Date.now();
          next.state = body.action === "confirm" ? "confirmed" : "cancelled";
          if (body.action === "confirm")
            next.receipt = {
              id: "demo-delivery",
              kind: "explicit",
              time: next.decidedAt,
              state: "unknown",
              text: draft.text,
              place: {
                platform: draft.platform,
                group: true,
                name: "项目组",
                placeId: draft.target,
              },
            };
        }
        save(next);
        return next;
      }}
    />
  );
}

/** 飞书展示群审批，其他平台可预览授权和个人绑定步骤。 */
export function DesignIm({ bot, bots }: { bot?: Bot; bots: readonly Bot[] }) {
  const [active, select] = useState<{ botId: string; platform: ImPlatform }>();
  const [apps, update] = useState<ImApp[]>(() => {
    const sample = bot ?? bots[0];
    return sample
      ? [
          {
            id: "demo",
            platform: "feishu",
            botId: sample.id,
            name: sample.name,
            state: "ready",
            bound: true,
            lastReceived: Date.now(),
            places: [
              {
                name: "项目组",
                group: true,
                platform: "feishu",
                placeId: "demo-group",
                approved: false,
              },
            ],
          },
        ]
      : [];
  });
  return (
    <ImSettings
      bot={bot}
      bots={bots}
      active={active}
      apps={apps}
      actions={{
        select,
        refresh: async () => {},
        clear: () => {},
        verify: async () => {},
        scan: async () => {
          throw new Error("设计稿里不创建真实应用");
        },
        save: async (botId, { platform }) => {
          const app: ImApp = {
            id: platform,
            name: bot?.name ?? "演示助手",
            botId,
            platform,
            state: "ready",
            bound: false,
            places: [],
          };
          update((prev) => [...prev, app]);
          return app;
        },
        code: async () => ({ code: "MB-DEMO", expiresAt: Date.now() + 600000 }),
        approve: async (id, approved) =>
          update((prev) =>
            prev.map((a) => ({
              ...a,
              places: a.places.map((p) => (p.placeId === id ? { ...p, approved } : p)),
            })),
          ),
        disconnect: async (id) => {
          update((prev) => prev.filter((a) => a.id !== id));
          select(undefined);
        },
        unbind: async (id) =>
          update((prev) => prev.map((a) => (a.id === id ? { ...a, bound: false } : a))),
      }}
    />
  );
}

/** 设计稿的群来源和回复核对共用真实组件，提交后仅在当前记录中添加回执。 */
export function useDesignImHistory(now: number) {
  const [selected, open] = useState<Message>();
  const [added, add] = useState<ImHistory[]>([]);
  const place: ImSource = {
    platform: "feishu",
    name: "项目组",
    topic: "发布安排",
    placeId: "demo-topic",
    group: true,
  };
  const request = "今晚几点上线？";
  const response = "今晚 20:00 上线，预计 20:15 完成。";
  const receipt: ImReceipt = {
    id: "demo-receipt",
    messageId: "demo-answer",
    time: now - 50000,
    text: response,
    state: "sent",
    place,
    kind: "reply",
  };
  const records: ImHistory[] = [
    {
      id: "demo-in",
      messageId: "demo-request",
      time: now - 60000,
      sender: "我",
      source: place,
      text: request,
    },
    {
      id: "demo-out",
      messageId: "demo-answer",
      time: receipt.time,
      sender: "Bot",
      source: place,
      text: response,
      receipt,
    },
    ...added,
  ];
  const im: ImConversation = {
    open,
    receipts: new Map([["demo-answer", [receipt]]]),
    retry: async () => {},
  };
  return {
    im,
    messages(botId: string, chatId: string, memberId: string): Message[] {
      return [
        {
          id: "demo-request",
          createdAt: now - 60000,
          chatId,
          author: { kind: "member", id: memberId },
          source: place,
          parts: [{ kind: "text", text: request }],
        },
        {
          id: "demo-answer",
          createdAt: receipt.time,
          chatId,
          author: { kind: "bot", id: botId },
          parts: [{ kind: "text", text: response }],
        },
      ];
    },
    sheet: selected && (
      <ImHistorySheet
        botId="bot-fs-26"
        message={selected}
        rows={records}
        error={undefined}
        reload={() => {}}
        close={() => open(undefined)}
        now={now}
        send={async (messageId, text, id) => {
          const sent = { ...receipt, id, messageId, text, time: Date.now() };
          add((prev) => [
            ...prev,
            { id, messageId, text, time: sent.time, sender: "Bot", source: place, receipt: sent },
          ]);
        }}
      />
    ),
  };
}
