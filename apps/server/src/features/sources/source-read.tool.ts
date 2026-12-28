/** 接收协议已校验的来源参数。对话中的 Bot 身份只能由服务端任务提供。 */
import type { CallArgs } from "@minibot/protocol";
import type { CallSource } from "#core/hub/hub.ts";
import type { SourcesService } from "./sources.service.ts";

/** 返回脱敏后的读取摘录，业务错误交给调用入口统一处理。 */
export function sourceReadTool(sources: SourcesService) {
  return (source: CallSource, args: CallArgs["source_read"]) => sources.read(source, args);
}
