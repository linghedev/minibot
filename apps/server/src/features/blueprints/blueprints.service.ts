/** 模板只拥有可迁移配置。写入事务中分配新身份，提交后才启动定时器、通知网页。 */
import { randomBytes } from "node:crypto";
import {
  blueprintSchema,
  type Blueprint,
  type BlueprintResult,
  type ApiBody,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { type Models, modelProblem } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import {
  findHostMachineId,
  insertBot,
  insertBotChat,
  lockHostBotCreated,
  listBots,
} from "#features/bots/bots.repository.ts";
import type { BotsService } from "#features/bots/bots.service.ts";
import {
  findChat,
  insertGroupChat,
  replaceGroupMembers,
} from "#features/chats/chats.repository.ts";
import {
  insertRoutine,
  listBotRoutines,
  type RoutineRow,
} from "#features/routines/routines.repository.ts";
import { checkCron, cronText } from "#features/routines/schedule.ts";
import type { Scheduler } from "#features/routines/scheduler.service.ts";
import { parseTimezone } from "#features/settings/timezone.ts";
import { checkSkill, parseBundle } from "#features/skills/rules.ts";
import { presentBundle } from "#features/skills/skills.presenter.ts";
import {
  installSkill,
  listBundleFiles,
  listSkillRows,
} from "#features/skills/skills.repository.ts";

type Deps = {
  db: Db;
  bots: BotsService;
  models: Models;
  events: Events;
  scheduler: Scheduler;
  defaultTimezone: () => Promise<string>;
};

function availableName(base: string, used: Set<string>) {
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) {
    const suffix = " " + n;
    name = base.slice(0, 40 - suffix.length).trimEnd() + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}

/** 导出群时固定当下成员；没有限定名单的群包含当前全部 Bot。 */
export function createBlueprintService({
  db,
  bots,
  models,
  events,
  scheduler,
  defaultTimezone,
}: Deps) {
  async function exportTemplate(kind: Blueprint["kind"], id: string) {
    const group = kind === "team" ? await findChat(db, id) : undefined;
    if (kind === "team" && (!group || group.botId)) throw new AppError("not-found", "没有这个群聊");
    const members = (await bots.list()).filter((b) =>
      group ? !group.restrictBots || group.memberBotIds.includes(b.id) : b.id === id,
    );
    if (group?.restrictBots) {
      const order = new Map(group.memberBotIds.map((member, i) => [member, i]));
      members.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    }
    if (!members.length) throw new AppError("invalid", "没有可导出的 Bot");
    const skills = await listSkillRows(db);
    const roles = [];
    for (const { id: botId, name, avatar, prompt, thinking, model, chatId } of members) {
      const own = [];
      for (const skill of skills.filter((s) => s.ownerBotId === botId)) {
        own.push({ name: skill.name, bundle: presentBundle(await listBundleFiles(db, skill.id)) });
      }
      const routines = (await listBotRoutines(db, botId))
        .filter(
          (r) => !r.document && (!group || r.channelId === group.id || r.channelId === chatId),
        )
        .map((r) => ({
          name: r.name,
          instruction: r.instruction,
          enabled: r.enabled,
          cron: r.cron ?? undefined,
          at: r.onceAt?.toISOString(),
          timezone: r.timezone ?? undefined,
          webhook: Boolean(r.webhookToken),
          target: r.channelId === group?.id ? "group" : "bot",
        }));
      roles.push({ name, avatar, prompt, thinking, model, skills: own, routines });
    }
    return blueprintSchema.parse({
      version: 1,
      kind,
      name: group?.name ?? members[0]!.name,
      lead: members.find((b) => b.id === group?.leadBotId)?.name,
      bots: roles,
    });
  }

  async function prepare(blueprint: Blueprint, context?: string) {
    const timezone = await defaultTimezone();
    const warnings: string[] = [];
    const roles = [];
    for (const role of blueprint.bots) {
      const prompt = context ? role.prompt + "\n\n项目背景\n" + context : role.prompt;
      if (prompt.length > 20000)
        throw new AppError("invalid", role.name + " 的职责和项目背景合计不能超过 20000 个字符");
      let model = role.model;
      if (model && (await modelProblem(models, model))) {
        warnings.push(role.name + " 将使用团队默认模型，当前无法使用 " + model);
        model = undefined;
      }
      const skills = role.skills.map(({ name, bundle }) => {
        const upload = parseBundle(bundle);
        const checked = checkSkill(upload);
        if (!checked.ok) throw new AppError("invalid", checked.problems.join("；"));
        if (checked.name !== name) throw new AppError("invalid", "技能名称与 SKILL.md 不一致");
        return {
          name,
          description: checked.description,
          files: upload.files,
          size: upload.files.reduce((n, f) => n + f.content.length, 0),
        };
      });
      if (new Set(skills.map((s) => s.name)).size !== skills.length)
        throw new AppError("invalid", "同一 Bot 的技能不能重名");
      if (new Set(role.routines.map((r) => r.name)).size !== role.routines.length)
        throw new AppError("invalid", "同一 Bot 的例行任务不能重名");
      const routines = role.routines.map((r) => {
        if (r.timezone !== undefined && !parseTimezone(r.timezone))
          throw new AppError("invalid", "例行任务时区无效");
        const cron = r.cron
          ? checkCron(r.cron, r.timezone ?? timezone, scheduler.now())
          : undefined;
        const onceAt = r.at ? new Date(r.at) : undefined;
        const expired = onceAt && onceAt.getTime() <= scheduler.now() && !r.webhook;
        if (expired && r.enabled) warnings.push(r.name + " 已过期，将停用");
        return {
          name: r.name,
          instruction: r.instruction,
          target: r.target,
          timezone: r.timezone,
          cron,
          cronText: cron ? cronText(cron) : undefined,
          onceAt,
          enabled: r.enabled && !expired,
          webhook: r.webhook,
        };
      });
      roles.push({ ...role, prompt, model, skills, routines });
    }
    return { roles, warnings, timezone };
  }

  async function instantiate(
    { blueprint, context }: ApiBody<"POST /api/blueprints/instantiate">,
    memberId: string,
  ): Promise<BlueprintResult> {
    const { roles, timezone } = await prepare(blueprint, context);
    const created = await db.transaction(async (tx) => {
      await lockHostBotCreated(tx);
      const machineId = await findHostMachineId(tx);
      const used = new Set((await listBots(tx)).map(({ bot }) => bot.name.toLowerCase()));
      const members = [];
      for (const role of roles) {
        const botId = await insertBot(tx, {
          name: availableName(role.name, used),
          machineId,
          workspaceAssignment: machineId === undefined ? "default" : "assigned",
          prompt: role.prompt,
          model: role.model,
          thinking: role.thinking,
          avatarShape: role.avatar?.shape,
          avatarColor: role.avatar?.color,
        });
        const chatId = await insertBotChat(tx, botId);
        members.push({ botId, chatId, role });
        for (const skill of role.skills)
          await installSkill(tx, {
            ...skill,
            ownerBotId: botId,
            updatedBy: botId,
            updatedAt: new Date(),
          });
      }
      const result: BlueprintResult = { botIds: members.map((m) => m.botId) };
      if (blueprint.kind === "team") {
        result.groupId = await insertGroupChat(tx, {
          name: blueprint.name,
          createdBy: memberId,
          leadBotId: members.find((m) => m.role.name === blueprint.lead)?.botId ?? null,
        });
        await replaceGroupMembers(tx, result.groupId, result.botIds);
      }
      const scheduled: RoutineRow[] = [];
      for (const { role, botId, chatId } of members) {
        for (const { target, webhook, ...routine } of role.routines) {
          scheduled.push(
            await insertRoutine(tx, {
              ...routine,
              botId,
              channelId: target === "group" ? result.groupId! : chatId,
              webhookToken: webhook ? randomBytes(24).toString("base64url") : null,
            }),
          );
        }
      }
      return { result, scheduled };
    });
    for (const resource of ["bots", "chats", "skills"] as const)
      events.publish({ type: "changed", resource });
    for (const row of created.scheduled) {
      await scheduler.reschedule(row, timezone);
      events.publish({ type: "changed", resource: "routines", botId: row.botId });
    }
    return created.result;
  }
  return {
    exportTemplate,
    instantiate,
    async preview(blueprint: Blueprint) {
      const { warnings, roles } = await prepare(blueprint);
      const schedules = Object.fromEntries(
        roles.flatMap((role) =>
          role.routines.flatMap((r) => (r.cron ? [[r.cron, r.cronText]] : [])),
        ),
      );
      return { blueprint, warnings, schedules };
    },
  };
}
