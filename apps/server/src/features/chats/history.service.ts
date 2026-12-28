/**
 * Bot 被唤醒时的背景（PRD C-6）：这个对话里、这次的消息之前，它在这段上下文里还没读过的消息，每条写明是谁说的。
 * 由派发（`dispatch.service.ts`）在开始任务前调用，拼成提示词在 `prompt.ts`，查询在 `history.repository.ts`。
 *
 * 「一段上下文」是「Bot + 会话 id + 机器」（D1）：会话文件存在机器上，Bot 换了机器，新机器上没有它。所以找它上一次发言时
 * 只认在它现在这台机器上执行的任务；在别的机器上的回复（同一个会话 id）当作背景带上，这样换回原来的机器时，
 * 接着用那里的会话也不会漏掉中间在别处发生的事。换机器的那条事件行（`machine-changed`）也作为背景带上。
 */
import { imLabel, type Part } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import type { ChatRow } from "./chats.repository.ts";
import {
  hasMovedAway,
  lastNotice,
  lastReplyIn,
  memberNames,
  messagesBetween,
  repliesUnfinishedAt,
  runInputs,
} from "./history.repository.ts";
import type { LiveRuns } from "./live-runs.ts";
import { messagesByIds, type MessageRow } from "./messages.repository.ts";
import { withQuote, attachmentNote, replyText, type Spoken } from "./prompt.ts";
import type { RunRow, WakeBot } from "./runs.repository.ts";

// Bot 在一段新的上下文里第一次被唤醒时，带上对话里最近的这么多条消息作为背景（和 PRD R-5 给例行任务的交接一样多）。
const FIRST_WAKE_MESSAGES = 20;

// Bot 上次发言之后的新消息最多带这么多条，更早的不带：它需要时可以让成员说明。
const NEW_MESSAGES_MAX = 50;

// 别的 Bot 在这个 Bot 上次被唤醒时还没做完、之后才做完的回复，最多往回找这么多条。
const LATE_REPLIES_MAX = 10;

const plainText = (parts: readonly Part[]) =>
  parts.map((part) => (part.kind === "text" ? part.text : "")).join("");

// 换机器的事件行：server 替 Bot 发的、没有任务的消息里唯一的一段（D1）。
const isMachineChange = (parts: readonly Part[]) =>
  parts.length === 1 && parts[0]!.kind === "machine-changed";

/**
 * 给模型看的称呼。`reader` 是读这段提示词的 Bot；`run` 是这条回复的任务；`here` 是 reader 现在的这段上下文。
 * @param names 成员 id 到名字
 * @param allBots 全部 Bot，按 id 找名字
 */
function whoSaid(
  row: MessageRow,
  names: Map<string, string>,
  allBots: readonly WakeBot[],
  reader: WakeBot,
  run?: Pick<RunRow, "sessionId" | "machineId"> | null,
  here?: { sessionId: string; machineId: string },
): string {
  if (row.authorKind === "member")
    return (
      `成员 ${names.get(row.authorId) ?? "（已删除的成员）"}` +
      (row.source ? " · " + imLabel(row.source) : "")
    );
  if (row.authorKind === "routine") {
    // 例行任务的消息记着它属于哪个 Bot（`authorId`）。
    if (row.authorId === reader.id) return `你的例行任务「${row.routineName ?? ""}」`;
    const owner = allBots.find((bot) => bot.id === row.authorId)?.name ?? "（已删除的 Bot）";
    return `Bot ${owner} 的例行任务「${row.routineName ?? ""}」`;
  }
  if (row.authorId === reader.id) {
    if (!run && row.mentions?.some((mention) => mention.kind === "bot"))
      return "你在群里发给同事的请求";
    if (!run) return "server 的记录";
    if (here && run.sessionId === here.sessionId && run.machineId !== here.machineId)
      return "你自己（在另一台机器上的回复）";
    return "你自己（在另一段上下文里的回复，比如例行任务触发的那次）";
  }
  return `Bot ${allBots.find((bot) => bot.id === row.authorId)?.name ?? "（已删除的 Bot）"}`;
}

/** 找背景时要知道的：在哪个对话里、这次的消息是哪一条、全部 Bot（找 `@` 和称呼用）。 */
export type HistoryScope = { chat: ChatRow; trigger: MessageRow; allBots: readonly WakeBot[] };

/** Bot 被唤醒时的背景这一部分，见 `createHistory`。 */
export type History = ReturnType<typeof createHistory>;

/**
 * 创建背景这一部分。由 `runs.service.ts` 建一次。
 * @param deps `live` 用来按内存里的内容写执行中的回复；`attachments` 查背景里成员消息的附件
 */
export function createHistory(deps: { db: Db; live: LiveRuns; attachments: AttachmentsService }) {
  const { db, live, attachments } = deps;

  return {
    /**
     * 这次的消息是谁说的（给 `reader` 看的称呼）。
     */
    async speaker(scope: HistoryScope, reader: WakeBot): Promise<string> {
      const { trigger } = scope;
      const names = await memberNames(
        db,
        trigger.authorKind === "member" ? [trigger.authorId] : [],
      );
      return whoSaid(trigger, names, scope.allBots, reader);
    },

    /**
     * 这个对话里、这次的消息之前，`bot` 在 `sessionId` 这段上下文里还没读过的消息，从早到晚。`machineId` 是它现在所在的机器。
     * @returns `said` 是背景；`first` 为真表示它在这段上下文里是第一次被唤醒，`said` 是对话里最近的几条
     */
    async background(
      scope: HistoryScope,
      bot: WakeBot,
      sessionId: string,
      machineId: string,
    ): Promise<{ said: Spoken[]; first: boolean }> {
      const { chat, trigger, allBots } = scope;
      const where = { chatId: chat.id, botId: bot.id };
      const here = { sessionId, machineId };
      // 它在这段上下文里的上一条回复：只认在现在这台机器上执行的任务，会话文件在那台机器上（见本文件开头）。
      // 那之前的消息，上一次任务的提示词里已经带过了。
      const lastHere = await lastReplyIn(db, where, here);
      // 对话本身那段上下文里，替它发的提示（机器离线、没有模型）也算：提示里写了「未执行」，那之前的消息成员要重新发。
      // 有上一条回复时只看那之后的提示。在这台机器上还没有过任务、而它换过机器（在别的机器上有过这段上下文的任务，或者有换机器的事件行）时
      // 不看提示：这台机器上没有会话文件，要按一段新的上下文带上最近的消息。例行任务每次用新的会话，不受这些提示影响。
      const moved = !lastHere && (await hasMovedAway(db, where, here));
      const notice =
        sessionId === chat.id && !moved
          ? await lastNotice(db, where, trigger.id, lastHere?.id)
          : undefined;
      const last = notice ?? lastHere;
      // 回执与结束状态按顺序入库，用户可能在网页收到结束事件后立刻发下一条。
      if (lastHere && live.get(lastHere.runId)?.endedAt) await live.settled();
      const inputs = lastHere && !notice ? await runInputs(db, lastHere.runId) : [];
      const applied = new Set(
        inputs.filter((i) => i.delivery === "applied" || i.delivery === null).map((i) => i.id),
      );
      const missing = inputs
        .filter((i) => i.delivery === "pending" || i.delivery === "accepted")
        .map((i) => i.id);
      // 等待群聊接话时，后续消息会先于 Bot 的回复入库。上次实际只读到触发消息，不能从回复之后才开始补。
      const readThrough =
        chat.botId === null && last?.reference?.author.kind === "member"
          ? last.reference.id
          : last?.id;
      const fresh = await messagesBetween(db, chat.id, {
        before: trigger.id,
        after: readThrough,
        except: last?.id,
        limit: last ? NEW_MESSAGES_MAX : FIRST_WAKE_MESSAGES,
      });
      // 排在它上一条回复之前、但那时还没做完的回复（同一条消息 @ 了几个 Bot，各自的回复几乎同时建好）：上次没读到内容，这次补上。
      const late = last
        ? await repliesUnfinishedAt(db, chat.id, last.id, LATE_REPLIES_MAX, readThrough)
        : [];

      // 即使中间群聊消息很多，未收到回执的插话也不能被最近消息条数挤掉。
      const pending = missing.filter(
        (id) => !fresh.some((row) => row.message.id === id) && id !== trigger.id,
      );
      const earlier = pending.length ? await messagesByIds(db, pending) : [];
      const rows = [...late.toReversed(), ...earlier, ...fresh.toReversed()].filter(
        ({ message, run }) => {
          if (message.authorKind === "bot") {
            if (message.authorId !== bot.id) return true;
            // 它自己的话：没有任务的是离线之类的提示，不带；server 替它发的、它自己不知道的事除外（D1 换机器的事件行、
            // D5 成员填了凭证）。同一段上下文里的它本来就记得；只留别的上下文里的（如例行任务的结果、在别的机器上的回复）。
            if (run === null)
              return (
                message.mentions?.some((mention) => mention.kind === "bot") ||
                message.reference?.author.kind === "bot" ||
                isMachineChange(message.parts) ||
                message.parts.some((part) => part.kind === "secret-filled")
              );
            return run.sessionId !== sessionId || run.machineId !== machineId;
          }
          return !applied.has(message.id);
        },
      );

      const fromMembers = rows.filter((row) => row.message.authorKind === "member");
      const names = await memberNames(
        db,
        rows.flatMap(({ message }) =>
          message.authorKind === "member"
            ? [message.authorId]
            : message.parts.flatMap((part) =>
                part.kind === "machine-changed" || part.kind === "secret-filled"
                  ? [part.memberId]
                  : [],
              ),
        ),
      );
      // 背景里的附件只写文件名，不下载（PRD C-12）。
      const attached = await attachments.of(fromMembers.map((row) => row.message.id));
      const said: Spoken[] = [];
      for (const { message, run } of rows) {
        const shown = live.message(message, run);
        const text =
          message.authorKind === "bot"
            ? replyText(shown.parts, shown.run?.status, (id) => names.get(id))
            : [
                withQuote(plainText(shown.parts), shown.reference),
                attachmentNote(attached.get(message.id) ?? []),
              ]
                .filter((piece) => piece.trim() !== "")
                .join("\n");
        if (text.trim() === "") continue;
        const who = whoSaid(message, names, allBots, bot, run, here);
        said.push({
          who,
          at: shown.createdAt,
          text,
          ...(missing.includes(message.id) && { unconfirmed: true }),
        });
      }
      return { said, first: !last };
    },
  };
}
