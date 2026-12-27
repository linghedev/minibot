/**
 * 模型的 provider：pi 支持哪些、server 上接入了哪些，以及在网页里接入时一步一步的提问（PRD M-5、M-6）。
 * 接入过程中的回答经 `/ws` 发，类型在 `ws.ts`。发起接入的请求体写成 zod schema，server 收到时用它校验。
 */
import { z } from "zod";

const AUTH_METHODS = ["apiKey", "oauth"] as const;

/** 接入一个 provider 的方式：填 API key，或用账号登录。 */
export type AuthMethod = (typeof AUTH_METHODS)[number];

/** pi 支持的一个模型 provider，以及 server 上有没有它的凭证。 */
export type Provider = {
  id: string;
  name: string;
  connected: boolean;
  /** 当前接入方式。server 表示使用服务器上的配置，网页不能退出。未接入时没有这个字段。 */
  source?: AuthMethod | "server";
  /** 能用哪几种方式接入。 */
  auth: AuthMethod[];
  /** 接入后可选的模型，`provider/id` 的形式。 */
  models: string[];
  /** `models` 里支持思考的那些（pi 模型目录里 `reasoning` 为真），同样是 `provider/id`。 */
  thinkingModels: string[];
};

/**
 * 网页里接入模型时的一步（PRD M-5、M-6）。server 把 pi 登录过程中的提问和通知转成这几种，经 `/ws` 发给网页；
 * 网页按顺序显示，一次只显示最新的一步。`choose`、`prompt`、`select` 和 `pasteBack` 为真的 `open-url` 要用户回答
 * （`LoginAnswer`），其余的只是显示。`done` 和 `error` 是最后一步，之后这次接入不再有事件；出错后重试要重新发起。
 */
export type LoginStep =
  /** 选接入方式，回答 `options` 里的某个 `id`。发起时没指定方式、而这个 provider 有多种时才有这一步。 */
  | { kind: "choose"; options: { id: AuthMethod; label: string; hint: string }[] }
  /** 填一段文字，`secret` 为真时是密钥（输入框不显示明文）。API key 就是这样的一步。 */
  | { kind: "prompt"; message: string; secret: boolean; placeholder?: string }
  /** 从几项里选一项，回答选中的那一项的原文。 */
  | { kind: "select"; message: string; options: string[] }
  /** 打开授权链接；`pasteBack` 为真时，授权后浏览器跳到的 localhost 地址要粘贴回来作为回答。 */
  | { kind: "open-url"; message: string; url: string; pasteBack: boolean }
  | { kind: "device-code"; url: string; code: string }
  | { kind: "waiting"; message: string }
  | { kind: "done"; message: string }
  | { kind: "error"; message: string };

const LOGIN_ID_ERROR = "请求体里要有 loginId";

/**
 * `POST /api/providers/:id/login` 的请求体。`loginId` 由网页生成（一个随机的 UUID；不经 HTTPS 也不在 localhost 打开时浏览器没有 `crypto.randomUUID`，要用 `crypto.getRandomValues` 拼），之后 `/ws` 上这次接入的事件
 * 和回答都带着它；由网页生成是为了在收到第一条事件之前就知道它。`method` 不写、而 provider 有多种接入方式时，第一步是 `choose`。
 * `loginId` 不能是空白，最多 100 个字符（和 `/ws` 消息里 `loginId` 的上限一样），原样使用、不去掉首尾空白。
 * 有没有这个 provider、它支不支持这种方式，由 server 判断。字段按这里的先后检查。
 */
export const startLoginBodySchema = z.object({
  loginId: z
    .string({ error: LOGIN_ID_ERROR })
    .refine((id) => id.trim() !== "" && id.length <= 100, LOGIN_ID_ERROR),
  method: z.enum(AUTH_METHODS, { error: "method 只能是 apiKey 或 oauth" }).optional(),
});

/** `POST /api/providers/:id/login` 的请求体，见 `startLoginBodySchema`。 */
export type StartLoginBody = z.infer<typeof startLoginBodySchema>;
