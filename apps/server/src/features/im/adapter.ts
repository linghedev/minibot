/**
 * 平台适配器的共同约定。事件处理完成才能确认收件，网络错误不能带上游地址或原响应进入日志。
 */
import type { ImCredentials } from "@minibot/protocol/api";

/** 平台只交付明确指向本 Bot 的消息。 */
export type Incoming = {
  sender: string;
  peer: string;
  group: boolean;
  name: string;
  thread: string;
  topic?: string;
  externalId: string;
  text: string;
  quote?: string;
  media?: { key: string; name: string; image: boolean }[];
};
/** replyTo 锚定外部消息，edit 替换本次任务已有的进度。 */
export type Outgoing = {
  peer: string;
  thread: string;
  text: string;
  key: string;
  replyTo?: string;
  edit?: string;
  progress?: boolean;
  file?: { name: string; body: Blob };
};
/** Telegram 在整批事件落库后更新游标，飞书由 SDK 逐条确认。 */
export type Receiver = {
  signal: AbortSignal;
  cursor: string | null;
  receive: (event: Incoming) => Promise<void>;
  stop?: (id: string, sender: string, peer: string, messageId: string) => Promise<boolean>;
  advance: (cursor: string) => Promise<void>;
  state: (ready: boolean, reason?: string) => void;
};
/** 一个实例对应一个已验证的平台账号。 */
export type Adapter = {
  identity: string;
  name: string;
  url?: string;
  listen: (receiver: Receiver) => Promise<void>;
  send: (out: Outgoing) => Promise<string>;
  download: (key: string, externalId: string, image: boolean) => Promise<Response>;
  hook?: (request: Request) => Promise<Response>;
  groupName?: (peer: string) => Promise<string>;
};
/** 连接工厂也用于测试时替换平台，不替换收件、权限和派发。 */
export type Connect = (credentials: ImCredentials, botId: string) => Promise<Adapter>;
/** 明确未发送才可以自动重试。其余异常按结果不明处理。 */
export class Rejected extends Error {
  retryAfter: number;
  constructor(message: string, retryAfter = 0) {
    super(message);
    this.retryAfter = retryAfter;
  }
}
/** 合并停用信号和单次请求的超时，拒绝重定向到其他主机。 */
export async function request(url: string, init: RequestInit = {}, timeout = 15000) {
  const deadline = AbortSignal.timeout(timeout);
  return fetch(url, {
    ...init,
    redirect: "error",
    signal: init.signal ? AbortSignal.any([deadline, init.signal]) : deadline,
  });
}
/** 只将可显示的单行名称交给网页和提示词。 */
export function label(text: string) {
  return text
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, 100);
}
