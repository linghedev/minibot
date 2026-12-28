/** 将正式版本的数据库时间转换为网页使用的毫秒。 */
import type { Release } from "@minibot/protocol/api";
/** 每一版都保留发布时的署名。 */
export function presentRelease(row: Omit<Release, "createdAt"> & { createdAt: Date }): Release {
  return { ...row, createdAt: row.createdAt.getTime() };
}
