/**
 * 带登录资料的设备浏览器使用公网地址检查。调用方负责解析域名，建立连接时只能使用核对过的 IP，
 * TLS 的主机名仍使用原域名。这里不接收站点权限，也不触发网络请求。
 */
import type { LookupAddress } from "node:dns";
import { BlockList, isIP } from "node:net";
import os from "node:os";

const ipv4Reserved = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["168.63.129.16", 32],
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
  ipv4Reserved.addSubnet(prefix, bits);

const ipv6Public = new BlockList();
ipv6Public.addSubnet("2000::", 3, "ipv6");
const ipv6Reserved = new BlockList();
for (const [prefix, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  ipv6Reserved.addSubnet(prefix, bits, "ipv6");

function isPublicAddress(address: string, family: number): boolean {
  if (address.includes("%") || isIP(address) !== family) return false;
  if (family === 4) return !ipv4Reserved.check(address);
  return family === 6 && ipv6Public.check(address, "ipv6") && !ipv6Reserved.check(address, "ipv6");
}

/** 任一地址无效、命中保留网段或属于本机时拒绝整组。没有可用地址时也返回 undefined。 */
export function publicAddress(answers: readonly LookupAddress[]): LookupAddress | undefined {
  const local = new BlockList();
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      // 链路本地 IPv6 可能带接口名，BlockList 只接收不带域标识的地址。
      const address = entry.address.split("%", 1)[0];
      if (address) local.addAddress(address, entry.family === "IPv4" ? "ipv4" : "ipv6");
    }
  }
  if (
    answers.some(
      ({ address, family }) =>
        !isPublicAddress(address, family) || local.check(address, family === 4 ? "ipv4" : "ipv6"),
    )
  )
    return;
  return answers.find(({ family }) => family === 4) ?? answers[0];
}

/** 只识别标准端口的 HTTPS 域名网址，去掉片段后用于比较。这里不会解析网址的 DNS。 */
export function publicWebUrl(value: unknown): URL | undefined {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    !/^https:\/\/[^/@?#]+(?:[/?#]|$)/i.test(value) ||
    /[\s\\\p{Cc}]/u.test(value)
  )
    return;
  const url = URL.parse(value);
  if (
    !url ||
    url.username ||
    url.password ||
    url.port ||
    url.hostname.length > 253 ||
    !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]{1,62}$/.test(url.hostname) ||
    /\.(?:alt|arpa|example|internal|invalid|lan|local|localhost|onion|test)$/.test(url.hostname)
  )
    return;
  url.hash = "";
  return url;
}

/** 按浏览器的 origin 格式核对整组 HTTPS 站点。允许显式授权非标准端口，拒绝路径、通配符和空项。 */
export function publicHttpsOrigins(values: readonly string[]): ReadonlySet<string> | undefined {
  if (!values.length) return;
  const origins = new Set<string>();
  for (const value of values) {
    const url = URL.parse(value);
    if (
      url?.protocol !== "https:" ||
      url.origin !== value ||
      url.port === "0" ||
      !publicWebUrl(`https://${url.hostname}`)
    )
      return;
    origins.add(value);
  }
  return origins;
}
