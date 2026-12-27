/**
 * 局域网里的 HTTP 页面也需要生成提交键。浏览器只在安全上下文开放 randomUUID，
 * getRandomValues 在这两种连接中都能取得随机数。
 */

/** 生成 128 位随机标识，用于新副本和一次业务请求。 */
export function randomKey() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
