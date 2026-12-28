/** 团队技能是可填写的任务模板，执行记录关联 Bot 对话中的实际回复。 */
import { z } from "zod";
import type { RunStatus } from "./messages.ts";

const required = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, "请填写" + label)
    .max(max, label + "不能超过" + max + "个字符");

/** 参数名在同一个技能里唯一，空的默认值表示每次运行前都要填。 */
export const teamSkillSchema = z.object({
  name: required("技能名称", 80),
  description: z.string().trim().max(500, "说明不能超过 500 个字符"),
  steps: required("执行步骤", 6000),
  output: required("期望产出", 2000),
  botId: z.string().trim().max(128),
  fields: z
    .array(
      z.object({
        label: required("参数名", 40),
        value: z.string().trim().max(4000, "默认值不能超过 4000 个字符"),
      }),
    )
    .max(12, "最多设置 12 个参数")
    .refine(
      (fields) => new Set(fields.map((f) => f.label)).size === fields.length,
      "参数名不能重复",
    ),
});
/** 新建和编辑共用完整定义，未指定默认 Bot 时运行前选择。 */
export type TeamSkillBody = z.infer<typeof teamSkillSchema>;
/** 历史只保留当次参数，结果正文从对话读取。 */
export type TeamSkillRun = {
  id: string;
  at: number;
  member: string;
  botId: string;
  fields: TeamSkillBody["fields"];
  status: RunStatus;
  result: string;
  messageId?: string;
};
/** 技能列表按最近编辑排序，每项的历史按运行时间倒序。 */
export type TeamSkill = TeamSkillBody & { id: string; history: TeamSkillRun[] };
/** 提交参数时携带字段名，避免其他成员调整表单后输入错位。 */
export const runTeamSkillSchema = z.object({
  botId: required("执行 Bot", 128),
  fields: z
    .array(z.object({ label: required("参数名", 40), value: required("参数值", 12000) }))
    .max(12),
});
/** 只覆盖当次执行的 Bot 和参数。 */
export type RunTeamSkillBody = z.infer<typeof runTeamSkillSchema>;

/** 首次打开时写入团队，之后编辑示例不会被覆盖。 */
export const teamSkillExamples: TeamSkill[] = [
  {
    id: "weekly",
    name: "每周竞品动态整理",
    description: "追踪产品发布、定价和开源仓库的变化，附上原始链接。",
    steps:
      "1. 查阅官网、更新日志和仓库发布记录，按日期筛选。\n2. 合并重复报道，核对来源和发布日期。\n3. 按对团队的影响排序，标明无法核实的信息。",
    output: "按产品列出日期、变化、来源和建议关注点。",
    fields: [
      { label: "竞品名称或网址", value: "" },
      { label: "时间范围", value: "最近 7 天" },
      { label: "输出格式", value: "Markdown 表格" },
    ],
    botId: "",
    history: [],
  },
  {
    id: "tasks",
    name: "需求拆成研发任务",
    description: "从需求中提取交付范围、任务依赖和验收条件。",
    steps:
      "1. 识别目标用户和关键场景，列出待确认的问题。\n2. 将每个场景拆成可独立交付的任务。\n3. 标注先后依赖、风险和测试要点。",
    output: "按优先级排列的任务清单，每项附验收条件。",
    fields: [
      { label: "需求描述", value: "" },
      { label: "团队分工", value: "按前端、后端和测试划分" },
    ],
    botId: "",
    history: [],
  },
  {
    id: "notes",
    name: "讨论整理成纪要和待办",
    description: "区分已达成的决定、待确认的问题和后续行动。",
    steps:
      "1. 按议题归类发言，合并重复观点。\n2. 提取明确决议和未解决的分歧。\n3. 核对每项行动的负责人和截止日期，缺失处写待确认。",
    output: "简短纪要和待办表格，包含行动、负责人、期限。",
    fields: [{ label: "讨论内容", value: "" }],
    botId: "",
    history: [],
  },
];
