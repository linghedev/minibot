/**
 * 工作环境只向明确指定的站点发送机器凭证。主机 Runner 可直连 Server 实际绑定的本机地址，
 * 额外工作环境只接受 HTTPS，或仅供同机使用的回环地址。错误提示不回显可能包含凭证的原值。
 */
import { networkInterfaces } from "node:os";
import { isIP } from "node:net";

/** 规范化 Server 根地址。拒绝含账号、子路径、代理转发的本地明文连接和未校验证书的远程连接。 */
export function workspaceServerUrl(input: string, host: boolean): string {
  const url = URL.parse(input);
  if (
    !url ||
    !/^https?:\/\/[^/?#@\\]+\/?$/.test(input) ||
    /[\s\p{Cc}\p{Cf}\\]/u.test(input) ||
    url.username ||
    url.password ||
    url.pathname !== "/"
  )
    throw new Error("--server 要填写站点根地址，不含账号、路径、查询或片段。");
  if (url.protocol === "https:" && !host) {
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      throw new Error("工作环境必须验证 Server 的 TLS 证书。");
    return url.origin;
  }
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  const address = url.hostname.replace(/^\[|\]$/g, "");
  const loopback = address === "127.0.0.1" || address === "::1";
  const local =
    host &&
    isIP(address) &&
    Object.values(networkInterfaces()).some((entries) =>
      entries?.some((entry) => entry.address === address),
    );
  if (url.protocol !== "http:" || (!loopback && !local))
    throw new Error("远程工作环境需要 HTTPS。本机调试可用 http://127.0.0.1 或 http://[::1]。");
  if (
    process.env.NODE_USE_ENV_PROXY === "1" ||
    process.execArgv.includes("--use-env-proxy") ||
    process.env.NODE_OPTIONS?.includes("--use-env-proxy")
  )
    throw new Error("本机工作环境需要直连 Server，请关闭 Node 环境代理。");
  return url.origin;
}
