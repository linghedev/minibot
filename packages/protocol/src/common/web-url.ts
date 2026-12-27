/** 网页工具和提供方使用 HTTP(S)，允许工作环境本机、内网地址和自定义端口。 */
import { z } from "zod";

/** 不接受 URL 内嵌凭证。查询参数保留，片段不会随 HTTP 请求发送。 */
export const webUrlSchema = z
  .string()
  .max(2048, "网址不能超过 2048 个字符")
  .refine((raw) => {
    if (!/^https?:\/\/[^/@?#]+(?:[/?#]|$)/iu.test(raw) || /[\s\\\p{Cc}]/u.test(raw)) return false;
    const url = URL.parse(raw);
    return url && !url.username && !url.password && url.port !== "0";
  }, "请填写不含账号密码的 HTTP 或 HTTPS 网址");
