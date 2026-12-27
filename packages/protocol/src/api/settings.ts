/**
 * 全团队的设置：默认模型、默认时区、网页服务、server 地址和旧密钥的配置状态。
 * 修改的请求体写成 zod schema，server 收到时用它校验。要看 server 的模型目录和时区数据才能判断的
 * （模型接入了没有、时区名存不存在）不在这里，由 server 判断。
 */
import { z } from "zod";
import { type WebSettings, webSettingsSchema } from "./web-tools.ts";
import { modelRef } from "./fields.ts";

/**
 * 全团队的设置。`defaultModel` 是 `provider/id`，还没选时没有；`timezone` 是 IANA 时区名，例行任务没写时区时用它。
 * 只读字段 `serverUrl` 不带结尾的 `/`。不返回任何加入密钥、配对码或计算机凭证。
 */
export type Settings = {
  /** 未设置时沿用 defaultWebSettings。只返回提供方信息，不返回 API 密钥。 */
  web?: WebSettings;
  defaultModel?: string;
  timezone: string;
  serverUrl: string;
  /**
   * 加入密钥来自环境变量 `MINIBOT_JOIN_KEY`（盖过了数据库里的那一把）时为 `true`，这时网页上不能更换；不是时没有这个字段。
   */
  joinKeyFromEnv?: true;
};

const TIMEZONE_ERROR = "时区要写 IANA 时区名，例如 Asia/Shanghai";

/**
 * `PATCH /api/settings` 的请求体，只写要改的字段；没列出的字段（`joinKey`、`serverUrl` 这些只读的）去掉。
 * `defaultModel` 要写成 `provider/id`，不能写 `null`：选了之后只能换，不能清空。`timezone` 去掉首尾空白，
 * 它是不是 server 认识的 IANA 时区名由 server 判断，不是时报的也是这里的那句话。字段按这里的先后检查。
 */
export const updateSettingsBodySchema = z.object({
  defaultModel: modelRef.optional(),
  web: webSettingsSchema.optional(),
  timezone: z.string({ error: TIMEZONE_ERROR }).trim().optional(),
});

/** `PATCH /api/settings` 的请求体，见 `updateSettingsBodySchema`。 */
export type UpdateSettingsBody = z.infer<typeof updateSettingsBodySchema>;
