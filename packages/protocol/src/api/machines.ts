/**
 * 机器：装了 runner 的机器，和改名的请求体。请求体写成 zod schema，server 收到时用它校验。
 */
import { z } from "zod";
import type { PiCatalog } from "#common/pi.ts";
import { textField } from "./fields.ts";
import type { RunStatus } from "./messages.ts";

/**
 * 装了 runner 的一台机器。`online` 以 server 上有没有它的连接为准；`lastSeenAt` 在连上和断开时更新。
 */
export type Machine = {
  id: string;
  name: string;
  online: boolean;
  /** server 自己那台机器，不能移除（PRD D-8）。 */
  isHost: boolean;
  /** 部署者已授权它承载 Bot 工作环境。 */
  workspace?: boolean;
  os: string;
  arch: string;
  runnerVersion: string;
  /** 只在支持 Pi 命令的 runner 在线时提供。 */
  pi?: PiCatalog;
  lastSeenAt: number;
  /** 这台机器上正在执行的任务数。 */
  running: number;
  /** 这台机器上最近开始的一次任务，`at` 是它开始的时间；还没有过任务时没有这个字段。 */
  lastRun?: { status: RunStatus; at: number } | undefined;
};

/** `PATCH /api/machines/:id` 的请求体：名称 1～40 个字符，去掉首尾空白。机器名可以重复。 */
export const renameMachineBodySchema = z.object({ name: textField("名称", { max: 40 }) });

/** `PATCH /api/machines/:id` 的请求体，见 `renameMachineBodySchema`。 */
export type RenameMachineBody = z.infer<typeof renameMachineBodySchema>;
