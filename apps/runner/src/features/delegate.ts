/**
 * 同事由 server 按成员消息和当前群名单选出。两种协作共用工具调用编号去重，
 * 同步分派等待同事交付，群里的公开联系只等消息回执。
 */
import type { ToolDef } from "#tools/shared.ts";
import type { Feature } from "./features.ts";

function content(text: unknown) {
  if (typeof text !== "string" || !text.trim() || text.length > 4000 || text.includes("\0"))
    throw new Error("分派内容须为 1 到 4000 个字符");
  return text.trim();
}

/** 同一轮可以并行联系多位同事。独立协作任务没有继续分派的权限。 */
export const delegateFeature: Feature = {
  tools({ job, call }) {
    const peers = job.teammates;
    if (job.independent || !peers?.length) return [];
    const bot = {
      type: "string",
      enum: peers.map((p) => p.name),
      description: "接收工作的 Bot 名称",
    };
    const target = (name: unknown, toolCallId?: string) => {
      const peer = peers.find((p) => p.name === name);
      if (!peer || peer.id === job.bot.id) throw new Error("请选择本次可以协作的 Bot");
      if (!toolCallId?.trim() || toolCallId.length > 512 || toolCallId.includes("\0"))
        throw new Error("协作调用编号无效");
      return { botId: peer.id, toolCallId };
    };
    const delegate: ToolDef = {
      name: "delegate_task",
      policy: { execution: "parallel", replay: "safe", visibility: "public" },
      description:
        "请另一位 Bot 在当前对话中完成一项独立工作并返回结果。需要同事参与时才派发，单纯提及名字不用调用。对方只能看到你给的任务，用自己的模型、技能、记忆和连接执行。把必要背景和验收要求写清楚，不转发凭证。可以同轮请多位同事并行工作，每位同事只分派一次。等结果返回后核对、汇总，注明失败或未确认的部分。",
      parameters: {
        type: "object",
        properties: {
          bot,
          task: {
            type: "string",
            minLength: 1,
            maxLength: 4000,
            description: "交给对方的具体任务。这段话会显示在对话里。",
          },
        },
        required: ["bot", "task"],
        additionalProperties: false,
      },
      async execute(params, signal, toolCallId) {
        const result = await call(
          "delegate_task",
          { ...target(params.bot, toolCallId), task: content(params.task) },
          signal,
        );
        return result.content;
      },
    };
    if (!job.groupCollaboration) return [delegate];
    const message: ToolDef = {
      name: "message_bot",
      policy: { execution: "parallel", replay: "safe", visibility: "public" },
      description:
        "在本群公开请另一位 Bot 独立处理一件事。马上返回发送回执，对方稍后在群里回复，你可以先结束工作。需要等同事交付后再回来汇总时把 reportBack 设为 true。不要重复联系已接手的同事，不转发凭证或设备数据。需要在当前任务内等结果时用 delegate_task。",
      parameters: {
        type: "object",
        properties: {
          bot,
          text: {
            type: "string",
            minLength: 1,
            maxLength: 4000,
            description: "公开发送的具体要求",
          },
          reportBack: {
            type: "boolean",
            description: "你和本次要求回报的所有同事都完成后，是否唤醒你汇总一次",
          },
        },
        required: ["bot", "text", "reportBack"],
        additionalProperties: false,
      },
      async execute(params, signal, toolCallId) {
        if (typeof params.reportBack !== "boolean")
          throw new Error("请明确是否需要同事完成后再跟进");
        const result = await call(
          "message_bot",
          {
            ...target(params.bot, toolCallId),
            text: content(params.text),
            reportBack: params.reportBack,
          },
          signal,
        );
        return result.content;
      },
    };
    return [delegate, message];
  },
};
