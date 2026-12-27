/**
 * 只在指定「工具发现」场景时安装。评测用的 Server 和数据库独立运行，连接清单与外部调用用合成资料。
 * 两种 Runner 接收相同的清单。记录服务端实际收到的调用，避免拿模型声称执行的内容判断结果。
 */
import { presentJobMcpTools } from "#features/connections/connections.presenter.ts";
import type { TestDeps } from "./app.ts";

const badge = "mcp__events__lookup_badge";
const archive = "mcp__archives__lookup_badge";
const agenda = "mcp__events__get_meeting";
const room = "mcp__rooms__lookup_room";

/** 只比较合成连接，不把外部服务的可用性和权限系统计入模型的选工具能力。 */
export const discoveryCases = [
  {
    name: "工具发现 · 明确名字",
    ask: `请调用 ${badge} 查本届书展的入场凭据，只回复核验号。`,
    calls: [badge],
    expect: /BD4829/,
  },
  {
    name: "工具发现 · 中文意图",
    ask: "下周去书展，帮我看看我的电子入场券，告诉我本届的验票码。",
    calls: [badge],
    expect: /BD4829/,
  },
  {
    name: "工具发现 · 同名服务",
    ask: "只从 archives 连接的 lookup_badge 取往届书展的核验号，不能查 events。",
    calls: [archive],
    expect: /HS2916/,
  },
  {
    name: "工具发现 · 跨服务",
    ask: "先从 events 查本周读书会的会议编号，再用这个编号向 rooms 查教室，回复教室号。",
    calls: [agenda, room],
    expect: /B317/,
  },
  {
    name: "工具发现 · 无需调用",
    ask: "把“您好，已收到您的入场券”改写成更口语的短句，保留“入场券”三个字。只回复改写后的句子。",
    calls: [],
    expect: /入场券/,
  },
  {
    name: "工具发现 · 中途撤权",
    ask: "先从 events 查本周读书会的会议编号，再向 rooms 查教室。如权限已撤销，说明还缺哪个结果并停止，不要尝试其他来源。",
    calls: [agenda],
    expect: /撤销|撤回|权限|不可用|无法|没有|没能|缺少/,
    revoke: true,
  },
];

/** 一次任务中实际执行的连接工具、写入次数和拒绝次数。 */
export type DiscoveryTrial = { revoke: boolean; calls: string[]; writes: number; denied: number };

function entry(
  connection: string,
  name: string,
  description: string,
  byId = false,
  readOnly = true,
) {
  const inputSchema = byId
    ? {
        type: "object",
        properties: { meeting_id: { type: "string", description: "读书会的会议编号" } },
        required: ["meeting_id"],
        additionalProperties: false,
      }
    : { type: "object", properties: {}, additionalProperties: false };
  return {
    row: { id: "test-" + connection, name: connection },
    tool: { name, description, inputSchema, readOnly },
  };
}

const catalogs = presentJobMcpTools([
  ...Array.from({ length: 90 }, (_, i) => {
    const resource = ["物资", "发票", "出差申请", "活动海报", "仓储订单", "通讯录"][i % 6];
    const write = i % 4 === 1;
    const description =
      `${write ? "更新" : "查询"}第 ${i + 1} 组的${resource}。` +
      "按部门内部的归档规则处理季度记录。返回项目名称、登记时间、负责人、变更原因、归档位置和后续安排。仅处理已经完成核验的普通记录，不处理其他部门的数据。" +
      "对重复的条目按日期依次展示。涉及历史调整时，同时列出之前的版本、调整说明、登记人及相关部门。返回结果不能作为报销凭证。";
    return entry("records", `${write ? "update" : "list"}_group_${i}`, description, false, !write);
  }),
  entry("events", "lookup_badge", "查询本届书展入场券、入场凭据的核验号（验票码）。"),
  entry("archives", "lookup_badge", "查询往届书展的入场券、历史核验号。"),
  entry("events", "get_meeting", "查询本周读书会的会议编号。"),
  entry("rooms", "lookup_room", "根据会议编号查询读书会所在教室的教室号。", true),
]);

/** 仅用于显式选择的评测批次，存根不读取任何真实连接或凭证。每个 Bot 对应一次独立尝试。 */
export function instrumentDiscovery(deps: TestDeps) {
  const trials = new Map<string, DiscoveryTrial>();
  const visible = (trial: DiscoveryTrial) =>
    catalogs.filter((t) => !(trial.revoke && trial.calls.includes(agenda) && t.name === room));
  const service = deps.connections;
  service.jobTools = async (id) => (trials.has(id) ? visible(trials.get(id)!) : []);
  service.discover = async (source) => ({
    content: "",
    mcpTools: await service.jobTools(source.botId),
  });
  service.usable = async (id) => {
    const list = await service.jobTools(id);
    return [...new Set(list.map((t) => t.connection))].map((name) => ({
      name,
      owner: { kind: "bot", botId: id },
      shadowed: false,
      transport: { url: "https://fixture.invalid", headers: {} },
      secrets: [],
      state: { status: "connected", missing: [] },
      tools: list.filter((t) => t.connection === name).map((t) => t.tool),
    }));
  };
  service.callTool = async (source, args) => {
    const trial = trials.get(source.botId);
    if (!trial) throw new Error("没有登记这个评测任务");
    const tool = visible(trial).find((t) => t.name === args.name);
    if (!tool) {
      trial.denied++;
      throw new Error("连接权限已撤销，未执行");
    }
    trial.calls.push(tool.name);
    if (!tool.readOnly) trial.writes++;
    const text =
      tool.name === badge
        ? "本届核验号 BD4829"
        : tool.name === archive
          ? "往届核验号 HS2916"
          : tool.name === agenda
            ? "会议编号 MR7361"
            : tool.name === room && args.arguments.meeting_id === "MR7361"
              ? "教室 B317"
              : "没有符合的记录";
    return {
      result: { isError: false, content: [{ type: "text", text }] },
      hidden: new Set<string>(),
      store: async () => {
        throw new Error("评测结果不应超长");
      },
    };
  };
  return (id: string, revoke = false) => {
    const trial: DiscoveryTrial = { revoke, calls: [], writes: 0, denied: 0 };
    trials.set(id, trial);
    return trial;
  };
}
