/**
 * 文档包不认识宿主的身份和错误类型。只在调用纯计算时翻译格式错误，
 * 防止数据库或基础设施的异常原文暴露给访问者。
 */
import { canonical, DocConflict, type Delta } from "@minibot/doc";
import type { DocAccess } from "@minibot/protocol";
import { AppError } from "#core/errors.ts";
import { hashToken } from "#features/account/passwords.ts";
import type { DocumentRecord } from "./docs.repository.ts";

/** 用规范化 JSON 计算请求摘要，不依赖字段顺序。 */
export const digest = (value: unknown) => hashToken(canonical(value));

/** 编译和规划的错误可由 Bot 根据提示自行纠正。 */
export function validate<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof DocConflict)
      throw new AppError("conflict", canonical({ conflict: error.current }));
    throw new AppError(
      "invalid",
      error instanceof Error ? error.message.slice(0, 3000) : "文档格式有误",
    );
  }
}

/** 限制对象尺寸，防止一次读取或推送无界正文。 */
export function bound(value: unknown, max = 8_000_000) {
  if (Buffer.byteLength(JSON.stringify(value)) > max)
    throw new AppError("too-large", "文档内容过大，请拆分数据集或分批提交");
}

/** 回收站内的文档只能由管理入口恢复或彻底删除。 */
export function active(doc: DocumentRecord) {
  if (doc.trashedAt) throw new AppError("gone", "文档已在回收站，恢复后才能继续操作");
}

/** 只有明确设置了白名单才限制团队 Bot。 */
export function canWrite(access: DocAccess, botId: string) {
  if (access.writers && !access.writers.includes(botId))
    throw new AppError(
      "invalid",
      botId.startsWith("member-") ? "写入权限受限，请联系有权限的 Bot 还原" : "此 Bot 没有写入权限",
    );
}

/** 数据源独立限制更新类型和可写列，不能借另一份文档绕过。 */
export function canEditRows(
  access: DocAccess,
  botId: string,
  rows: Delta["rows"][string],
  before: Delta["rows"][string],
) {
  canWrite(access, botId);
  const fields = access.fields?.[botId];
  for (const [id, row] of Object.entries(rows)) {
    const old = before[id];
    if (access[!row ? "remove" : old ? "update" : "insert"] === false)
      throw new AppError("invalid", "数据集没有开放这类操作");
    if (
      fields &&
      Object.keys({ ...old?.values, ...row?.values }).some(
        (k) => !fields.includes(k) && old?.values[k] !== row?.values[k],
      )
    )
      throw new AppError("invalid", "修改了未开放的数据列");
  }
}

/** 只开放部分字段或操作时，受限的写入方不能自行移除限制或替换数据集。 */
export function canManageData(access: DocAccess, botId: string) {
  canWrite(access, botId);
  if (
    access.fields?.[botId] ||
    access.insert === false ||
    access.update === false ||
    access.remove === false
  )
    throw new AppError("invalid", "此 Bot 仅有部分数据写入权限，请由团队成员修改限制");
}
