/** Bot 创建应用与成员修改应用资料共用的字段约束。 */
import { z } from "zod";

/** 运行环境的稳定标识，服务端还会检查当前部署能否使用。 */
export const appBackend = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, "请选择运行环境");

/** 地址只占一个 DNS 标签，不接受路径和通配符。 */
const appSlug = z
  .string()
  .trim()
  .regex(
    /^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])?$/,
    "地址用 1 到 40 个小写字母、数字或连字符，以字母开头，不能以连字符结尾",
  );

/** Bot 可省略地址，由服务端生成后再保存。 */
export const appIdentity = {
  name: z.string().trim().min(1, "请填写应用名称").max(60, "应用名称不能超过 60 个字"),
  description: z.string().trim().max(500, "应用说明不能超过 500 个字").optional(),
  slug: appSlug,
  backend: appBackend.optional(),
  access: z.enum(["private", "team"]).optional(),
};
