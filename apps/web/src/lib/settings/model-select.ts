/**
 * 下拉选模型时按名称筛选和分组（PRD M-3、N-4）：只列已接入的 provider 的模型；当前值不在其中时照样列出并标明用不了；
 * 给 Bot 选模型时多一项「默认（xxx）」。纯函数，给 `components/models/model-select.tsx` 用。
 */
import type { Provider } from "@minibot/protocol/api";
import { modelAvailable } from "./providers.ts";

/** 代表「用默认模型」的哨兵值，不是真的模型名。 */
export const DEFAULT_VALUE = "__default";

/** 下拉框顶部不属于任何 provider 的选项：用默认模型，或当前已经用不了的模型。 */
type ExtraModelOption = { value: string; label: string };

/** 「用默认模型」那一项的文字：括号里是团队当前的默认模型，还没选时写去哪儿选。 */
export function defaultModelLabel(defaultModel: string | undefined): string {
  return `默认（${defaultModel ?? "还没有选，在「设置」里选"}）`;
}

/** 已接入的 provider 和它的模型；模型名是 `provider/id` 的形式。 */
type ModelGroup = { providerId: string; providerName: string; models: string[] };

/** 筛选后的下拉内容：顶部选项排在所有分组之前。 */
type ModelMenu = { extras: ExtraModelOption[]; groups: ModelGroup[] };

/**
 * 按输入的文字生成下拉内容：名称或 id 里带这段文字的 provider 列出它的全部模型，否则只列出名称里带这段文字的模型。
 * 不区分大小写，忽略首尾空白和空格。当前值所在 provider 没接入时，它作为「用不了」的选项排在顶部。
 * 当前值是 `undefined` 而 `withDefault` 为真时，顶部有「默认（xxx）」一项，`value` 是 `DEFAULT_VALUE`。
 */
export function modelMenu(
  providers: readonly Provider[],
  {
    value,
    withDefault,
    defaultModel,
    query,
  }: {
    value: string | undefined;
    withDefault: boolean;
    defaultModel?: string | undefined;
    query: string;
  },
): ModelMenu {
  const wanted = query.trim().toLowerCase().replaceAll(" ", "");
  const match = (text: string) => text.toLowerCase().replaceAll(" ", "").includes(wanted);
  const extras: ExtraModelOption[] = [];
  if (withDefault) {
    const label = defaultModelLabel(defaultModel);
    if (!wanted || match(label)) extras.push({ value: DEFAULT_VALUE, label });
  }
  if (value !== undefined && !modelAvailable(providers, value)) {
    const label = `${value}（没有接入，现在用不了）`;
    if (!wanted || match(label) || match(value)) extras.push({ value, label });
  }
  const groups: ModelGroup[] = [];
  for (const provider of providers) {
    if (!provider.connected) continue;
    const providerMatches = !wanted || match(provider.name) || match(provider.id);
    const models =
      wanted && !providerMatches
        ? provider.models.filter((model) => match(model))
        : provider.models;
    if (models.length > 0)
      groups.push({ providerId: provider.id, providerName: provider.name, models });
  }
  return { extras, groups };
}
