/** Bot 工作环境的状态、显示文字和更换条件。工作区 id 和承载它的 Runner id 各有用途。 */
import type { Bot, Machine } from "@minibot/protocol/api";

/** 工作环境状态来自 Bot 接口。未提供工作环境时，不能从设备在线推断它可用。 */
export function workspaceStatus(bot: Pick<Bot, "workspace">) {
  return bot.workspace?.status ?? "unavailable";
}

/** 详情和高级设置共用的状态标签。 */
export const WORKSPACE_LABELS = {
  ready: "在线",
  offline: "离线",
  pending: "待启用",
  confirm: "待确认",
  unavailable: "暂不可用",
} satisfies Record<ReturnType<typeof workspaceStatus>, string>;

/** 工作环境不可用的原因，用在详情和例行任务。 */
export function workspaceProblem(bot: Pick<Bot, "workspace">): string | undefined {
  switch (workspaceStatus(bot)) {
    case "ready":
      return undefined;
    case "offline":
      return "工作环境离线，等它重新上线后可以继续。";
    case "pending":
      return "这个 Bot 升级前没有安排工作环境。请在高级设置中确认启用。";
    case "confirm":
      return "原工作环境需要确认。请恢复原环境，或在高级设置中确认更换。";
    case "unavailable":
      return "默认工作环境还未就绪，请联系部署者检查主机。";
  }
}

/** 只列出已登记的工作环境，主机优先，其余按名称排序。 */
export function workspaceOptions(machines: readonly Machine[]) {
  return machines
    .filter((machine) => machine.workspace === true)
    .toSorted(
      (a, b) => Number(b.isHost) - Number(a.isHost) || a.name.localeCompare(b.name, "zh-CN"),
    );
}

/** 只有已登记且在线的目标可以提交。待启用或待确认时也允许显式确认同一个 id。 */
export function canMoveWorkspace(
  bot: Pick<Bot, "workspace" | "machineId" | "running">,
  target: Machine | undefined,
): target is Machine {
  const status = workspaceStatus(bot);
  return (
    !bot.running &&
    target?.workspace === true &&
    target.online &&
    (target.id !== bot.machineId || status === "pending" || status === "confirm")
  );
}

/** 工作环境是否可用决定 Bot 头像神态。 */
export function workspaceMood(bot: Pick<Bot, "workspace" | "running">) {
  if (workspaceStatus(bot) !== "ready") return "offline";
  return bot.running ? "working" : "idle";
}

/** 提及选单保留不可用的 Bot，用实际环境状态说明当前是否能接收消息。 */
export function botMentionCandidate(bot: Bot, machine: Machine | undefined) {
  const status = workspaceStatus(bot);
  const label = WORKSPACE_LABELS[status];
  return {
    name: bot.name,
    botId: bot.id,
    online: status === "ready",
    detail:
      status === "ready"
        ? (machine?.name ?? "")
        : [machine?.name, label].filter(Boolean).join(" · "),
  };
}
