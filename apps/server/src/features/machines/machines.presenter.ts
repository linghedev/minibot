/**
 * 把机器转成接口里的类型：`machines` 表的一行转成 `Machine`（机器列表、改名的响应），机器上线下线转成 `machine` 事件。
 * `Date` 在这里转成毫秒。
 */
import type { Machine, ServerEvent } from "@minibot/protocol/api";
import { shownStatus } from "#features/chats/runs.presenter.ts";
import type { LastRun, MachineRow } from "./machines.repository.ts";

/**
 * 把一行机器转成接口里的 `Machine`。还没有过任务时没有 `lastRun`；
 * 最近那次任务还是 `running`、而机器不在线时显示成失联（`shownStatus`）。
 * @param extra 行里没有的：`online` 是 hub 里有没有它的连接，`running` 是 hub 里它上面执行中的任务数，
 *   `lastRun` 是它上面最近开始的一次任务
 */
export function presentMachine(
  row: MachineRow,
  extra: { online: boolean; pi?: Machine["pi"]; running: number; lastRun: LastRun | undefined },
): Machine {
  const { online, lastRun } = extra;
  return {
    id: row.id,
    name: row.name,
    online,
    isHost: row.isHost,
    workspace: row.workspace,
    os: row.os,
    arch: row.arch,
    runnerVersion: row.runnerVersion,
    ...(extra.pi && { pi: extra.pi }),
    lastSeenAt: row.lastSeenAt.getTime(),
    running: extra.running,
    ...(lastRun && {
      lastRun: { status: shownStatus(lastRun.status, online), at: lastRun.startedAt.getTime() },
    }),
  };
}

/**
 * 机器上线或下线的事件。
 * @param at 写进 `last_seen_at` 的那个时间
 */
export function presentPresence(
  machineId: string,
  online: boolean,
  at: Date,
): Extract<ServerEvent, { type: "machine" }> {
  return { type: "machine", machineId, online, lastSeenAt: at.getTime() };
}
