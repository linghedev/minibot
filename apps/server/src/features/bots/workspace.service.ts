/** 根据数据库授权和 Runner 的有效连接解析 Bot 工作环境，供 Bot 接口和任务派发共用。 */
import type { Bot } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import { findMachine } from "#features/machines/machines.repository.ts";
import type { BotRow } from "./bots.repository.ts";

type Workspace = NonNullable<Bot["workspace"]>;
type Placement = Pick<BotRow, "id" | "machineId" | "workspaceAssignment">;

/** 依次判断是否已有工作环境、部署者是否授权及 Runner 是否在线。工作区 ID 与机器无关。 */
export function botWorkspace(
  bot: Placement,
  authorized: boolean | null,
  hub: Pick<Hub, "isOnline">,
): Workspace {
  const { id, machineId, workspaceAssignment } = bot;
  if (machineId === null) {
    if (workspaceAssignment === "assigned") return { id, status: "confirm" };
    return { id, status: workspaceAssignment === "pending" ? "pending" : "unavailable" };
  }
  if (!authorized) return { id, status: "confirm" };
  return { id, status: hub.isOnline(machineId) ? "ready" : "offline" };
}

const problem = {
  offline: "工作环境已离线，请等它恢复后重试",
  pending: "这个 Bot 的工作环境待启用，请在高级设置中确认工作环境",
  confirm: "原工作环境待确认，请恢复原环境或在高级设置中明确更换",
  unavailable: "工作环境暂不可用，请等默认工作环境接入后重试",
};

/** 返回当前可用于派发的机器 ID。其他状态一律抛出 `AppError`，不会回退到其它 Runner。 */
export async function requireReadyWorkspace(
  db: Db,
  hub: Pick<Hub, "isOnline">,
  bot: Placement,
): Promise<string> {
  const machine = bot.machineId === null ? undefined : await findMachine(db, bot.machineId);
  const { status } = botWorkspace(bot, machine?.workspace ?? null, hub);
  if (status !== "ready") throw new AppError("conflict", problem[status]);
  return machine!.id;
}
