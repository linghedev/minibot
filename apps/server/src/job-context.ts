/**
 * 下发任务时 `job` 里由各条功能提供的字段：Bot 记忆（D1）、技能清单（D4）、连接工具（D5）、附件清单（D7）。相关术语随本次任务的提示词发出。
 * 每个字段由所属功能的 service 给出，这里只把它们拼起来。`app.ts` 把它交给 `runs`（`createRunsService` 的 `jobContext`），
 * 开始任务时调用一次；功能的模块不 import 这个文件。
 * 加一个字段：在 `@minibot/protocol` 的 `Job` 里加上，在所属功能的 service 里写取值函数，在这里加一行。
 */
import type { KnowledgeService } from "#features/knowledge/knowledge.service.ts";
import type { DecisionsService } from "#features/decisions/decisions.service.ts";
import type { Job } from "@minibot/protocol";
import type { ConnectionsService } from "#features/connections/connections.service.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import type { GlossaryService } from "#features/glossary/glossary.service.ts";
import type { SkillsService } from "#features/skills/skills.service.ts";

/** `jobContext` 给出的字段。 */
export type JobContext = Pick<
  Job,
  "decisions" | "botMemory" | "skills" | "mcpTools" | "attachments"
> & {
  sources: Awaited<ReturnType<KnowledgeService["retrieve"]>>;
  terms: string;
  background: string;
};

/** 提供这些字段的功能的 service。 */
export type JobContextSources = {
  knowledge: Pick<KnowledgeService, "retrieve">;
  glossary: Pick<GlossaryService, "context">;
  decisions: Pick<DecisionsService, "context">;
  projects: { background: (chatId: string) => Promise<string> };
  skills: Pick<SkillsService, "jobSkills">;
  connections: Pick<ConnectionsService, "jobTools">;
  attachments: Pick<AttachmentsService, "forJob">;
};

/**
 * 取一次任务里由各条功能提供的字段。几个查询并行执行。
 * @param input `bot` 是被唤醒的 Bot（`memory` 是 server 上存的 Bot 记忆全文）；`triggerId` 是触发这次任务的那条消息
 * @throws 数据库出错时抛出，调用方按「server 出错了，未执行」处理
 */
export async function jobContext(
  sources: JobContextSources,
  input: {
    bot: { id: string; memory: string };
    query: string;
    chatId: string;
    text: string;
    triggerId: string;
  },
): Promise<JobContext> {
  const [skills, mcpTools, attachments, hits, terms, decisions, background] = await Promise.all([
    sources.skills.jobSkills(input.bot.id),
    sources.connections.jobTools(input.bot.id),
    sources.attachments.forJob(input.triggerId),
    sources.knowledge.retrieve(input.bot.id, input.query),
    sources.glossary.context(input.text),
    sources.decisions.context(input.query),
    sources.projects.background(input.chatId),
  ]);
  return {
    botMemory: input.bot.memory,
    skills,
    mcpTools,
    attachments,
    sources: hits,
    terms,
    background,
    ...(decisions && { decisions }),
  };
}
