/**
 * Server 通过 HTTPS 调用 MCP 服务。域名由系统解析，可指向本机或内网，证书按原地址校验。
 */
import https from "node:https";
import type { IncomingMessage } from "node:http";

/** 请求的地址受限时抛出，由客户端转换成无需自动重试的设置错误。 */
export class McpNetworkPolicyError extends Error {}

/** 检查协议和地址中的凭证。失败时的原因可直接展示，不回显地址。 */
export function checkTarget(target: URL): void {
  if (target.protocol !== "https:")
    throw new McpNetworkPolicyError("远程 MCP 连接只支持 HTTPS，HTTP 连接已禁用");
  if (target.username || target.password)
    throw new McpNetworkPolicyError("MCP 地址不能包含用户名或密码，请使用请求头凭证");
}

/** 发出一次 HTTPS 请求。不复用连接或跟随重定向，取消信号同时约束连接和响应体。 */
export function requestRemote(
  target: URL,
  method: "POST" | "DELETE",
  headers: Record<string, string>,
  signal: AbortSignal,
  body?: string,
): Promise<IncomingMessage> {
  checkTarget(target);
  return new Promise((resolve, reject) => {
    const request = https.request(
      target,
      {
        method,
        headers,
        signal,
        agent: false,
        rejectUnauthorized: true,
      },
      resolve,
    );
    request.on("error", reject);
    request.end(body);
  });
}
