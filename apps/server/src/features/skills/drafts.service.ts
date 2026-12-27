/**
 * 固定结构的技能草案只生成一份 SKILL.md，走已有技能校验。确认接口使用登录成员身份，
 * 工具只能提出草案，不能代替成员确定归属或撤销。
 */
import type { SkillDraftArgs } from "@minibot/protocol";
import type { DraftDecision, SkillDraft } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";
import { checkSkill } from "./rules.ts";
import { findUsableSkills, versionKey } from "./skills.repository.ts";
import { addDraft, findDraft, decideDraft } from "./drafts.repository.ts";

/** 草案使用相同的版本标识写入和撤销。提交后重新读一遍，同时更新各客户端的技能清单。 */
export function createDrafts(db: Db, changed: () => void) {
  async function detail(id: string, memberId: string): Promise<SkillDraft> {
    const row = await findDraft(db, id, memberId);
    const available = await findUsableSkills(db, row.botId, row.name);
    const bot = available.find((s) => s.ownerBotId === row.botId);
    const team = available.find((s) => s.ownerBotId === null);
    return {
      id,
      name: row.name,
      botId: row.botId,
      content: row.content,
      state: row.state,
      owner: row.owner,
      version: row.revision,
      current: { bot: bot ? versionKey(bot) : null, team: team ? versionKey(team) : null },
      replaced: !!row.previous,
      canUndo: row.state === "saved" && (row.owner === "bot" ? bot : team)?.version === id,
    };
  }
  return {
    async propose(source: CallSource, args: SkillDraftArgs) {
      const content = `---\nname: ${args.name}\ndescription: ${JSON.stringify(args.description)}\n---\n\n## 输入\n\n${args.inputs}\n\n## 步骤\n\n${args.steps}\n\n## 例外\n\n${args.exceptions}\n\n## 验证样例\n\n${args.example}\n`;
      const checked = checkSkill({
        folder: args.name,
        files: [{ path: "SKILL.md", content: Buffer.from(content), executable: false }],
      });
      if (!checked.ok) throw new AppError("invalid", checked.problems.join("\n"));
      const row = await addDraft(db, source, {
        callId: args.toolCallId,
        name: checked.name,
        description: checked.description,
        content,
      });
      return { id: row.id, memberId: row.memberId, name: row.name };
    },
    detail,
    async decide(id: string, memberId: string, decision: DraftDecision) {
      await decideDraft(db, id, memberId, decision);
      changed();
      return detail(id, memberId);
    },
  };
}
