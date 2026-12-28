/** 内置流水线的步骤和分层算法。模板里的编号只用于连接步骤，绑定时按可用 Bot 轮换。 */
import type { BoardNode, Workflow } from "@minibot/protocol/api";

function step(id: string, name: string, input: string, ...dependsOn: string[]) {
  return { id, name, input: input + "。目标：{{goal}}", dependsOn, botId: "" };
}

/** 前两套分别演示并行汇总和串行交接，情报模板按发起当天收集。 */
export const templates: Workflow[] = [
  {
    name: "产品调研",
    steps: [
      step("users", "用户需求", "归纳用户场景、痛点和未验证假设"),
      step("market", "市场分析", "调查同类产品和差异，附来源"),
      step("report", "调研报告", "结合两份分析给出优先级和验证建议", "users", "market"),
    ],
  },
  {
    name: "需求评审到研发拆分",
    steps: [
      step("review", "需求评审", "梳理需求范围、风险和验收条件"),
      step("design", "技术方案", "根据评审结论拟定技术方案与接口", "review"),
      step("tasks", "研发拆分", "按技术方案拆分可执行任务，列出依赖和验收方法", "design"),
    ],
  },
  {
    name: "每日竞品情报汇总",
    steps: [
      step("release", "产品动态", "查找竞品最近一天的产品更新，标记发布日期和出处"),
      step("feedback", "用户反馈", "查找竞品最近一天的公开反馈并注明来源"),
      step(
        "digest",
        "情报日报",
        "汇总动态与反馈，列出影响及建议，区分事实和推测",
        "release",
        "feedback",
      ),
    ],
  },
];

/** 同一层可以并行。缺失父任务的历史记录单独展示。 */
export function stages(nodes: BoardNode[]) {
  const depths = new Map<string, number>();
  const result: BoardNode[][] = [];
  for (const node of nodes) {
    const depth = Math.max(0, ...node.dependsOn.map((id) => (depths.get(id) ?? -1) + 1));
    depths.set(node.id, depth);
    (result[depth] ??= []).push(node);
  }
  return result;
}
