/**
 * 外部请求只走经成员授权的 HTTPS 源。固定解析出的公网 IPv4 地址，同时使用原域名校验证书；
 * 不接受请求方提供代理、端口、Cookie 和任意请求头，不跟随跳转。
 */
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import { AppError } from "#core/errors.ts";

const blocked = new BlockList();
for (const [ip, bits] of [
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
  blocked.addSubnet(ip, bits);
blocked.addAddress("168.63.129.16");

const input = z.tuple([
  z.string().max(2048),
  z
    .strictObject({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional(),
      body: z
        .string()
        .max(128 * 1024)
        .optional(),
      headers: z
        .record(
          z.enum(["Content-Type", "Accept"]).or(z.enum(["content-type", "accept"])),
          z
            .string()
            .max(150)
            .regex(/^[ -~]+$/),
        )
        .optional(),
    })
    .optional(),
]);

/** 授权只覆盖请求的起始源。返回有限的文本，应用自行处理 HTTP 非成功状态。 */
export async function externalRequest(origins: string[], args: unknown[], signal: AbortSignal) {
  const parsed = input.safeParse(args.length === 1 ? [args[0], undefined] : args);
  if (!parsed.success) throw new AppError("invalid", "请提供 HTTPS 地址和受支持的请求参数");
  const [raw, init] = parsed.data;
  const url = URL.parse(raw);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    isIP(url.hostname) ||
    !origins.includes(url.origin)
  )
    throw new AppError("invalid", "应用没有获准访问这个 HTTPS 站点");
  try {
    const addresses = await lookup(url.hostname, { family: 4, all: true });
    const resolved = addresses[0];
    if (!resolved || addresses.some((entry) => entry.family !== 4 || blocked.check(entry.address)))
      throw new AppError("invalid", "应用只能访问公网 HTTPS 站点");
    return await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(
        {
          hostname: resolved.address,
          port: 443,
          path: url.pathname + url.search,
          method: init?.method ?? "GET",
          agent: false,
          servername: url.hostname,
          headers: { ...init?.headers, host: url.hostname },
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        },
        (res) => {
          const parts: Buffer[] = [];
          let bytes = 0;
          res.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 512 * 1024) {
              res.destroy(new AppError("too-large", "外部响应超过 512 KB"));
              return;
            }
            parts.push(chunk);
          });
          res.once("error", reject);
          res.once("end", () =>
            resolve({ status: res.statusCode ?? 502, body: Buffer.concat(parts).toString("utf8") }),
          );
        },
      );
      req.once("error", reject);
      req.end(init?.body);
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("conflict", "无法访问已授权站点");
  }
}
