/**
 * Bot 的思考强度。runner 的任务（`job.thinking`）和网页的接口（`Bot.thinking`、`UpdateBotBody.thinking`）都用它。
 */
import { z } from "zod";

/**
 * Bot 的思考强度：模型默认、低、中、高，对应 pi 的 `ThinkingLevel` 的 `off`、`low`、`medium`、`high`（pi 另有的 `minimal`、`xhigh` 不用）。
 * `off` 只是不带思考参数，模型按自己的默认来：有的模型（如 opencode-go 的 deepseek-v4.1-flash）不带参数也会思考。
 */
export const THINKING_LEVELS = ["off", "low", "medium", "high"] as const;

/** `THINKING_LEVELS` 里的一档。别的字符串（包括 pi 的 `minimal`、`xhigh`）和非字符串都不通过。 */
export const thinkingSchema = z.enum(THINKING_LEVELS);

/** `THINKING_LEVELS` 里的一档。 */
export type Thinking = z.infer<typeof thinkingSchema>;

/** 新建 Bot 时使用。任务里省略 `thinking` 表示不指定强度，不能用这个值补齐。 */
export const DEFAULT_BOT_THINKING = "high" satisfies Thinking;

/** 是不是 `THINKING_LEVELS` 里的一档。别的字符串（包括 pi 的 `minimal`、`xhigh`）和非字符串都不算。 */
export function isThinking(value: unknown): value is Thinking {
  return thinkingSchema.safeParse(value).success;
}
