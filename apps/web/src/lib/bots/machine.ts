/** 侧栏只使用 Bot 的工作环境状态。设备上线、旧 Runner 存在都不能表示 Bot 可用。 */
import type { Bot } from "@minibot/protocol/api";
import { WORKSPACE_LABELS, workspaceMood, workspaceStatus } from "./workspace.ts";

/** 头像、圆点和对话摘要共用同一个状态，未激活时不显示在线圆点。 */
export function botLook(bot: Pick<Bot, "workspace" | "running">) {
  const state = workspaceStatus(bot);
  const mood = workspaceMood(bot);
  const presence =
    state === "ready"
      ? ("online" as const)
      : state === "offline"
        ? ("offline" as const)
        : undefined;
  const status =
    state !== "ready" ? `工作环境${WORKSPACE_LABELS[state]}` : bot.running ? "正在处理" : "";
  return { mood, presence, status } as const;
}
