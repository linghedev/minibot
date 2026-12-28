/** 任务、机器和 Bot 的身份由 hub 验证。只把可用的会话名与内部编号提供给模型。 */
import type { CallHandlers } from "#core/hub/hub.ts";
import type { ImService } from "./im.service.ts";

/** 草稿编号只写入对应的工具步骤，模型不能代成员确认。直接发送仅确认入队。 */
export function imTool(service: ImService): NonNullable<CallHandlers["im"]> {
  return async (source, args) => {
    const result = await service.outbound(source.jobId, source.botId, source.callId, args);
    if (!result) return "已加入发送队列，请到网页查看送达状态。";
    if (Array.isArray(result)) return JSON.stringify(result);
    return {
      content: "已在原对话生成外发草稿，尚未发送。等成员在卡片上确认，不要再调用 send。",
      imDraft: result,
    };
  };
}
