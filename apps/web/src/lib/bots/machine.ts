/**
 * Bot 和它所在的机器在界面上怎么显示（D1）：选机器的选项怎么排、头像的神态和在线圆点。
 * 没有机器不是离线：头像是空闲的神态，不画在线圆点（DESIGN.md「侧栏的行」）。
 */
import type { Bot, Machine } from "@minibot/protocol/api";

/** 选择框里「先不安排」那一项的值。机器 id 是 runner 生成的 UUID，不会和它相同。 */
export const NO_MACHINE = "none";

/** 选机器的选项：主机在最前面，其余按名称排。 */
export function machineChoices(machines: readonly Machine[]): Machine[] {
  return machines.toSorted(
    (a, b) => Number(b.isHost) - Number(a.isHost) || a.name.localeCompare(b.name, "zh-CN"),
  );
}

/**
 * 新建时只默认使用主机。从机器页带来的选择和手动选择都优先，选中的机器被移除后需要重新选。
 * 空字符串让选择框显示占位，不能提交。只有明确选了「先不安排」才能省略机器。
 */
export function newBotMachine(machines: readonly Machine[] | undefined, selected?: string) {
  const id = selected ?? machines?.find((m) => m.isHost)?.id;
  const machine = machines?.find((m) => m.id === id);
  return {
    value: machines && id === NO_MACHINE ? NO_MACHINE : (machine?.id ?? ""),
    hidden: machines?.length === 1 && Boolean(machine?.isHost && machine.online),
    removed: Boolean(machines && selected && selected !== NO_MACHINE && !machine),
  };
}

/** 对话里只选在线机器。只有初次安排且团队仅有一台在线机器时才省掉列表，不自动替换离线机器。 */
export function chatMachines(
  machines: readonly Machine[],
  bot: Pick<Bot, "machineId" | "running">,
) {
  const current = machines.find((m) => m.id === bot.machineId);
  const available = machines.some((m) => m.online);
  return {
    current,
    available,
    direct:
      !bot.machineId && !bot.running && available && machines.length === 1
        ? machines[0]
        : undefined,
    canChoose: (m: Machine) => !bot.running && m.online && m.id !== bot.machineId,
  };
}

/**
 * Bot 头像的神态和右下角的在线圆点。
 * @param machine 它所在的机器；没有机器时不传
 * @param running 它有没有正在执行的任务
 * @returns `presence` 没有时不画圆点
 */
export function botLook(
  machine: Machine | undefined,
  running: boolean,
): { mood: "idle" | "working" | "offline"; presence?: "online" | "offline" } {
  if (!machine) return { mood: "idle" };
  if (!machine.online) return { mood: "offline", presence: "offline" };
  return { mood: running ? "working" : "idle", presence: "online" };
}
