/**
 * 文档工具只负责收集模型参数与小型 JSON 文件，不在 runner 保管文档当前状态。
 * 发送前按协议检查，避免无效的 call 被丢弃后一直等到超时。
 */
import { docArgsSchema } from "@minibot/protocol";
import { readWorkspaceFile } from "#machine/workspace.ts";
import { workspaceIsolationAvailable } from "#tools/bash.ts";
import type { Feature } from "./features.ts";

const parameters = {
  type: "object",
  properties: {
    op: { type: "string", enum: docArgsSchema.options.map((option) => option.shape.op.value) },
    docId: { type: "string", description: "已有文档的稳定 ID" },
    args: {
      type: "object",
      description:
        "该操作的其他字段。create 传 {document:{title,source,...}}，read 可传 {datasetId,rowId}，patch 传 {idempotencyKey,ops}。",
    },
    path: {
      type: "string",
      description: "长参数可先写成 JSON 文件，这里传文件路径，内容与 args 相同。",
    },
  },
  required: ["op"],
};

async function collect(
  botId: string,
  input: Record<string, unknown>,
  signal?: AbortSignal,
  toolCallId?: string,
) {
  const { op, docId, path } = input;
  const extraKeys = Object.keys(input).filter(
    (key) => !["op", "docId", "path", "args"].includes(key),
  );
  if (extraKeys.length) throw new Error(`请把 ${extraKeys.join("、")} 放在 args 内`);
  let extra = input.args;
  if (path !== undefined) {
    if (typeof path !== "string" || !path.trim() || extra !== undefined)
      throw new Error("请提供 args 或 JSON 文件路径 path，二选一");
    const file = await readWorkspaceFile(botId, path, 1_000_000, undefined, signal);
    if (!file.data) throw new Error("请提供不超过 1 MB 的 JSON 文件");
    extra = JSON.parse(file.data.toString("utf8"));
  }
  if (extra !== undefined && (extra === null || typeof extra !== "object" || Array.isArray(extra)))
    throw new Error("文档参数需要是 JSON 对象");
  if (
    extra &&
    typeof extra === "object" &&
    ("op" in extra || ("docId" in extra && docId !== undefined && docId !== extra.docId))
  )
    throw new Error("操作或文档 ID 重复，请在顶层指定 op 和 docId");
  const result = docArgsSchema.safeParse({
    ...(extra as object),
    op,
    ...(op === "export" && { toolCallId }),
    ...(docId !== undefined && { docId }),
  });
  if (!result.success)
    throw new Error(
      "文档参数有误，" +
        result.error.issues
          .slice(0, 4)
          .map((item) => item.path.join(".") + " " + item.message)
          .join("，"),
    );
  return result.data;
}

/** 文档内容、结构、数据和回执共用一个按需工具。 */
export const docFeature: Feature = {
  tools: (ctx) => [
    {
      name: "doc",
      description:
        "报告、架构图、看板默认用 Minibot Doc，先读 references/doc.md。create 后用 deliver 发在线卡片，patch 局部更新，publish 固定版本。只要报告文件用 export（传 document 或 docId，默认 .mdoc）。receipt 回写业务回执。",
      parameters: workspaceIsolationAvailable()
        ? parameters
        : {
            ...parameters,
            properties: {
              op: parameters.properties.op,
              docId: parameters.properties.docId,
              args: parameters.properties.args,
            },
          },
      execute: async (input, signal, toolCallId) =>
        (await ctx.call("doc", await collect(ctx.job.bot.id, input, signal, toolCallId), signal))
          .content,
    },
  ],
};
