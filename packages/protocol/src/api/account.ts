/**
 * 账号：成员、登录状态、注册和登录的请求体、邀请、改密码和重置密码。
 * 请求体写成 zod schema：server 收到时用它校验（报的就是这里写的中文原因），网页的表单也可以用它。
 * 邮箱是否已经注册、密码对不对、链接还能不能用，要查库才知道，不在这里，由 server 判断。
 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 恢复时间是毫秒时间戳，省略时要手动恢复。 */
export const availabilitySchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("available") }),
  z.strictObject({
    status: z.enum(["busy", "leave"]),
    note: z
      .string()
      .trim()
      .max(100, "说明最多写 100 个字符")
      .regex(/^[^\r\n]*$/, "说明只能写一行")
      .optional(),
    until: z
      .number()
      .int()
      .max(8640000000000000)
      .refine((t) => t > Date.now(), "预计恢复时间要晚于现在")
      .optional(),
  }),
]);

/** 只有忙碌和请假会保存说明及恢复时间。 */
export type Availability = z.infer<typeof availabilitySchema>;

/** 成员列表省略可联系状态，登录和重置链接不带状态。 */
export type Member = {
  id: string;
  name: string;
  email: string;
  availability?: Exclude<Availability, { status: "available" }>;
};

/**
 * `GET /api/session` 的响应，三种情况：`setup` 是还没有任何账号，网页进首次访问流程（PRD D-4）；
 * `signedOut` 是没登录；`signedIn` 是已登录，带当前成员。
 */
export type SessionState =
  | { state: "setup" }
  | { state: "signedOut" }
  | { state: "signedIn"; member: Member };

/** 登录成功后的响应：`SessionState` 里已登录的那一种。 */
export type SignedIn = Extract<SessionState, { state: "signedIn" }>;

/** 新密码（注册、改密码、重置）最少几个字符。网页在输入框下面的提示里也写这个数。 */
export const PASSWORD_MIN_LENGTH = 8;

// 密码不去掉首尾空白，最多 200 个字符。登录时填的只要不是空的。
const newPassword = (label: string) =>
  textField(label, { min: PASSWORD_MIN_LENGTH, max: 200, trim: false });

/**
 * 建账号时填的内容，创建第一个账号和用邀请注册都用它：名称 1～40 个字符，邮箱最多 254 个字符、要有 `@`，密码 8～200 个字符。
 * 名称和邮箱去掉首尾空白，密码原样。邮箱是否已经注册过由 server 判断。字段按这里的先后检查，报第一个不合格的字段的原因。
 */
export const accountBodySchema = z.object({
  name: textField("名称", { max: 40 }),
  email: textField("邮箱", { max: 254 }).refine(
    (email) => /^[^\s@]+@[^\s@]+$/.test(email),
    "邮箱的格式不对",
  ),
  password: newPassword("密码"),
});

/** 建账号时填的内容，见 `accountBodySchema`。 */
export type AccountBody = z.infer<typeof accountBodySchema>;

/** `POST /api/login` 的请求体：邮箱最多 254 个字符（去掉首尾空白），密码最多 200 个字符（原样）。 */
export const loginBodySchema = z.object({
  email: textField("邮箱", { max: 254 }),
  password: textField("密码", { max: 200, trim: false }),
});

/** `POST /api/login` 的请求体，见 `loginBodySchema`。 */
export type LoginBody = z.infer<typeof loginBodySchema>;

/**
 * 新生成的邀请。链接是 `<网页地址>/invite/<token>`，由网页自己拼。`token` 只在这一次返回，server 不存原文；
 * 一条邀请只能注册一个账号，到 `expiresAt` 之后失效。
 */
export type Invite = { token: string; expiresAt: number };

/** 一条邀请是否还能用。不能用时 `reason` 是可以直接显示的原因（不存在、已经用过、过期）。 */
export type InviteStatus = { valid: true; expiresAt: number } | { valid: false; reason: string };

/**
 * `POST /api/password` 的请求体：现在的密码（最多 200 个字符）和新密码（规则和注册时一样，8～200 个字符），都不去掉首尾空白。
 * 现在的密码对不对由 server 判断。
 */
export const changePasswordBodySchema = z.object({
  current: textField("现在的密码", { max: 200, trim: false }),
  password: newPassword("新密码"),
});

/** `POST /api/password` 的请求体，见 `changePasswordBodySchema`。 */
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>;

/**
 * 新生成的重置链接（找回密码）。链接是 `<网页地址>/reset/<token>`，由网页自己拼。`token` 只在这一次返回，server 不存原文；
 * 一条只能用一次，到 `expiresAt`（生成后 24 小时）之后失效；给同一个成员再生成一条时，之前没用过的作废。
 */
export type PasswordReset = { token: string; expiresAt: number };

/**
 * 一条重置链接是否还能用。能用时带上是给哪个成员重置的；不能用时 `reason` 是可以直接显示的原因
 * （不存在、已经用过、过期、被新生成的作废了）。
 */
export type ResetStatus =
  | { valid: true; expiresAt: number; member: Member }
  | { valid: false; reason: string };

/** `POST /api/resets/:token/accept` 的请求体：新密码，8～200 个字符，不去掉首尾空白。 */
export const resetPasswordBodySchema = z.object({ password: newPassword("新密码") });

/** `POST /api/resets/:token/accept` 的请求体，见 `resetPasswordBodySchema`。 */
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;
