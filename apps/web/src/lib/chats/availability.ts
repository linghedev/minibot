/** 对话只拦住已确定无法处理的请求。模型列表未知时由 server 判断，执行中的插话沿用任务原来的模型。 */
import type { Bot, Provider } from "@minibot/protocol/api";
import { modelAvailable } from "#lib/settings/providers.ts";

/** 返回没有默认模型或选定的模型已不可用的 Bot。 */
export function unavailableModels(
  bots: readonly Bot[],
  providers: readonly Provider[],
  defaultModel: string | undefined,
) {
  return new Set(
    bots
      .filter((bot) => {
        const model = bot.model ?? defaultModel;
        return !model || !modelAvailable(providers, model);
      })
      .map((bot) => bot.id),
  );
}
