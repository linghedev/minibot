/** 任务、机器和 Bot 的身份由 hub 验证。只把可用的会话名与内部编号提供给模型。 */
import type { CallHandlers } from "#core/hub/hub.ts";
import type { ImService } from "./im.service.ts";

/** 只确认入队，最终结果由网页展示。 */
export function imTool(service: ImService): NonNullable<CallHandlers["im"]> {
  return async (source, args) => {
    const targets = await service.outbound(source.jobId, source.botId, source.callId, args);
    if (targets === "pending") return "已进入待确认，尚未发送，请勿重复提交。";
    return targets ? JSON.stringify(targets) : "已加入发送队列，请到网页查看送达状态。";
  };
}
