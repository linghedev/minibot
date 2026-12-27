/**
 * Server 发起 MCP 出站请求的网络限制。每个套接字只使用这次查到并核验过的地址，TLS 仍按原主机名验身份。
 */
import dns from "node:dns";
import https from "node:https";
import type { IncomingMessage } from "node:http";
import { BlockList, isIP, type LookupFunction } from "node:net";
import os from "node:os";

const ipv4Blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  ipv4Blocked.addSubnet(address, prefix);

const ipv6Global = new BlockList();
ipv6Global.addSubnet("2000::", 3, "ipv6");
const ipv6Blocked = new BlockList();
for (const [address, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  ipv6Blocked.addSubnet(address, prefix, "ipv6");

const IP_ERROR = "MCP 连接只能访问公网地址，目标包含本机、内网或保留地址";

function publicAddress(address: string, family: number): boolean {
  if (address.includes("%") || isIP(address) !== family) return false;
  if (family !== 4 && family !== 6) return false;
  const type = family === 4 ? "ipv4" : "ipv6";
  const own = new BlockList();
  for (const interfaces of Object.values(os.networkInterfaces()))
    for (const entry of interfaces ?? [])
      if (isIP(entry.address) === family) own.addAddress(entry.address, type);
  if (own.check(address, type)) return false;
  return family === 4
    ? !ipv4Blocked.check(address)
    : ipv6Global.check(address, "ipv6") && !ipv6Blocked.check(address, "ipv6");
}

/** 请求的地址受限时抛出，由客户端转换成无需自动重试的设置错误。 */
export class McpNetworkPolicyError extends Error {}

/** 检查无需查 DNS 就能判断的限制。失败时的原因可直接展示，不回显地址。 */
export function checkTarget(target: URL): void {
  if (target.protocol !== "https:")
    throw new McpNetworkPolicyError("远程 MCP 连接只支持公网 HTTPS，HTTP 连接已禁用");
  if (target.username || target.password)
    throw new McpNetworkPolicyError("MCP 地址不能包含用户名或密码，请使用请求头凭证");
  const host = target.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const family = isIP(host);
  if (family) {
    if (!publicAddress(host, family)) throw new McpNetworkPolicyError(IP_ERROR);
  } else if (!host.includes(".") || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host)) {
    throw new McpNetworkPolicyError(IP_ERROR);
  }
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  // 全部地址都要检查。把这批地址直接交给套接字，不能再用主机名查一次。
  dns.lookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error, "");
    if (
      !addresses.length ||
      addresses.some(({ address, family }) => !publicAddress(address, family))
    )
      return callback(new McpNetworkPolicyError(IP_ERROR), "");
    if (options.all) return callback(null, addresses);
    const first = addresses[0]!;
    callback(null, first.address, first.family);
  });
};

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
        lookup: publicLookup,
        rejectUnauthorized: true,
      },
      resolve,
    );
    request.on("error", reject);
    request.end(body);
  });
}
