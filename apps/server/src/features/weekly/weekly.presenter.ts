/** 历史列表和周报正文使用同一种时间格式。 */

/** 转成网页使用的毫秒时间戳，同时保留可选的正文。 */
export function presentWeekly<T extends { createdAt: Date }>({ createdAt, ...rest }: T) {
  return { ...rest, createdAt: createdAt.getTime() };
}
