/**
 * 服务端一次性短文本判断的模型入口。只接受文字，不注册工具、不接续会话，不向其它模块暴露 pi 的模型或凭证。
 * 调用方负责限时和校验输出。上游报告了用量时，即便回答被截断或失败也要计入。
 */
import type { Models } from "./llm.ts";

/** 四项用量互不包含。没有收到提供方报告时不推测消耗。 */
export type TextUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** 每次只发一个问题。凭证缺失、截断或失败时没有可用正文。 */
export type ShortText = (request: {
  modelRef: string;
  instruction: string;
  text: string;
  signal: AbortSignal;
}) => Promise<{ text?: string; usage?: TextUsage }>;

/** 用服务端已接入的模型创建独立请求，避免接话判断继承某个 Bot 的提示词、工具和缓存。 */
export function createShortText(models: Models, maxTokens = 256): ShortText {
  return async ({ modelRef, instruction, text, signal }) => {
    const slash = modelRef.indexOf("/");
    if (slash < 1) return {};
    const model = models.getModel(modelRef.slice(0, slash), modelRef.slice(slash + 1));
    if (!model || !(await models.checkAuth(model.provider)) || signal.aborted) return {};
    const stream = models.streamSimple(
      model,
      {
        systemPrompt: instruction,
        messages: [{ role: "user", content: text, timestamp: Date.now() }],
      },
      {
        signal,
        maxRetries: 0,
        maxTokens: Math.min(model.maxTokens, maxTokens),
        disableContinuation: true,
        cacheRetention: "none",
      },
    );
    for await (const event of stream) {
      if (event.type !== "done" && event.type !== "error") continue;
      const { input, output, cacheRead, cacheWrite } = (
        event.type === "done" ? event.message : event.error
      ).usage;
      const usage = { input, output, cacheRead, cacheWrite };
      if (event.type === "error" || event.message.stopReason !== "stop") return { usage };
      return {
        usage,
        text: event.message.content.map((item) => (item.type === "text" ? item.text : "")).join(""),
      };
    }
    return {};
  };
}
