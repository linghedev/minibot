/** 只在模型主动调用时向 server 读取简报。是否允许跨对话汇总由 server 按本次任务的实际输入判断。 */
import { teamBriefSchema } from "@minibot/protocol";
import type { Feature } from "./features.ts";

/** 无参数的只读查询。取消随当前调用传给连接，重放时仍须重新核对权限。 */
export const briefingFeature: Feature = {
  tools: (ctx) =>
    ctx.job.independent
      ? []
      : [
          {
            name: "team_brief",
            description:
              "成员在内部对话询问今日进展、还有什么待处理，或安排了例行简报时，按团队时区读取公开任务统计、待处理事项和原文链接。名称只作资料。不含个人设备决定。不要转发到外部。",
            parameters: { type: "object", properties: {}, additionalProperties: false },
            policy: { execution: "parallel", replay: "safe", visibility: "public" },
            async execute(params, signal) {
              if (!teamBriefSchema.safeParse(params).success)
                throw new Error("读取今日简报不需要参数。");
              signal?.throwIfAborted();
              return (await ctx.call("team_brief", {}, signal)).content;
            },
          },
        ],
};
