/** 群聊投票。通知和结果随投票一起提交，提交后再广播消息，不触发 Bot 任务。 */
import type { CreatePoll, Member, PollAction } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { findChat, lockChat } from "./chats.repository.ts";
import { insertMessage } from "./messages.repository.ts";
import { presentMessage } from "./messages.presenter.ts";
import type { MessagesService } from "./messages.service.ts";
import { insertPoll, listPolls, lockPoll, savePoll } from "./polls.repository.ts";
import { presentPoll, pollSummary } from "./polls.presenter.ts";

async function note(tx: Executor, channelId: string, authorId: string, text: string) {
  return presentMessage(
    await insertMessage(tx, {
      channelId,
      authorId,
      authorKind: "member",
      parts: [{ kind: "text", text }],
    }),
  );
}

/** 群聊成员共享投票，只有发起人能结束和发布结果。 */
export function createPollsService(db: Db, messages: MessagesService) {
  return {
    async list(channelId: string, member: Member) {
      return (await listPolls(db, channelId)).map((row) => presentPoll(row, member.id));
    },
    async create(channelId: string, member: Member, body: CreatePoll) {
      const result = await db.transaction(async (tx) => {
        await lockChat(tx, channelId);
        const chat = await findChat(tx, channelId);
        if (!chat || chat.botId) throw new AppError("not-found", "没有这个群聊");
        const row = await insertPoll(tx, {
          ...body,
          channelId,
          creatorId: member.id,
          creator: member.name,
          deadline: body.deadline === null ? null : new Date(body.deadline),
        });
        const message = await note(
          tx,
          channelId,
          member.id,
          `发起投票：${row.question}\n点群聊顶部的「投票」参与。`,
        );
        return { message, poll: presentPoll(row, member.id) };
      });
      messages.publish(result.message);
      return result.poll;
    },
    async act(channelId: string, member: Member, action: PollAction) {
      const result = await db.transaction(async (tx) => {
        const row = await lockPoll(tx, channelId, action.id);
        if (!row) throw new AppError("not-found", "没有这个投票");
        const poll = presentPoll(row, member.id);
        if (action.kind !== "vote" && !poll.mine)
          throw new AppError("conflict", "只有发起人可以结束或发布结果");
        if (action.kind === "publish") {
          if (!poll.closed || row.published)
            throw new AppError("conflict", row.published ? "结果已发到群聊" : "请先结束投票");
          row.published = true;
        } else {
          if (poll.closed) throw new AppError("conflict", "投票已结束");
          if (action.kind === "close") row.closed = true;
          else {
            const choices = action.choices;
            if (!row.multiple && choices.length !== 1)
              throw new AppError("invalid", "单选只能选择一项");
            if (choices.some((i) => i >= row.options.length))
              throw new AppError("invalid", "没有这个选项");
            row.ballots = row.ballots.filter((b) => b.memberId !== member.id);
            row.ballots.push({
              memberId: member.id,
              name: row.anonymous ? null : member.name,
              choices,
            });
          }
        }
        await savePoll(tx, row);
        const message =
          action.kind === "publish"
            ? await note(tx, channelId, member.id, pollSummary(poll))
            : undefined;
        return { message, poll: presentPoll(row, member.id) };
      });
      if (result.message) messages.publish(result.message);
      return result.poll;
    },
  };
}
