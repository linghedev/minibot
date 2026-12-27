/**
 * Bot 经 runner 提交经过协议校验的请求。调用者从任务读取；
 * 结果太大时要求缩小读取范围，不截断 JSON 造成模型误读。
 */
import { RESULT_TEXT_MAX, type DocArgs } from "@minibot/protocol";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";
import type { DocsService } from "./docs.service.ts";

/** 读操作按需分页，写操作只返回摘要和新版本。 */
export function docTool(docs: DocsService) {
  return async (source: CallSource, args: DocArgs) => {
    const result = JSON.stringify(await docs.execute(source.botId, args, source.jobId));
    if (result.length > RESULT_TEXT_MAX)
      throw new AppError("too-large", "文档结果过长，请指定节点、列或更小的 limit");
    return result;
  };
}
