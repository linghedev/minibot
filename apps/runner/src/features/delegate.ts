/**
 * 把成员明确点名的同事或群聊负责人可调度的成员交给模型。只接受这次任务的名单，
 * 用稳定的工具调用编号等待同一份结果，断线重发或进程恢复都不重复派单。
 */
import type { Feature } from "./features.ts";

/** 没有可协作的同事就不声明工具。每次调用等到接收方交付，多个独立调用可以一起发出。 */
export const delegateFeature: Feature = {
  tools({ job, call }) {
    const peers = job.teammates;
    if (!peers?.length) return [];
    return [
      {
        name: "delegate_task",
        policy: { execution: "parallel", replay: "safe", visibility: "public" },
        description:
          "请另一位 Bot 在当前对话中完成一项独立工作并返回结果。需要同事参与时才派发，单纯提及名字不用调用。对方只能看到你给的任务，用自己的模型、技能、记忆和连接执行。把必要背景和验收要求写清楚，不转发凭证。可以同轮请多位同事并行工作，每位同事只分派一次。等结果返回后核对、汇总，注明失败或未确认的部分。",
        parameters: {
          type: "object",
          properties: {
            bot: {
              type: "string",
              enum: peers.map((p) => p.name),
              description: "接收工作的 Bot 名称",
            },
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
          const target = peers.find((p) => p.name === params.bot);
          if (!target || !toolCallId) throw new Error("请选择本次可以协作的 Bot");
          if (typeof params.task !== "string" || !params.task.trim() || params.task.length > 4000)
            throw new Error("分派内容须为 1 到 4000 个字符");
          const result = await call(
            "delegate_task",
            { botId: target.id, task: params.task.trim(), toolCallId },
            signal,
          );
          return result.content;
        },
      },
    ];
  },
};
