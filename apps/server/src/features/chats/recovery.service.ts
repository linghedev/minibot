/**
 * 工具操作可能先于聊天里的流式步骤落库。重启时按持久记录恢复可核对的步骤，重试时用同一份记录判断
 * 旧回复是否可能已经产生结果。只读回执，不调用设备、投递或分派。
 */
import { isDeviceTool } from "@minibot/protocol";
import type { Part } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { interruptedPart } from "#core/hub/hub.ts";
import { interruptedOperations } from "#features/devices/operations.repository.ts";
import { handoffsOf } from "./handoffs.repository.ts";
import { presentPart } from "./messages.presenter.ts";
import { repliesOfRuns, updateMessageParts } from "./messages.repository.ts";
import { failRunning } from "./runs.repository.ts";

const RESTART_ERROR = "server 重启，任务中断";
type Routing = Pick<typeof import("#features/im/delivery.service.ts").routing, "savedSteps">;

/** 在开始接收连接前恢复未结束任务。状态和步骤在同一事务落库，恢复过程中再次重启仍可从头核对。 */
export function createRunRecovery(db: Db, routing: Routing) {
  async function saved(tx: Executor, id: string) {
    const [devices, outbound, assignments] = await Promise.all([
      interruptedOperations(tx, id),
      routing.savedSteps(tx, id),
      handoffsOf(tx, id),
    ]);
    return { devices, outbound, assignments };
  }

  async function restore(tx: Executor, runId: string, parts: Part[]) {
    const { devices, outbound, assignments } = await saved(tx, runId);
    for (const item of devices) {
      const index = parts.findIndex(
        (p) => p.kind === "tool" && isDeviceTool(p.tool) && p.id === item.toolCallId,
      );
      const part: Part = {
        kind: "tool",
        tool: item.action === "computer" ? "computer" : "device",
        target: "",
        id: item.toolCallId,
        state: item.status === "succeeded" ? "ok" : "error",
        device: { id: item.id, status: item.status },
      };
      if (index < 0) parts.push(part);
      else parts[index] = part;
    }
    for (const step of outbound) {
      const index = parts.findIndex(
        (p) =>
          p.kind === "tool" &&
          p.tool === "im" &&
          (step.imDraft ? p.id === step.id : p.target === "send"),
      );
      if (index < 0) parts.push(step);
      else if (step.imDraft) parts[index] = step;
    }
    for (const item of assignments) {
      const tool = item.requestId ? "message_bot" : "delegate_task";
      const index = parts.findIndex(
        (p) => p.kind === "tool" && p.tool === tool && p.id === item.toolCallId,
      );
      const original = parts[index];
      // 公开请求已经送达，等待同事答复的同步分派仍可能中断。保留实际收到的结果。
      const part: Part = {
        kind: "tool",
        tool,
        target: item.botName,
        id: item.toolCallId,
        ...(original?.kind === "tool" && original),
        state:
          item.requestId || (original?.kind === "tool" && original.state === "ok") ? "ok" : "error",
        delegation: {
          botId: item.botId,
          name: item.botName,
          task: item.task,
          messageId: item.requestId ?? item.messageId,
        },
      };
      if (index < 0) parts.push(part);
      else parts[index] = part;
    }
  }

  return {
    async requiresReview(runId: string) {
      const { devices, outbound, assignments } = await saved(db, runId);
      return !!(devices.length || outbound.length || assignments.length);
    },
    recover(keep: string[]) {
      return db.transaction(async (tx) => {
        const interrupted = await failRunning(tx, keep, RESTART_ERROR);
        for (const reply of await repliesOfRuns(tx, interrupted)) {
          const parts = reply.parts.map((source) => {
            const part = presentPart(source);
            return part.kind === "tool" && part.state === "running" ? interruptedPart(part) : part;
          });
          if (reply.runId) await restore(tx, reply.runId, parts);
          parts.push({ kind: "notice", text: `任务失败：${RESTART_ERROR}` });
          await updateMessageParts(tx, reply.id, parts);
        }
        return interrupted.length;
      });
    },
  };
}
