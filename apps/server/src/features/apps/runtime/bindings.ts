/**
 * 本地和云端 Worker 共用这份入口模块。它只负责把按位置传参的方法转成 RPC。
 * 应用可以跳过这层直接调用绑定，所以接收端还要按同一份清单核对操作和参数个数。
 */
import { z } from "zod";

const arity = {
  "DB.execute": [1],
  "DB.batch": [1],
  "KV.get": [1],
  "KV.put": [2],
  "KV.delete": [1],
  "FILES.get": [1],
  "FILES.put": [2],
  "FILES.delete": [1],
  "AUTH.currentUser": [0],
  "BOT.invoke": [2],
  "AI.generate": [1],
  "HTTP.fetch": [1, 2],
  "NOTIFY.send": [1],
};

const operations = Object.keys(arity) as (keyof typeof arity)[];

/** 只接受已登记的操作和位置参数，具体参数类型及权限由 invoke 按操作检查。 */
export const appRpcSchema = z
  .strictObject({ operation: z.enum(operations), args: z.array(z.unknown()).max(2) })
  .refine(({ operation, args }) => arity[operation].includes(args.length));

/** 与应用模块 app.js 一起加载。MINIBOT.invoke 只授予当次请求的能力，成功返回 JSON，失败抛错。 */
export const APP_WORKER_MODULE = `
import app from "./app.js";

export default {
  fetch(request, { MINIBOT }) {
    const env = {};
    for (const operation of ${JSON.stringify(operations)}) {
      const [name, method] = operation.split(".");
      env[name] ??= {};
      env[name][method] = (...args) => MINIBOT.invoke(operation, args);
    }
    return app.fetch(request, env);
  }
};
`;

/** 仅转发应用协议头，不传递主站身份、内部认证和逐跳 HTTP 字段。 */
export function appHeaders(headers: Headers) {
  const clean = new Headers(headers);
  for (const key of [
    "authorization",
    "cookie",
    "set-cookie",
    "proxy-authorization",
    "host",
    "connection",
    "keep-alive",
    "transfer-encoding",
    "upgrade",
    "trailer",
    "te",
    "content-length",
  ])
    clean.delete(key);
  for (const key of headers.keys()) if (key.startsWith("x-minibot-")) clean.delete(key);
  return clean;
}
