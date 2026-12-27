/**
 * D5 连接（MCP）：`mcp` 工具（`add`、`list`、`update`、`remove`、`enable`、`disable`、`reconnect`、`request_secret`，都经 `call` 请 server 执行），
 * 和 `job.mcpTools` 里的每个连接工具（调用时发 `mcp_tool` 的 `call`，结果可能带图片）。
 *
 * 连接由 server 去连、去调，机器上没有凭证：这里只把模型填的参数整理成协议里的 `McpArgs`，把连接工具的调用转给 server。
 * `mcp` 改动了连接时 server 随结果带回这个 Bot 现在能用的全部连接工具（`mcpTools`），记在 `current` 里；
 * `toolsChanged` 告诉 `features.ts` 工具清单变了，`pi.ts` 在下一轮请求模型之前换上，这样同一次任务里加上的连接马上就能用。
 */
import {
  connectionQueue,
  type Job,
  type JobMcpTool,
  type McpArgs,
  type McpTransportArgs,
  ownerArgSchema,
} from "@minibot/protocol";
import type { Feature, FeatureContext } from "./features.ts";
import type { ToolDef } from "#tools/shared.ts";

// 同一个任务的动态清单和调度队列在多轮模型请求间保留。
type Catalog = {
  tools: JobMcpTool[];
  changed: boolean;
  active: Set<string>;
  schedule: ReturnType<typeof connectionQueue>;
};
const current = new WeakMap<Job, Catalog>();

function catalog(ctx: FeatureContext): Catalog {
  const saved = current.get(ctx.job);
  if (saved) return saved;
  let active = new Set(
    ctx.job.initialMcpTools?.filter((name) => ctx.job.mcpTools.some((tool) => tool.name === name)),
  );
  const searches = new Set<string>();
  for (const event of ctx.priorEvents ?? []) {
    if (event.kind === "tool_start" && event.name === "tool_search") searches.add(event.id);
    if (event.kind !== "tool_end" || !searches.delete(event.id) || !event.ok) continue;
    try {
      const data: unknown = JSON.parse(event.output);
      if (data && typeof data === "object" && "matches" in data && Array.isArray(data.matches)) {
        const names = data.matches.flatMap((item: unknown) =>
          item && typeof item === "object" && "name" in item && typeof item.name === "string"
            ? [item.name]
            : [],
        );
        active = new Set([...names, ...active]);
      }
    } catch {
      // 旧版或不完整的工作记录没有可恢复的选择，按当前授权重新搜索。
    }
  }
  const state = { tools: ctx.job.mcpTools, changed: false, active, schedule: connectionQueue() };
  current.set(ctx.job, state);
  return state;
}

// 用定义实际大小判断是否延迟加载。小清单只占一轮请求，搜索反而会增加开销。
function cost(tool: JobMcpTool) {
  return Math.ceil(Buffer.byteLength(JSON.stringify(tool)) / 4) + 24;
}

const budgetOf = (job: Job) =>
  Math.min(12000, Math.max(1536, Math.floor(job.model.contextWindow * 0.1)));

function searchTerms(query: string) {
  const words = query.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // 多关键词里孤立的单字容易把无关的连接一起带入，只有全是单字时才使用。
  const phrases = words.filter((word) => word.length > 1);
  const parts = new Set(phrases.length ? phrases : words);
  for (const word of words)
    if (/^\p{Script=Han}{3,}$/u.test(word))
      for (let i = 0; i < word.length - 1; i++) parts.add(word.slice(i, i + 2));
  return parts;
}

function rank(tool: JobMcpTool, query: string, parts: Set<string>) {
  const name = tool.name.toLowerCase();
  if (name === query || tool.tool.toLowerCase() === query) return 10000;
  const description = tool.description.toLowerCase();
  let score = name.includes(query) ? 100 : 0;
  for (const part of parts) score += name.includes(part) ? 10 : description.includes(part) ? 3 : 0;
  return score;
}

function searchTool(ctx: FeatureContext, state: Catalog): ToolDef {
  const connections = [...new Set(state.tools.map((t) => t.connection))].join("、");
  return {
    name: "tool_search",
    description: `按连接、工具名或用途关键词搜索 MCP 工具，命中的工具下一轮可直接调用。可用连接有 ${connections.slice(0, 360)}。`,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 200 },
        connection: { type: "string", maxLength: 32 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    policy: { execution: "sequential", replay: "safe", visibility: "public" },
    async execute(params, signal) {
      const query = text(params.query)?.toLowerCase();
      if (!query || query.length > 200) throw new Error("请提供 1 到 200 个字符的工具名或关键词。");
      const { mcpTools } = await ctx.call("mcp_discover", {}, signal);
      if (!mcpTools) throw new Error("没有取得当前任务的连接工具清单。");
      state.tools = mcpTools;
      state.changed = true;
      const terms = searchTerms(query);
      const ranked = mcpTools
        .filter((t) => !params.connection || t.connection === params.connection)
        .map((t) => ({ tool: t, score: rank(t, query, terms) }))
        .filter((r) => r.score > 0)
        .toSorted((a, b) => b.score - a.score);
      const matches = [];
      let left = budgetOf(ctx.job);
      for (const { tool } of ranked) {
        if (cost(tool) > left && matches.length) continue;
        if (cost(tool) > ctx.job.model.contextWindow * 0.4) continue;
        left -= cost(tool);
        matches.push({ name: tool.name, description: tool.description.slice(0, 160) });
        if (matches.length === 3) break;
      }
      state.active = new Set([...matches.map((t) => t.name), ...state.active]);
      return JSON.stringify({
        matches,
        ...(!matches.length && {
          hint: ranked.length
            ? "匹配的工具定义超出当前模型窗口。"
            : "没有符合的工具，请换关键词或连接名。",
        }),
      });
    },
  };
}

function toolsFor(ctx: FeatureContext) {
  const state = catalog(ctx);
  const budget = budgetOf(ctx.job);
  if (state.tools.reduce((sum, t) => sum + cost(t), 0) <= budget)
    return [mcpTool(ctx), ...state.tools.map((t) => connectionTool(ctx, t))];
  const active: ToolDef[] = [];
  let left = budget;
  for (const name of state.active) {
    const tool = state.tools.find((t) => t.name === name);
    if (
      !tool ||
      (active.length && cost(tool) > left) ||
      cost(tool) > ctx.job.model.contextWindow * 0.4
    )
      continue;
    left -= cost(tool);
    active.push(connectionTool(ctx, tool));
  }
  return [mcpTool(ctx), searchTool(ctx, state), ...active];
}

const strings = { type: "object", additionalProperties: { type: "string" } };

const parameters = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["add", "list", "update", "remove", "enable", "disable", "reconnect", "request_secret"],
      description:
        "add 添加一条连接并立即去连；list 列出你能用的全部连接和状态；update 修改（改名或整个换掉设置）；remove 删除；enable、disable 启用、停用；reconnect 断开重连并重新取工具列表；request_secret 为一条凭证再要一张卡片（成员要换凭证时用）",
    },
    name: {
      type: "string",
      description: "除 list 外必填：连接的名称，小写字母、数字和连字符，最多 32 个字符，如 github",
    },
    owner: {
      type: "string",
      enum: ["bot", "team"],
      description:
        "add 时是归属：bot 是你自己的（默认），team 是团队共享的、所有 Bot 都能用（成员说要大家都能用时才选）。其他动作里用来指定操作哪一条，不写时先找你自己的",
    },
    url: {
      type: "string",
      description: "add 必填，update 换设置时必填：服务的地址，如 https://api.example.com/mcp",
    },
    headers: {
      ...strings,
      description:
        '请求头，update 时和 url 一起整个替换。令牌、密码一律写成 ${secret:NAME}，如 {"Authorization": "Bearer ${secret:GITHUB_TOKEN}"}',
    },
    rename: { type: "string", description: "update 时用：新的名称" },
    secretHints: {
      ...strings,
      description:
        "add、update 时可写：给新引用的每条凭证写一句去哪里拿、要哪些权限，键是凭证的名称，显示在凭证卡片上",
    },
    secret: { type: "string", description: "request_secret 必填：凭证的名称，如 GITHUB_TOKEN" },
    hint: { type: "string", description: "request_secret 时可写：一句去哪里拿、要哪些权限" },
  },
  required: ["action"],
};

// 模型有时把不用的字段填成空字符串或空对象，一律当作没写。
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function record(v: unknown, field: string): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error(`${field} 要是一个对象`);
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.some(([, value]) => typeof value !== "string"))
    throw new Error(`${field} 里的值都要是字符串`);
  return entries.length ? Object.fromEntries(entries as [string, string][]) : undefined;
}

function transport(p: Record<string, unknown>): McpTransportArgs | undefined {
  const url = text(p.url);
  const headers = record(p.headers, "headers");
  if (url) return { url, ...(headers && { headers }) };
  if (headers) throw new Error("写了 headers 就要写 url，设置是整个替换的");
  return undefined;
}

/**
 * 把模型填的平铺参数整理成协议里的 `McpArgs`。
 * @throws 缺必填的字段、写法不对时抛错，给模型看
 */
export function toMcpArgs(p: Record<string, unknown>): McpArgs {
  const action = p.action;
  if (action === "list") return { action: "list" };
  const name = text(p.name);
  if (!name) throw new Error(`${String(action)} 需要 name`);
  // 归属按协议里的 `ownerArgSchema` 认，不是 `team`、`bot` 的当作没写。
  const owner = ownerArgSchema.safeParse(p.owner).data;
  const ownerPart = owner ? { owner } : {};
  const secretHints = record(p.secretHints, "secretHints");
  if (action === "add") {
    const t = transport(p);
    if (!t) throw new Error("add 需要 url");
    return { action, name, transport: t, ...ownerPart, ...(secretHints && { secretHints }) };
  }
  if (action === "update") {
    const t = transport(p);
    const rename = text(p.rename);
    if (!t && !rename) throw new Error("update 至少要改设置（url 加完整的 headers）或 rename");
    return {
      action,
      name,
      ...ownerPart,
      ...(t && { transport: t }),
      ...(rename && { rename }),
      ...(secretHints && { secretHints }),
    };
  }
  if (action === "request_secret") {
    const secret = text(p.secret);
    if (!secret) throw new Error("request_secret 需要 secret（凭证的名称）");
    const hint = text(p.hint);
    return { action, name, secret, ...ownerPart, ...(hint && { hint }) };
  }
  if (action === "remove" || action === "enable" || action === "disable" || action === "reconnect")
    return { action, name, ...ownerPart };
  throw new Error(
    "action 只能是 add、list、update、remove、enable、disable、reconnect、request_secret",
  );
}

function mcpTool(ctx: FeatureContext): ToolDef {
  return {
    name: "mcp",
    description:
      "管理连接（MCP）：外部服务（如 日历、文档、GitHub）以 MCP 工具的形式接进来，由 server 去连、去调用，凭证只存在 server 上。add、update、enable、reconnect 之后 server 立即去连，结果写在工具结果里；连上了的话，它的工具在这次任务里就可以直接调用。",
    parameters,
    async execute(params, signal) {
      const outcome = await ctx.call("mcp", toMcpArgs(params), signal);
      if (outcome.mcpTools) Object.assign(catalog(ctx), { tools: outcome.mcpTools, changed: true });
      return outcome.content;
    },
  };
}

function connectionTool(ctx: FeatureContext, tool: JobMcpTool): ToolDef {
  const seesImages = ctx.job.model.input?.includes("image") ?? false;
  const about = `（连接 ${tool.connection} 提供的工具 ${tool.tool}，由 server 去调用。）`;
  return {
    name: tool.name,
    description: tool.description ? `${tool.description}\n\n${about}` : about,
    parameters: tool.parameters,
    async execute(params, signal, toolCallId) {
      const outcome = await catalog(ctx).schedule(tool.connectionId, tool.readOnly === true, () => {
        signal?.throwIfAborted();
        return ctx.call(
          "mcp_tool",
          { name: tool.name, arguments: params, ...(toolCallId && { toolCallId }) },
          signal,
        );
      });
      const images = outcome.images ?? [];
      if (images.length === 0) return outcome.content;
      if (seesImages) return { text: outcome.content, images };
      return `${outcome.content}\n（结果里还有 ${images.length} 张图片，所选的模型不能看图片，没有带上）`;
    },
  };
}

/** 连接这条功能。 */
export const mcpFeature: Feature = {
  tools: toolsFor,
  toolsChanged(ctx) {
    const state = current.get(ctx.job);
    if (!state?.changed) return false;
    state.changed = false;
    return true;
  },
};
