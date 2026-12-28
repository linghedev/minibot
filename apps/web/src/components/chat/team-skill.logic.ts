/** 从已完成回复的原请求、列表和交付物提取可编辑草稿。工具参数、内部执行输出不进入模板。 */
import { messageText, type Message, type TeamSkillBody } from "@minibot/protocol/api";

const actions: Record<string, string> = {
  web_search: "搜索与主题相关的公开资料",
  fetch_content: "读取来源网页",
  source_check: "核对来源和事实",
  get_search_content: "筛选相关搜索结果",
  read: "阅读输入文件",
  session_search: "查找相关对话记录",
  memory_search: "核对已有记忆",
  write: "整理并写入文件",
  deliver: "交付整理好的文件",
};

/** 明确列出的参数沿用原值。普通请求缺少字段时保留任务要求，并留出可替换的输入。 */
export function extractTeamSkill(message: Message): TeamSkillBody {
  const request = message.reference?.text.replace(/^@\S+\s*/, "").trim() ?? "";
  const reply = messageText(message);
  const fields: TeamSkillBody["fields"] = [];
  const instructions: string[] = [];
  let output = "";
  for (const line of request.split(/[\n；]/)) {
    const match = line.trim().match(/^([^：:]{1,20})[：:](?!\/\/)\s*(.+)$/);
    if (match && /^(期望产出|交付物|输出要求)$/.test(match[1]!)) output = match[2]!;
    else if (match && fields.length < 12 && !fields.some((f) => f.label === match[1]!.trim()))
      fields.push({ label: match[1]!.trim(), value: match[2]! });
    else if (line.trim()) instructions.push(line.trim());
  }
  let task = instructions.join("\n").replace(/^请(?:帮我)?/, "");

  const patterns: [string, RegExp][] = [
    ["时间范围", /最近\s*\d+\s*[天周月年]|过去\s*\d+\s*[天周月年]|上周|本周|本月|上月|昨天|今天/],
    ["输出格式", /Markdown\s*表格|Markdown|表格|CSV|Excel|PDF|清单/i],
    ["主题", /(?:关于|围绕)[「“]?([^，。；\n」”]{1,30}?)(?:[」”]|的|，|。|$)/],
  ];
  for (const [label, pattern] of patterns) {
    if (fields.length >= 12 || fields.some((f) => f.label === label)) continue;
    const match = task.match(pattern);
    if (!match) continue;
    const value = match[1] ?? match[0];
    fields.push({ label, value });
    task = task.replace(value, "「" + label + "」");
  }
  const work = [
    ...new Set(
      message.parts.flatMap((p) =>
        p.kind === "tool" && p.state === "ok" && actions[p.tool] ? [actions[p.tool]!] : [],
      ),
    ),
  ];
  const items = reply
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(?:\d+[.、)]|[-*] |第.+步)/.test(line))
    .slice(0, 10);
  const headings = reply
    .split("\n")
    .flatMap((line) => line.match(/^#{1,5}\s+(.+)/)?.slice(1) ?? []);
  const products = message.parts.flatMap((p) =>
    p.kind === "doc"
      ? ["文档「" + p.title + "」"]
      : p.kind === "deliverable" && !p.removed
        ? [p.file.name]
        : [],
  );
  const title = (task || headings[0] || reply).split(/[\n。！？]/)[0] || "新技能";
  if (!fields.length) fields.push({ label: "本次主题或材料", value: "" });
  const steps =
    [task, ...(work.length ? work : items)].filter(Boolean).join("\n") ||
    "根据本次输入，按以下内容整理并核对结果：\n" + reply;
  return {
    name: title.slice(0, 60),
    description: "",
    fields,
    steps: steps.slice(0, 6000),
    output: (
      output ||
      products.join("、") ||
      headings.join("、") ||
      (fields.some((f) => f.label === "输出格式") ? "按指定格式汇总本次结果" : undefined) ||
      "整理结果和后续建议"
    ).slice(0, 500),
    botId: message.author.kind === "bot" ? message.author.id : "",
  };
}
