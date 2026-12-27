/**
 * 模型 provider 列表的排序和筛选（PRD M-5）。pi 列出的 provider 有四十多个，设置页和首次访问都要让人快速找到要接入的那一个。
 * 列表只使用 server 返回的提供方和模型。凭证来源和可选接入方式分别显示。
 */
import type { Bot, Provider } from "@minibot/protocol/api";

// 只从固定目录选本地图片。地区版沿用产品标识，自建提供方的 id 不参与拼接地址。
const logos = new Map([
  ["amazon-bedrock", "aws"],
  ["ant-ling", "ant-ling"],
  ["anthropic", "anthropic"],
  ["azure", "azure"],
  ["baseten", "baseten"],
  ["cerebras", "cerebras"],
  ["cloudflare-ai-gateway", "cloudflare"],
  ["cloudflare-workers-ai", "cloudflare"],
  ["deepseek", "deepseek"],
  ["fireworks", "fireworks"],
  ["github-copilot", "github-copilot"],
  ["google", "gemini"],
  ["google-ai-ultra", "gemini"],
  ["google-vertex", "google-cloud"],
  ["groq", "groq"],
  ["huggingface", "huggingface"],
  ["kimi-coding", "kimi"],
  ["meta", "meta"],
  ["minimax", "minimax"],
  ["minimax-cn", "minimax"],
  ["mistral", "mistral"],
  ["moonshotai", "moonshot"],
  ["moonshotai-cn", "moonshot"],
  ["nvidia", "nvidia"],
  ["openai", "openai"],
  ["openai-codex", "openai-codex"],
  ["opencode", "opencode-zen"],
  ["opencode-go", "opencode-go"],
  ["openrouter", "openrouter"],
  ["qwen-token-plan", "qwen"],
  ["qwen-token-plan-cn", "qwen"],
  ["qwen-token-plan-individual", "qwen"],
  ["qwen-token-plan-individual-cn", "qwen"],
  ["radius", "pi"],
  ["together", "together"],
  ["typesafe", "typesafe"],
  ["vercel-ai-gateway", "vercel"],
  ["xai", "xai"],
  ["xiaomi", "xiaomi"],
  ["xiaomi-token-plan-ams", "xiaomi"],
  ["xiaomi-token-plan-cn", "xiaomi"],
  ["xiaomi-token-plan-sgp", "xiaomi"],
  ["zai", "zai"],
  ["zai-coding-cn", "zai"],
]);

/** 按提供方 id 匹配品牌，未收录的服务由界面显示名称缩写。 */
export function providerLogo(id: string): string | undefined {
  const logo = logos.get(id);
  return logo && `/providers/${logo}.png`;
}

/**
 * 已接入的排在前面，其余保持 server 给的顺序（按名称排好的）。
 */
export function sortProviders(providers: readonly Provider[]): Provider[] {
  return providers.toSorted((a, b) => Number(b.connected) - Number(a.connected));
}

/**
 * 按提供方名称、标识或模型名筛选。用户只知道模型名时也能找到提供方。
 */
export function filterProviders(providers: readonly Provider[], query: string): Provider[] {
  const wanted = query.trim().toLowerCase().replaceAll(" ", "");
  if (!wanted) return [...providers];
  const matches = (s: string) => s.toLowerCase().replaceAll(" ", "").includes(wanted);
  return providers.filter((p) => matches(p.name) || matches(p.id) || p.models.some(matches));
}

/** 优先显示用户打开的提供方。它已退出或未指定时，先找默认模型所在的提供方，再找第一个已接入的。 */
export function selectedProvider(
  providers: readonly Provider[],
  requested: string | null,
  defaultModel: string | undefined,
): Provider | undefined {
  const connected = providers.filter((p) => p.connected);
  return (
    connected.find((p) => p.id === requested) ??
    connected.find((p) => defaultModel?.startsWith(`${p.id}/`)) ??
    connected[0]
  );
}

/**
 * 把筛选后的 provider 分成三组：已接入的、可以在网页里接入的、只能在 server 上配置的（没有网页登录方式）。
 * 三组内部都保持 `sortProviders` 的顺序。
 */
export function groupProviders(
  providers: readonly Provider[],
  query = "",
): { connected: Provider[]; available: Provider[]; serverOnly: Provider[] } {
  const shown = filterProviders(sortProviders(providers), query);
  return {
    connected: shown.filter((p) => p.connected),
    available: shown.filter((p) => !p.connected && p.auth.length > 0),
    serverOnly: shown.filter((p) => !p.connected && p.auth.length === 0),
  };
}

/**
 * 某个模型（`provider/id`）现在能不能选：它所属的 provider 已接入，并且列出了这个模型。
 * 选了它的 Bot 在 provider 退出后不会被改掉（PRD M-5），这时界面要说明它现在用不了。
 */
export function modelAvailable(providers: readonly Provider[], model: string): boolean {
  return providers.some((p) => p.connected && p.models.includes(model));
}

/**
 * 某个模型是不是确定不支持思考：server 列出了它（某个已接入的 provider 的 `models` 里有），但它不在 `thinkingModels` 里。
 * 不知道的情况（没有模型、模型没有接入）不算不支持，思考强度照常可以改。
 * @param model `provider/id`；Bot 跟随默认模型、而团队还没选默认模型时是 `undefined`
 */
export function thinkingUnsupported(
  providers: readonly Provider[],
  model: string | undefined,
): boolean {
  if (model === undefined) return false;
  return providers.some(
    (p) => p.connected && p.models.includes(model) && !p.thinkingModels.includes(model),
  );
}

/**
 * 退出 `provider` 会影响到什么（PRD M-5）：默认模型是它的模型时 server 会把默认模型清空；
 * 单独选了它的模型的 Bot 不会被改掉，之后调用不了模型。模型按 `provider/id` 的前缀判断，
 * 不看 `provider.models`：server 上已经没有的模型也算它的。
 * @returns `defaultModel` 是会被清空的默认模型，不会清空时没有；`bots` 是选了它的模型的 Bot，按传入的顺序
 */
export function disconnectImpact(
  provider: Pick<Provider, "id">,
  defaultModel: string | undefined,
  bots: readonly Pick<Bot, "id" | "name" | "model">[],
): { defaultModel?: string; bots: Pick<Bot, "id" | "name">[] } {
  const mine = (model: string | undefined) => Boolean(model?.startsWith(`${provider.id}/`));
  return {
    ...(defaultModel !== undefined && mine(defaultModel) && { defaultModel }),
    bots: bots.filter((b) => mine(b.model)).map(({ id, name }) => ({ id, name })),
  };
}
