/** 团队可以添加多组搜索和网页获取服务。配置按编号引用提供方，修改名称不影响选择。 */
import { z } from "zod";
import { webUrlSchema } from "#common/web-url.ts";

/** 默认地址也用于网页的新建表单。自建服务可带路径前缀，具体接口路径由服务端追加。 */
export const webProviderTypes = {
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1/tools", fetch: true },
  tavily: { name: "Tavily", baseUrl: "https://api.tavily.com", fetch: true },
  exa: { name: "Exa", baseUrl: "https://api.exa.ai", fetch: true },
  searxng: { name: "SearXNG", baseUrl: "", fetch: false },
} as const;

/** 不提交密钥表示沿用原值。切换服务类型或地址时不能沿用。 */
export const webProviderSchema = z.object({
  id: z.uuid(),
  name: z
    .string()
    .trim()
    .min(1, "请填写提供方名称")
    .max(60, "名称不能超过 60 个字符")
    .regex(/^[^\p{Cc}]+$/u, "名称不能包含控制字符"),
  kind: z.enum(["deepseek", "tavily", "exa", "searxng"]),
  baseUrl: webUrlSchema
    .refine((value) => !/[?#]/u.test(value), "服务地址不能包含查询参数或片段")
    .transform((value) => value.replace(/\/+$/u, "")),
  apiKey: z
    .string()
    .trim()
    .max(2048, "API 密钥不能超过 2048 个字符")
    .regex(/^[!-~]+$/u, "请填写有效的 API 密钥")
    .optional(),
});

/** 版本号用于防止两个成员同时保存时丢失配置。auto 按列表顺序选第一项，没有配置时使用内置 Exa。 */
export const webSettingsSchema = z
  .object({
    revision: z.int().nonnegative(),
    search: z.union([z.literal("auto"), z.literal("exa"), z.uuid()]),
    fetch: z.union([z.literal("direct"), z.literal("exa"), z.uuid()]),
    providers: z.array(webProviderSchema).max(32, "最多添加 32 个提供方"),
  })
  .superRefine(({ providers, search, fetch }, ctx) => {
    const ids = new Set(providers.map((p) => p.id));
    if (
      ids.size !== providers.length ||
      new Set(providers.map((p) => p.name.toLowerCase())).size !== providers.length
    )
      ctx.addIssue({ code: "custom", message: "提供方的名称和编号不能重复" });
    if (search !== "auto" && search !== "exa" && !ids.has(search))
      ctx.addIssue({ code: "custom", message: "请选择可用的网页搜索提供方" });
    if (
      fetch !== "direct" &&
      fetch !== "exa" &&
      !providers.some((p) => p.id === fetch && webProviderTypes[p.kind].fetch)
    )
      ctx.addIssue({ code: "custom", message: "请选择可用的网页获取提供方" });
  });

/** 写入时才允许传入密钥。 */
export type WebSettingsInput = z.infer<typeof webSettingsSchema>;

/** 返回给网页的配置。SearXNG 无需密钥，其他提供方的密钥仅供服务端请求时使用。 */
export type WebSettings = Omit<WebSettingsInput, "providers"> & {
  providers: Omit<WebSettingsInput["providers"][number], "apiKey">[];
};

/** 尚未修改过设置的团队直接使用这一组选择。 */
export const defaultWebSettings: WebSettings = {
  revision: 0,
  search: "auto",
  fetch: "direct",
  providers: [],
};
