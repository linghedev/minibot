/**
 * 只读 pi 当前模型目录中的基础单价，不查凭证或发模型请求。历史任务没有逐次请求的长度和缓存时长，
 * 不能把整个统计期当成一次请求去套用阶梯价。
 */
import type { ModelCostRates } from "@earendil-works/pi-ai";
import type { Models } from "./llm.ts";

/** 四项基础单价，单位是美元每百万 token。 */
export type TokenRates = ModelCostRates;

/** 只按执行时保存的完整模型编号查目录，找不到时不猜测提供方或改用当前默认模型。 */
export function catalogRates(models: Models, ref: string): TokenRates | undefined {
  const slash = ref.indexOf("/");
  if (slash < 1 || slash === ref.length - 1) return;
  const cost = models.getModel(ref.slice(0, slash), ref.slice(slash + 1))?.cost;
  if (!cost) return;
  const { input, output, cacheRead, cacheWrite } = cost;
  return { input, output, cacheRead, cacheWrite };
}
