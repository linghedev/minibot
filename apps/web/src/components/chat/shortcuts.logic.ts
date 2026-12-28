/** 对话快捷指令展开成普通消息。技能保留原文，由工作环境按技能清单处理。 */
import { skillCommandStart } from "@minibot/protocol/api";

/** 提示词会发到当前对话，参数提示只给编辑者看。 */
export type Shortcut = { name: string; prompt: string; hint: string };

const builtins = [
  {
    name: "待办",
    description: "在对话里创建待办清单，不设提醒",
    hint: "填写事项，可附负责人和截止时间",
    required: true,
    prompt:
      "请在当前对话中用 Markdown 复选框列出以下待办，保留已知负责人和截止时间。只回复清单，不创建外部任务或提醒。",
  },
  {
    name: "搜索",
    description: "查找可访问的团队资料和记忆，列出来源",
    hint: "输入关键词或问题",
    required: true,
    prompt:
      "请在可访问的团队资料库和团队记忆中搜索以下内容，在当前对话列出匹配的摘录和来源。说明实际查找范围，未找到或无法访问时请明确说明。",
  },
  {
    name: "总结",
    description: "概括当前对话的要点和下一步",
    hint: "可选填关注点或时间范围",
    required: false,
    prompt: "请总结当前对话，简要列出要点、结论和下一步。上下文不足时说明缺少的内容。",
  },
  {
    name: "纪要",
    description: "把当前讨论整理成会议纪要",
    hint: "可选填会议主题或整理要求",
    required: false,
    prompt:
      "请将当前讨论整理成会议纪要，列出议题、决定、待确认问题和行动项。负责人和期限只记录讨论中已明确的内容。",
  },
];

/** 名称与技能共用菜单，保留内置名称。 */
export function shortcutProblem(item: Shortcut) {
  if (!/^[\p{L}\p{N}-]{1,32}$/u.test(item.name))
    return "名称请用 1 到 32 个字母、汉字、数字或连字符";
  if (builtins.some((b) => b.name === item.name)) return "这个名称已用于内置指令";
  if (!item.prompt.trim()) return "请填写提示词";
}

/** 本地数据损坏时仍可使用内置指令。 */
export function readShortcuts(raw: string | null): Shortcut[] {
  if (!raw) return [];
  try {
    const items: unknown = JSON.parse(raw);
    if (Array.isArray(items))
      return items.filter(
        (item): item is Shortcut =>
          item &&
          typeof item.name === "string" &&
          typeof item.prompt === "string" &&
          typeof item.hint === "string" &&
          !shortcutProblem(item),
      );
  } catch {
    // 浏览器中残留的内容不是有效的 JSON，忽略它。
  }
  return [];
}

/** 自定义指令只有填写了参数提示才要求提供参数。 */
export function shortcuts(saved: readonly Shortcut[]) {
  return [
    ...builtins.map((b) => ({ ...b, source: "内置" })),
    ...saved.map((s) => ({ ...s, description: s.prompt, source: "我的", required: !!s.hint })),
  ];
}

/** 保留群聊开头的点名。显式 /skill: 命令和路径不展开。 */
export function expandShortcut(
  value: string,
  bots: readonly { name: string }[],
  items: ReturnType<typeof shortcuts>,
) {
  const start = skillCommandStart(value, bots);
  const token = /^\/([^\s]+)(?:\s|$)/u.exec(value.slice(start));
  if (!token) return;
  const item = items.find((c) => c.name === token[1]);
  if (!item) return;
  const args = value.slice(start + token[0].length).trim();
  const text = value.slice(0, start) + item.prompt + (args ? "\n" + args : "");
  return { item, text, missing: item.required && !args };
}
