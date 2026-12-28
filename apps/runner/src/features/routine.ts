/**
 * Bot 的 `routine` 工具（PRD 4.6 节）：创建、查看、修改、删除自己名下的例行任务。例行任务存在 server 上，
 * 这里只定义给模型的参数，把模型填的参数整理成协议里的 `RoutineArgs`，再交给传进来的 `call` 去请 server 执行。
 *
 * 给模型的参数是平铺的（`cron`、`at`、`timezone` 并列），比协议里的嵌套结构容易填对；能在本地判断的错误
 * （缺必填的字段、`cron` 和 `at` 同时写）直接抛给模型，不发给 server。cron 是否合法、id 是否存在由 server 判断。
 * 参数里没有「发到哪个对话」：server 按这次任务所在的对话决定（PRD R-2）。
 */
import {
  businessSourceParameter,
  type RoutineArgs,
  type RoutineSchedule,
  watchRuleSchema,
} from "@minibot/protocol";
import type { Feature } from "./features.ts";
import type { ToolDef } from "#tools/shared.ts";

const parameters = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["create", "list", "update", "delete"],
      description:
        "create 创建；list 列出你名下的全部例行任务；update 修改一条，只写要改的字段，没写的保持不变；delete 删除一条",
    },
    id: {
      type: "string",
      description: "update、delete 必填：例行任务的 id，从 create 或 list 的结果里取",
    },
    name: { type: "string", description: "create 必填：名称，成员在页面上靠它认出这条例行任务" },
    instruction: {
      type: "string",
      description:
        "create 必填：触发时交给你执行的指令。每次触发都是全新的会话，看不到现在这段对话，所以要写完整：做什么、查哪些东西、结果怎么汇报。在群聊里需要其他 Bot 一起做时，在指令里 @ 它们",
    },
    cron: {
      type: "string",
      description:
        "定时触发：5 段的 cron 表达式，依次是分、时、日、月、周。例如每个工作日 9 点是 `0 9 * * 1-5`，每 30 分钟是 `*/30 * * * *`",
    },
    at: {
      type: "string",
      description:
        "一次性触发的时间，例如 `2027-01-05T09:00:00`（按 timezone 或团队默认时区算），也可以带偏移如 `2027-01-05T09:00:00+08:00`。触发一次后这条例行任务自动删除。和 cron 只能写一个。不确定现在的日期和时间时，先用 bash 执行 date",
    },
    timezone: {
      type: "string",
      description:
        "cron 和 at 按哪个时区算，写 IANA 时区名，例如 `Asia/Shanghai`。不写就用团队默认时区，成员没有特别说明时不要写。要和 cron 或 at 一起写",
    },
    webhook: {
      type: "boolean",
      description:
        "是否可以用 webhook 触发。true 时 server 生成一个链接，任何系统用 GET 或 POST 请求它就触发一次，请求带的正文和查询参数会附在消息里交给你。update 时不想改 webhook 就不要写这个字段：写 false 会关掉它，原来的链接随即失效",
    },
    removeSchedule: {
      type: "boolean",
      description: "只在 update 时用：写 true 表示去掉定时触发，只保留 webhook",
    },
    watch: {
      type: ["object", "null"],
      additionalProperties: false,
      required: ["source", "condition"],
      properties: {
        source: businessSourceParameter,
        condition: {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: {
            kind: {
              type: "string",
              enum: watchRuleSchema.shape.condition.options.map((s) => s.shape.kind.value),
            },
            field: { type: "string" },
            text: { type: "string" },
            value: { type: ["string", "number"] },
            percent: { type: "number" },
          },
        },
      },
      description:
        "周期监控，只配合 cron。先用 source_read 核对 source 和字段。首次成功只建基准，之后有变化或条件从不满足变成满足才提醒。changed 监控内容或字段，added 监控新条目，contains 查文字，equals 匹配字段，gte、lte 比较数字，drop 按初始正数比较降幅（percent 为 10 即降一成）。表格满 30 条用 gte、field 为 count、value 为 30。github_checks 失败用 equals、field 为 conclusion、value 为 failure。update 写 null 取消监控。",
    },
  },
  required: ["action"],
};

// 模型有时把不用的字段填成空字符串，一律当作没写。
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function schedule(p: Record<string, unknown>): RoutineSchedule | undefined {
  const cron = text(p.cron);
  const at = text(p.at);
  const timezone = text(p.timezone);
  if (cron && at) throw new Error("cron 和 at 只能写一个");
  if (!cron && !at) {
    if (timezone) throw new Error("timezone 要和 cron 或 at 一起写");
    return undefined;
  }
  return { ...(cron ? { cron } : { at: at! }), ...(timezone ? { timezone } : {}) };
}

function toArgs(p: Record<string, unknown>): RoutineArgs {
  if (p.action === "list") return { action: "list" };
  const id = text(p.id);
  if (p.action === "delete" || p.action === "update") {
    if (!id) throw new Error(`${p.action} 需要 id，先用 list 查到它`);
    if (p.action === "delete") return { action: "delete", id };
    const when = schedule(p);
    const watch = parseWatch(p.watch);
    if (watch && (when?.at || p.removeSchedule === true || p.webhook === true))
      throw new Error("监控只能配合周期 cron，不能去掉定时或使用 at、webhook");
    if (when && p.removeSchedule === true)
      throw new Error("removeSchedule 不能和 cron、at 一起写：要换时间直接写新的 cron 或 at");
    const name = text(p.name);
    const instruction = text(p.instruction);
    const changes = {
      ...(name ? { name } : {}),
      ...(instruction ? { instruction } : {}),
      ...(when ? { schedule: when } : p.removeSchedule === true ? { schedule: null } : {}),
      ...(typeof p.webhook === "boolean" ? { webhook: p.webhook } : {}),
      ...(watch !== undefined ? { watch } : {}),
    };
    if (Object.keys(changes).length === 0) throw new Error("update 至少要写一个要改的字段");
    return { action: "update", id, ...changes };
  }
  if (p.action === "create") {
    const name = text(p.name);
    const instruction = text(p.instruction);
    if (!name || !instruction) throw new Error("create 需要 name 和 instruction");
    const when = schedule(p);
    const webhook = p.webhook === true;
    const watch = parseWatch(p.watch);
    if (watch === null) throw new Error("只有 update 可以用 watch: null 取消监控");
    if (watch && (!when?.cron || webhook))
      throw new Error("监控需要周期 cron，不能使用 at 或 webhook");
    if (!when && !webhook)
      throw new Error("至少要有一种触发方式：写 cron 或 at，或者把 webhook 设为 true");
    return {
      action: "create",
      name,
      instruction,
      ...(when ? { schedule: when } : {}),
      webhook,
      ...(watch ? { watch } : {}),
    };
  }
  throw new Error("action 只能是 create、list、update、delete");
}

function parseWatch(value: unknown) {
  if (value === undefined || value === null) return value;
  const parsed = watchRuleSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("请用 source_read 核对监控来源和字段，检查条件参数，去掉链接和凭证。");
  return parsed.data;
}

/**
 * 生成一个任务用的 `routine` 工具。和 `tools.ts` 里的四个不同，它绑定在一个任务上，所以每个任务各生成一个。
 * @param call 请 server 执行并返回给模型看的内容；失败时抛错，错误信息同样是给模型看的。`signal` 在任务被停止时触发
 */
export function routineTool(
  call: (args: RoutineArgs, signal?: AbortSignal) => Promise<string>,
): ToolDef {
  return {
    name: "routine",
    description:
      "管理你名下的例行任务。一条例行任务是一段指令加上触发方式：定时（cron 或 at）、webhook，可以都有，至少要有一种。触发时系统在创建它的那个对话里发一条消息唤醒你，你照指令去做，回复也发在那里。例行任务存在 server 上，这个工具由 server 执行；失败并提示不确定有没有生效时，先用 list 查看，再决定要不要重试。",
    parameters,
    execute: async (params, signal) => call(toArgs(params), signal),
  };
}

/** `routine` 这条功能：每个任务一个 `routine` 工具，经 `call` 请 server 执行。 */
export const routineFeature: Feature = {
  tools: (ctx) =>
    ctx.job.independent
      ? []
      : [
          routineTool((args, signal) =>
            ctx.call("routine", args, signal).then((outcome) => outcome.content),
          ),
        ],
};
