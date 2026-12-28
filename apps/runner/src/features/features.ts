/**
 * 每次任务给 Bot 的工具和准备工作，按功能登记在一处（`FEATURES`）。`jobs/jobs.ts` 收到 `job` 后调用这里的函数：
 * `prepare` 做任务开始前的准备（如下载附件），`jobTools` 拼出这次任务的全部工具。
 *
 * 加一条功能：写一个文件导出一个 `Feature`，在 `FEATURES` 里加一行。`bash`、`read`、`write`、`edit` 四个基本工具不属于哪条功能，
 * 在隔离可用时排在最前面（`tools.ts`）。功能之间不互相引用。
 */
import type { CallArgs, CallTool, Job, JobEvent } from "@minibot/protocol";
import type { Session } from "#jobs/sessions.ts";
import { historyFeature } from "./history.ts";
import { resultsFeature } from "./results.ts";
import type { JobCapabilities } from "#capabilities/index.ts";
import type { CallOutcome } from "#connection/calls.ts";
import type { ToolDef } from "#tools/shared.ts";
import { workspaceTools } from "#tools/tools.ts";
import { attachmentsFeature } from "./attachments.ts";
import { briefingFeature } from "./briefing.ts";
import { browserFeature } from "./browser.ts";
import { computerFeature } from "./computer.ts";
import { delegateFeature } from "./delegate.ts";
import { deliverFeature } from "./deliver.ts";
import { deviceFeature } from "./device.ts";
import { docFeature } from "./doc.ts";
import { mcpFeature } from "./mcp.ts";
import { officeFeature } from "./office.ts";
import { routineFeature } from "./routine.ts";
import { sourceReadFeature } from "./source-read.ts";
import { skillFeature } from "./skill.ts";
import { imFeature } from "./im.ts";
import { teamMemoryFeature } from "./team-memory.ts";

/** 一次任务里各功能能用到的东西。 */
export type FeatureContext = {
  job: Job;
  session?: Session;
  priorEvents?: readonly JobEvent[] | undefined;
  /** 本次任务持有的能力实例。工具清单刷新时继续使用这份实例。 */
  capabilities?: JobCapabilities | undefined;
  /** server 的地址，不带结尾的 `/`；任务令牌的 HTTP 接口拼在它后面，令牌是 `job.token`。 */
  serverUrl: string;
  /** 请 server 执行一次工具调用（`call` / `result`），失败时抛错，错误信息是给模型看的。 */
  call<T extends CallTool>(tool: T, args: CallArgs[T], signal?: AbortSignal): Promise<CallOutcome>;
};

/** `prepare` 的结果：追加在这次的用户消息后面的文字，和一起交给模型的图片。 */
export type Prepared = { text?: string; images?: { mime: string; data: string }[] };

/** 一条功能在 runner 这边的部分。三个函数都可以没有。 */
export type Feature = {
  /** 这次任务里它提供的工具。 */
  tools?(ctx: FeatureContext): ToolDef[];
  /** 任务开始前的准备，在读会话之后、调用模型之前；抛错时任务失败，错误信息写进回复。 */
  prepare?(ctx: FeatureContext): Promise<Prepared | void>;
  /** 任务执行中它提供的工具变了没有（D5：新加了连接）；问过一次之后算作已知道，下次再变才再返回 `true`。 */
  toolsChanged?(ctx: FeatureContext): boolean;
};

const FEATURES: Feature[] = [
  delegateFeature,
  deviceFeature,
  computerFeature,
  officeFeature,
  browserFeature,
  routineFeature,
  sourceReadFeature,
  deliverFeature,
  docFeature,
  skillFeature,
  mcpFeature,
  resultsFeature,
  historyFeature,
  briefingFeature,
  teamMemoryFeature,
  imFeature,
  attachmentsFeature,
];

/** 这次任务的全部工具：已启用的基本工具在前，之后按 `FEATURES` 的顺序。 */
export function jobTools(ctx: FeatureContext): ToolDef[] {
  return [
    ...workspaceTools(ctx.job.bot.id, ctx.job.sessionId),
    ...FEATURES.flatMap((feature) => feature.tools?.(ctx) ?? []),
  ];
}

/**
 * 任务执行中工具清单变了时，返回新的全部工具（`pi.ts` 在下一轮请求模型之前换上）；没变时返回 `undefined`。
 * 每个功能都问一遍，不在第一个变了的功能那里停下，免得别的功能的变化被留到下一轮。
 */
export function changedTools(ctx: FeatureContext): ToolDef[] | undefined {
  const changed = FEATURES.map((feature) => feature.toolsChanged?.(ctx) ?? false);
  return changed.includes(true) ? jobTools(ctx) : undefined;
}

/**
 * 按顺序执行各功能的准备，把结果合在一起：文字按顺序用空行隔开，图片按顺序排。
 * @throws 某个功能的准备抛错时原样抛出，后面的不再执行
 */
export async function prepare(ctx: FeatureContext): Promise<Required<Prepared>> {
  const texts: string[] = [];
  const images: Required<Prepared>["images"] = [];
  for (const feature of FEATURES) {
    const result = await feature.prepare?.(ctx);
    if (result?.text) texts.push(result.text);
    if (result?.images) images.push(...result.images);
  }
  return { text: texts.join("\n\n"), images };
}
