/** 主动外发只投递一条文字。Bot 起草、直接发送和成员编辑共用相同的长度及字符限制。 */
import { z } from "zod";

/** 去掉首尾空白后保存，预览和实际发送使用同一份正文。 */
export const imTextSchema = z
  .string()
  .trim()
  .min(1, "请填写消息正文")
  .max(1900, "消息最多 1900 个字")
  .refine((s) => !s.includes("\0"), "消息含无效字符");
