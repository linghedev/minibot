/**
 * 已经在群里发出的成员消息按群等待接话。只有重新核对成员和启动任务时才进入全局派发队列。
 * 不等待其它 Bot 完成工作。群设置变化、来源失效和重启只给原消息补充说明，不把任务改交给陌生的 Bot。
 */
import { isDeepStrictEqual } from "node:util";
import type { Message } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import type { ShortText, TextUsage } from "#core/llm/short-text.ts";
import { botWorkspace } from "#features/bots/workspace.service.ts";
import { type ChatRow, chatUserNames, findChat } from "./chats.repository.ts";
import { chatAllowsBot, chatAllowsMember } from "./chats.service.ts";
import { finishGroupDelivery, interruptGroupDeliveries } from "./group-delivery.repository.ts";
import { addressedByName, type GroupQuestion, selectGroupBots } from "./group-selection.ts";
import { reportForMember } from "./handoffs.repository.ts";
import { messagesBetween } from "./history.repository.ts";
import { listWakeBots, readWakeSettings, type WakeBot } from "./runs.repository.ts";

const FAILED = "自动接话暂时不可用。需要 Bot 处理时，请用 @ 点名。";
const CHANGED = "群成员或接话设置已变更，请核对接收人后再发。";
const INTERRUPTED = "群消息已发出，Bot 接话中断。请核对已有回复后再点名。";
const SELECT_TIMEOUT = 6000;

/** 接话调用独立计量。只有模型确实报告了用量时才登记，选中零位时同样登记。 */
export type GroupSelection = {
  complete: ShortText;
  recordSelection: (input: TextUsage & { messageId: string; modelRef: string }) => Promise<void>;
};

type Pending = {
  chat: ChatRow;
  message: Message;
  memberId: string;
  bots: WakeBot[];
  explicit: string[] | undefined;
  deliver: (chat: ChatRow, bots: WakeBot[], ids: string[]) => Promise<string | undefined>;
};

function sameGroup(before: ChatRow, after: ChatRow) {
  return (
    before.restrictBots === after.restrictBots &&
    before.autoReply === after.autoReply &&
    before.leadBotId === after.leadBotId &&
    before.restrictUsers === after.restrictUsers &&
    isDeepStrictEqual(before.memberBotIds, after.memberBotIds) &&
    isDeepStrictEqual(before.userIds, after.userIds)
  );
}

async function question(db: Db, input: Pending, candidates: WakeBot[]): Promise<GroupQuestion> {
  const { chat, message, memberId } = input;
  const rows = await messagesBetween(db, chat.id, {
    before: message.id,
    after: undefined,
    limit: 8,
  });
  const recent: GroupQuestion["recent"] = [];
  for (const { message: row, run } of rows.toReversed()) {
    const text = row.parts
      .flatMap((part) => (part.kind === "text" ? [part.text] : []))
      .join("")
      .trim();
    if (!text || row.source || row.authorKind === "routine") continue;
    if (row.authorKind === "member") {
      recent.push({ speaker: row.authorId === memberId ? "当前成员" : "其他成员", text });
      continue;
    }
    if (run?.status !== "succeeded") continue;
    const known = input.bots.find((bot) => bot.id === row.authorId);
    if (!known || !chatAllowsBot(chat, known.id)) continue;
    const author = row.reference?.author;
    const elapsed = message.createdAt - (run.endedAt ?? row.createdAt).getTime();
    const latest = row.id === rows[0]?.message.id && elapsed >= 0 && elapsed < 20 * 60 * 1000;
    recent.push({
      speaker: "Bot " + known.name,
      text,
      botId: known.id,
      forSender:
        latest &&
        ((author?.kind === "member" && author.id === memberId) ||
          (run.origin?.kind === "delegated" &&
            (await reportForMember(db, run.origin.parentId, run.id, memberId)))),
    });
  }
  return {
    text: message.parts[0]?.kind === "text" ? message.parts[0].text : "",
    bots: candidates.map(({ id, name, prompt }) => ({ id, name, prompt })),
    recent,
  };
}

/** 与消息的事务标记配套使用。选择期间允许同群继续记消息，不允许同一群的后来者先执行。 */
export function createGroupDelivery(deps: {
  db: Db;
  hub: Hub;
  events: Events;
  selection: GroupSelection;
  exclusive<T>(work: () => Promise<T>): Promise<T>;
}) {
  const { db, hub, events, selection } = deps;
  const queues = new Map<string, Promise<void>>();
  const stopped = new AbortController();

  async function choose(input: Pending): Promise<string[] | undefined> {
    if (input.explicit) return input.explicit;
    const members = input.bots.filter((bot) => chatAllowsBot(input.chat, bot.id));
    if (!members.length) return [];
    const people = await chatUserNames(db);
    const request = await question(db, input, members);
    const direct = addressedByName(
      request,
      people.map((person) => person.name),
    );
    if (direct) return direct;
    const candidates = members
      .filter((bot) => botWorkspace(bot, bot.workspaceAuthorized, hub).status === "ready")
      .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (!candidates.length) return [];
    request.bots = candidates;
    const settings = await readWakeSettings(db);
    const modelRef = settings.defaultModel ?? candidates.find((bot) => bot.model)?.model;
    if (!modelRef) return undefined;
    // 网络适配器即使没有及时响应取消信号，也不能让后面的明确点名无限等待。
    const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(SELECT_TIMEOUT)]);
    if (signal.aborted) return;
    const selected = selectGroupBots(selection.complete, modelRef, request, signal)
      .then(async (response) => {
        if (response.usage)
          await selection
            .recordSelection({ messageId: input.message.id, modelRef, ...response.usage })
            .catch(() => console.error("记录群聊接话用量失败", input.message.id));
        return response.ids;
      })
      .catch(() => undefined);
    return Promise.race([
      selected,
      new Promise<undefined>((resolve) =>
        signal.addEventListener("abort", () => resolve(undefined), { once: true }),
      ),
    ]);
  }

  async function run(input: Pending): Promise<string | undefined> {
    if (stopped.signal.aborted) return INTERRUPTED;
    if (!input.explicit) {
      const chat = await findChat(db, input.chat.id);
      if (!chat) return;
      if (!sameGroup(input.chat, chat) || !chatAllowsMember(chat, input.memberId)) return CHANGED;
    }
    const ids = await choose(input);
    if (stopped.signal.aborted) return INTERRUPTED;
    if (!ids) return FAILED;
    if (!ids.length) return;
    return deps.exclusive(async () => {
      if (stopped.signal.aborted) return INTERRUPTED;
      const chat = await findChat(db, input.chat.id);
      if (!chat) return;
      if (!sameGroup(input.chat, chat) || !chatAllowsMember(chat, input.memberId)) return CHANGED;
      const [allBots, people] = await Promise.all([listWakeBots(db), chatUserNames(db)]);
      if (!people.some((person) => person.id === input.memberId)) return CHANGED;
      for (const id of ids) {
        const bot = allBots.find((item) => item.id === id);
        const initial = input.bots.find((item) => item.id === id);
        if (
          !bot ||
          !initial ||
          !chatAllowsBot(chat, id) ||
          bot.name !== initial.name ||
          (!input.explicit && bot.prompt !== initial.prompt)
        )
          return CHANGED;
      }
      return input.deliver(chat, allBots, ids);
    });
  }
  async function finish(messageId: string, notice?: string) {
    try {
      const changed = await finishGroupDelivery(db, messageId, notice);
      if (changed) events.publish({ type: "part", messageId, ...changed });
    } catch (error) {
      // 原文已送达，保留未清除的标记供重启时核对，不能让网页以为整条消息需要重发。
      console.error("记录群聊接话结果失败", messageId, error);
    }
  }

  return {
    pending: (chatId: string) => queues.has(chatId),
    /** 没有前序等待的明确点名已经持有派发锁。原文与待处理标记同事务保存，全部下发后才能清除标记。 */
    async immediate<T>(messageId: string, deliver: () => Promise<T>) {
      try {
        const result = await deliver();
        await finish(messageId);
        return result;
      } catch (error) {
        console.error("处理群聊消息失败", messageId, error);
        await finish(messageId, INTERRUPTED);
      }
    },
    enqueue(input: Pending) {
      const id = input.chat.id;
      const messageId = input.message.id;
      const prior = queues.get(id) ?? Promise.resolve();
      const next = prior
        .then(async () => {
          const notice = await run(input).catch((error) => {
            console.error("处理群聊消息失败", messageId, error);
            return INTERRUPTED;
          });
          await finish(messageId, notice);
        })
        .finally(() => {
          if (queues.get(id) === next) queues.delete(id);
        });
      queues.set(id, next);
    },
    recover: () => interruptGroupDeliveries(db),
    async close() {
      stopped.abort();
      await Promise.all(queues.values());
    },
  };
}
