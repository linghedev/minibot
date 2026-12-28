/**
 * 每位成员在每个对话保留最近一轮候选。用独立 Runner 会话作答，避免未选内容进入普通会话。
 * 候选随进程结束或一小时后释放，只有选中的问答经普通消息事件发布。
 */
import { randomUUID } from "node:crypto";
import type { Comparison, ComparisonBody } from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import { storable } from "#core/hub/hub.ts";
import { findJobModel, modelProblem } from "#core/llm/llm.ts";
import { requireReadyWorkspace } from "#features/bots/workspace.service.ts";
import { findChat } from "./chats.repository.ts";
import { chatAllowsBot } from "./chats.service.ts";
import { insertMessage, insertChosenAnswer } from "./messages.repository.ts";
import { presentMessage } from "./messages.presenter.ts";
import { listWakeBots, readWakeSettings, type WakeBot } from "./runs.repository.ts";
import type { RunsServiceDeps } from "./runs.service.ts";

type Answer = Comparison["answers"][number];
const keyOf = (chat: string, member: string) => JSON.stringify([chat, member]);

/** 每次派发独立处理错误。选用与普通发消息共用队列，追问不会读到只写了一半的问答。 */
export function createComparisons(
  { db, hub, models, messages, live }: RunsServiceDeps,
  exclusive: <T>(work: () => Promise<T>) => Promise<T>,
) {
  const rounds = new Map<string, { round: Comparison; expiry: NodeJS.Timeout }>();
  const pending = new Map<string, Answer>();
  hub.listen({
    onJobEnd(job) {
      const answer = pending.get(job.id);
      if (!answer) return;
      pending.delete(job.id);
      answer.text = job.parts
        .flatMap((p) => (p.kind === "text" ? [p.text] : []))
        .join("\n\n")
        .trim();
      if (job.status === "succeeded" && answer.text) answer.status = "done";
      else {
        answer.status = "failed";
        answer.error =
          job.error || (job.status === "cancelled" ? "任务已停止" : "没有收到完整的文字回答");
      }
    },
  });

  async function launch(answer: Answer, bot: WakeBot, question: string, teamMemory: string) {
    const id = randomUUID();
    try {
      const machineId = await requireReadyWorkspace(db, hub, bot);
      const model = findJobModel(models, answer.model);
      if (!model) throw new AppError("invalid", "没有可用模型，请检查模型设置");
      const problem = await modelProblem(models, answer.model);
      if (problem) throw new AppError("invalid", problem);
      pending.set(id, answer);
      if (
        !hub.startJob(
          {
            machineId,
            sessionId: randomUUID(),
            bot: { id: bot.id, name: bot.name, prompt: bot.prompt },
            model,
            teamMemory,
            botMemory: bot.memory,
            answerOnly: true,
            skills: [],
            mcpTools: [],
            attachments: [],
            prompt: question,
            ...(bot.thinking !== "off" && model.reasoning === true && { thinking: bot.thinking }),
          },
          id,
        )
      )
        throw new AppError("conflict", "工作环境已离线");
    } catch (error) {
      pending.delete(id);
      answer.status = "failed";
      answer.error = error instanceof AppError ? error.message : "任务未能启动，请重试";
    }
  }

  return {
    get(chatId: string, memberId: string) {
      return rounds.get(keyOf(chatId, memberId))?.round ?? null;
    },
    async change(chatId: string, memberId: string, body: ComparisonBody) {
      const key = keyOf(chatId, memberId);
      const [chat, bots, settings] = await Promise.all([
        findChat(db, chatId),
        listWakeBots(db),
        readWakeSettings(db),
      ]);
      if (!chat) throw new AppError("not-found", "没有这个对话");
      const target = (id: string) => {
        const bot = bots.find((b) => b.id === id);
        if (!bot || (!chat.botId && !chatAllowsBot(chat, id)))
          throw new AppError("invalid", "当前对话不能使用这个 Bot");
        return bot;
      };
      function start(bot: WakeBot, question: string) {
        const answer: Answer = {
          botId: bot.id,
          name: bot.name,
          model: bot.model ?? settings.defaultModel ?? "",
          status: "running",
          text: "",
        };
        void launch(answer, bot, question, settings.teamMemory);
        return answer;
      }
      return exclusive(async () => {
        const previous = rounds.get(key);
        const round = previous?.round;
        if (body.action === "start") {
          if (round?.answers.some((a) => a.status === "running"))
            throw new AppError("conflict", "上一轮还在进行中");
          const question = storable(body.question);
          const next: Comparison = {
            id: randomUUID(),
            question,
            answers: body.botIds.map(target).map((bot) => start(bot, question)),
          };
          clearTimeout(previous?.expiry);
          const expiry = setTimeout(() => rounds.delete(key), 3600_000).unref();
          rounds.set(key, { round: next, expiry });
          return next;
        }
        if (!round || round.id !== body.id)
          throw new AppError("conflict", "这轮回答已过期，请重新提问");
        const bot = target(body.botId);
        const index = round.answers.findIndex((a) => a.botId === bot.id);
        const answer = round.answers[index];
        if (!answer || round.chosen) throw new AppError("conflict", "无法更改本轮选用的回答");
        if (body.action === "retry") {
          if (answer.status !== "failed") throw new AppError("conflict", "只能重试失败的回答");
          round.answers[index] = start(bot, round.question);
          return round;
        }
        if (answer.status !== "done") throw new AppError("conflict", "只能选用已完成的回答");
        if ([...live.all()].some((run) => run.chatId === chatId && !run.endedAt))
          throw new AppError("conflict", "请等当前对话的任务结束后再选用");
        const saved = await db.transaction(async (tx) => {
          const question = await insertMessage(tx, {
            channelId: chatId,
            authorKind: "member",
            authorId: memberId,
            parts: [{ kind: "text", text: round.question }],
          });
          const reply = await insertChosenAnswer(tx, chatId, bot.id, answer.text);
          return [presentMessage(question), presentMessage(reply)];
        });
        round.chosen = bot.id;
        for (const message of saved) messages.publish(message);
        return round;
      });
    },
  };
}
