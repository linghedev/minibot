/**
 * 只在当前会话回读公开结果。MCP 原文留在 server，每次回读都要核对最新授权；
 * 本地网页同时兼容早期会话日志里的网页记录。
 */
import { readResultSchema, readResultPage } from "@minibot/protocol";
import { readStored } from "#tools/web.ts";
import type { Feature } from "./features.ts";

/** 回读不重新请求上游服务，也不会把编号解释成路径。 */
export const resultsFeature: Feature = {
  tools: (ctx) => [
    {
      name: "read_result",
      description:
        "读本会话公开工具原文，id 用 resultId 或网页的 responseId。offset 从 0 开始，按 nextOffset 继续。query 查找关键词，unit=record 按完整 JSON 记录分页。网页可选 queryIndex 或 urlIndex。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          offset: { type: "integer", minimum: 0 },
          limit: { type: "integer", minimum: 1, maximum: 8000 },
          unit: { type: "string", enum: ["char", "record"] },
          query: { type: "string" },
          queryIndex: { type: "integer", minimum: 0 },
          urlIndex: { type: "integer", minimum: 0 },
        },
        required: ["id"],
        additionalProperties: false,
      },
      policy: { execution: "parallel", replay: "safe", visibility: "public" },
      async execute(params, signal) {
        const parsed = readResultSchema.safeParse(params);
        if (!parsed.success) throw new Error("结果读取参数无效，请检查编号、偏移量和分页模式。");
        const args = parsed.data;
        if (args.id.startsWith("mcp_"))
          return (await ctx.call("read_result", args, signal)).content;
        const data =
          (await ctx.session?.results?.load(args.id)) ??
          ctx.session?.extensions.findLast(
            (e) =>
              e.customType === "web-search-results" &&
              typeof e.data === "object" &&
              e.data !== null &&
              "id" in e.data &&
              e.data.id === args.id,
          )?.data;
        if (data === undefined) throw new Error("当前会话没有此结果，可能已过期或被清理。");
        const text =
          typeof data === "string" ? data : readStored(data, args.queryIndex, args.urlIndex);
        return readResultPage(text, args);
      },
    },
  ],
};
