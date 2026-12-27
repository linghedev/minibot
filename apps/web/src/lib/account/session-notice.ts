/** 同源标签页之间同步登录变化。广播只通知重新核对会话，消息不含成员信息和凭证。 */
const CHANNEL = "minibot.account";

/** 登录或登出完成后通知同源的其他标签页。 */
export function announceSessionChange(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  // BroadcastChannel 只向同源标签页发消息，接口没有 targetOrigin 参数。
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  channel.postMessage("changed");
  channel.close();
}

/** 监听其他标签页的登录和登出。返回关闭频道的函数。 */
export function watchSessionChanges(onChange: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  const channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener("message", ({ data }) => {
    if (data === "changed") onChange();
  });
  return () => channel.close();
}
