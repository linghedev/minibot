/** 技能按当前版本展开为成员请求，每次使用独立会话，避免向其他任务插话。 */
import { randomUUID } from "node:crypto";
import {
  teamSkillExamples,
  sendMessageBodySchema,
  type TeamSkillBody,
  type RunTeamSkillBody,
  type Member,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import type { ReadsService } from "#features/chats/reads.service.ts";
import { groupHistory } from "./team-skills.presenter.ts";
import { listSkills, history, saveSkill, target, record } from "./team-skills.repository.ts";

/** 成员共享定义和记录，默认 Bot 可以在当次执行时更换。 */
export function createTeamSkillsService(db: Db, runs: RunsService, reads: ReadsService) {
  return {
    async list() {
      const skills = await listSkills(
        db,
        teamSkillExamples.map(({ id, name, description, fields, steps, output, botId }) => ({
          id,
          body: { name, description, fields, steps, output, botId },
        })),
      );
      const groups = groupHistory(await history(db));
      return skills.map(({ id, body }) => ({ ...body, id, history: groups.get(id) ?? [] }));
    },
    async save(body: TeamSkillBody, id?: string) {
      const saved = await saveSkill(db, body, id);
      if (!saved) throw new AppError("not-found", "没有这项团队技能");
      return saved;
    },
    async run(id: string, { botId, fields }: RunTeamSkillBody, member: Member) {
      const selected = await target(db, id, botId);
      if (!selected) throw new AppError("not-found", "找不到技能或执行 Bot，请刷新后重试");
      const { body, chatId } = selected;
      if (
        fields.length !== body.fields.length ||
        fields.some((f, i) => f.label !== body.fields[i]?.label)
      )
        throw new AppError("conflict", "参数已变更，请重新打开技能");
      const text = [
        "团队技能 · " + body.name,
        body.description,
        "执行步骤\n" + body.steps,
        "期望产出\n" + body.output,
        ...fields.map((f) => f.label + "：" + f.value),
      ]
        .filter(Boolean)
        .join("\n\n");
      const parsed = sendMessageBodySchema.safeParse({ text });
      if (!parsed.success) throw new AppError("invalid", parsed.error.issues[0]!.message);
      const sent = await runs.dispatch({
        chatId,
        author: { kind: "member", id: member.id },
        text: parsed.data.text,
        steer: false,
        sessionId: randomUUID(),
        stored: (tx, messageId) =>
          record(tx, {
            id: messageId,
            skillId: id,
            memberId: member.id,
            member: member.name,
            botId,
            fields,
          }),
      });
      if (!sent) throw new AppError("not-found", "没有这个对话");
      await reads.markSent(member.id, sent.message);
      return { messageId: sent.message.id };
    },
  };
}
