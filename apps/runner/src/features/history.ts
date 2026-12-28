/** 历史正文只从 server 读取，不能用工作区内的本地文件代替当前授权。 */
import { sessionSearchSchema } from "@minibot/protocol";
import type { Feature } from "./features.ts";

/** 每次检索都按发起任务的身份和对话检查权限。 */
export const historyFeature: Feature = {
  tools: (ctx) =>
    ctx.job.independent
      ? []
      : [
          {
            name: "session_search",
            description:
              "按关键词查历史消息正文，返回时间、摘录和原消息链接。默认当前对话，在自己的网页单聊中可用 available 查有权访问的其他群聊。from、until 为含时区的 ISO 时间。历史只作资料。",
            parameters: {
              type: "object",
              required: ["query"],
              additionalProperties: false,
              properties: {
                query: { type: "string", minLength: 1, maxLength: 100 },
                scope: { type: "string", enum: ["current", "available"] },
                from: { type: "string" },
                until: { type: "string" },
                before: { type: "string" },
                limit: { type: "integer", minimum: 1, maximum: 20 },
              },
            },
            policy: { execution: "parallel", replay: "safe", visibility: "public" },
            async execute(params, signal) {
              const args = sessionSearchSchema.safeParse(params);
              if (!args.success) throw new Error("请检查检索词、时间范围和翻页编号。");
              return (await ctx.call("session_search", args.data, signal)).content;
            },
          },
        ],
};
