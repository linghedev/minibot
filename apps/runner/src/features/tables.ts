/** 先在本地校验 Bot 参数，避免发出不符合协议的请求。 */
import { tableArgsSchema } from "@minibot/protocol";
import type { Feature } from "./features.ts";
/** 记录的内容由 server 校验，成功回执包含固定行号。 */
export const tableFeature: Feature = {
  tools: (ctx) => [
    {
      name: "shared_table",
      description:
        "读写团队数据表。list 查看表名和列，read 按表名查行，可用 query 搜索。add 用 rows 新增，update 用 read 查到的 id 和 cells 局部修改。只在成员要求时写入，目标不明确先询问。成功后在对话中按回执逐行说明表名、#行号和改动。",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["list", "read", "add", "update"] },
          table: { type: "string" },
          query: { type: "string" },
          id: { type: "integer" },
          rows: {
            type: "array",
            items: { type: "object", additionalProperties: { type: "string" } },
            description: "每项按列名填写字符串，日期 YYYY-MM-DD，成员用姓名或邮箱",
          },
          cells: {
            type: "object",
            additionalProperties: { type: "string" },
            description: "只填要修改的列，字符串值，空串清空",
          },
        },
        required: ["action"],
      },
      execute: async (params, signal) =>
        (await ctx.call("shared_table", tableArgsSchema.parse(params), signal)).content,
    },
  ],
};
