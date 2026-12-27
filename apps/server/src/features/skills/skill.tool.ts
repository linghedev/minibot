/**
 * `skill` 工具在 server 这边的处理函数（D4）：`install`、`list`、`remove`、`move` 交给 `skills.service.ts`，结果写成给模型看的文字。
 * 改动了技能（装上、覆盖、改归属、删除）时结果里带上 `skill`，hub 把它填进那次工具调用的 `skill` 字段。取用（`use`）不走这里。
 */
import type { SkillArgs } from "@minibot/protocol";
import type { CallReply, CallSource } from "#core/hub/hub.ts";
import { kb, ownerText } from "./rules.ts";
import type { InstalledSkill, SkillsService, UsableSkill } from "./skills.service.ts";

// 装好之后给模型的内容和这次的改动。
function installedReply(source: CallSource, skill: InstalledSkill): CallReply {
  const { name, owner } = skill;
  const lines = [
    `${skill.replaced ? "已覆盖" : "已安装"}技能 ${name}（${ownerText(owner)}），${skill.files} 个文件，共 ${kb(skill.size)}。`,
  ];
  if (skill.sameName && owner === "team")
    lines.push(
      `注意：你自己也有一条叫 ${name} 的技能，对你来说它优先，你用不到刚装的这条团队共享的；别的 Bot 用的是团队共享的这条。`,
    );
  if (skill.sameName && owner === "bot")
    lines.push(
      `团队里也有一条叫 ${name} 的共享技能；对你来说你自己的这条优先，别的 Bot 仍然用团队共享的那条。`,
    );
  if (skill.warnings.length > 0)
    lines.push(`提醒（不影响使用）：\n${skill.warnings.map((w) => `- ${w}`).join("\n")}`);
  lines.push(`要用它时调用 skill 的 use。`);
  return {
    content: lines.join("\n"),
    skill: {
      action: skill.replaced ? "update" : "install",
      name,
      owner: owner === "team" ? { kind: "team" } : { kind: "bot", botId: source.botId },
    },
  };
}

// `list` 给模型的内容：每条一行，被它自己的同名技能盖住的团队共享的另外说明。
function listText({ usable, shadowed }: { usable: UsableSkill[]; shadowed: string[] }): string {
  if (usable.length === 0) return "还没有你能用的技能。";
  const lines = usable.map(
    (skill) =>
      `- ${skill.name}（${ownerText(skill.owner)}，${kb(skill.size)}）：${skill.description}`,
  );
  if (shadowed.length > 0)
    lines.push(
      `\n团队共享的 ${shadowed.join("、")} 和你自己的同名，对你来说你自己的优先；要操作团队的那条时写 owner: team。`,
    );
  return `你能用的技能（${usable.length} 条）：\n${lines.join("\n")}`;
}

/**
 * 建 `skill` 的处理函数，在 `tools.ts` 里登记。只能操作团队共享的和发起调用的 Bot 自己的技能。
 * @returns 处理函数：返回给模型看的内容，改动了技能时带上 `skill`；不合规、找不到、上传已过期、新归属下已经有同名的时
 *   抛 `AppError`，原因交给模型
 */
export function skillTool(skills: SkillsService) {
  return async (source: CallSource, args: SkillArgs): Promise<string | CallReply> => {
    if (args.action === "draft") {
      const draft = await skills.drafts.propose(source, args);
      return {
        content: `已生成技能草案 ${draft.name}，请发起成员在对话里核对并选择保存范围。尚未安装。`,
        draft,
      };
    }
    if (args.action === "install")
      return installedReply(
        source,
        await skills.install(source, args.uploadId, args.owner ?? "bot"),
      );
    if (args.action === "list") return listText(await skills.usable(source.botId));
    const name = args.name.trim();
    if (args.action === "remove") {
      const removed = await skills.remove(source, name, args.owner);
      return {
        content: `已删除技能 ${name}（${ownerText(removed.was)}）。`,
        skill: { action: "remove", name, owner: removed.owner },
      };
    }
    const moved = await skills.move(source, name, args.owner, args.to);
    return {
      content: `已把技能 ${name} 从${ownerText(moved.from)}改成${ownerText(args.to)}。${args.to === "team" ? "现在所有 Bot 都能用它。" : "现在只有你能用它。"}`,
      skill: { action: "move", name, owner: moved.owner },
    };
  };
}
