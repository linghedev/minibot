/**
 * 文档工具只负责收集模型参数与小型 JSON 文件，不在 runner 保管文档当前状态。
 * 发送前按协议检查，避免无效的 call 被丢弃后一直等到超时。
 */
import { readFile, stat } from "node:fs/promises";
import { docArgsSchema } from "@minibot/protocol";
import { resolvePath } from "#tools/shared.ts";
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

async function collect(input: Record<string, unknown>) {
  const { op, docId, path } = input;
  const extraKeys = Object.keys(input).filter(
    (key) => !["op", "docId", "path", "args"].includes(key),
  );
  if (extraKeys.length) throw new Error(`请把 ${extraKeys.join("、")} 放在 args 内`);
  let extra = input.args;
  if (path !== undefined) {
    if (typeof path !== "string" || !path.trim() || extra !== undefined)
      throw new Error("请提供 args 或 JSON 文件路径 path，二选一");
    const file = resolvePath(path);
    const info = await stat(file);
    if (!info.isFile() || info.size > 1_000_000) throw new Error("请提供不超过 1 MB 的 JSON 文件");
    extra = JSON.parse(await readFile(file, "utf8"));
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
        "创建和局部维护 Minibot Doc 在线交互文档、架构图、看板与团队数据。按需读 references/doc.md。deliver 交付在线卡片，publish 固定报告，receipt 回写业务回执。普通文件用 deliver 工具。",
      parameters,
      execute: async (input, signal) =>
        (await ctx.call("doc", await collect(input), signal)).content,
    },
  ],
};
