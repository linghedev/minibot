/**
 * 动态 Worker 只持有当前请求的调用函数，R2 和数据库凭证仅存在于外层网关。
 * 缓存键包含应用、代码版本、内容摘要与访问主体。匿名请求重新加载。
 */

const encoder = new TextEncoder();

// 单独一层模块让入口与本地共用。RPC 函数参数的生命周期受本次 run 调用限制。
const facade = `
import { WorkerEntrypoint } from "cloudflare:workers";
import entry from "./entry.js";

export default class extends WorkerEntrypoint {
  run(request, invoke) {
    return entry.fetch(request, { MINIBOT: { invoke } });
  }
}
`;

function releaseKey({ appId, version, hash }) {
  if (!/^[1-9]\d{0,15}$/.test(version) || !/^[a-f0-9]{64}$/.test(hash)) throw new Error("invalid");
  return appId + "/code/" + version + "/" + hash;
}

async function sha256(source) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(source))).toHex();
}

/** 多次上传同一份已校验的执行包不改变数据和版本。 */
export async function prepare(env, command) {
  const key = releaseKey(command);
  if ((await sha256(command.source)) !== command.hash) throw new Error("invalid");
  await env.STORE.put(key, command.source, { onlyIf: new Headers({ "if-none-match": "*" }) });
}

async function load(env, key, hash) {
  const item = await env.STORE.get(key);
  const source = await item?.text();
  if (!source || (await sha256(source)) !== hash) throw new Error("missing");
  const { code, entry } = JSON.parse(source);
  return {
    compatibilityDate: "2026-12-01",
    mainModule: "bridge.js",
    modules: { "bridge.js": facade, "entry.js": entry, "app.js": code },
    globalOutbound: null,
    limits: { cpuMs: 1000, subRequests: 64 },
  };
}

async function bodyText(response) {
  if (response.body === null) return null;
  const stream = response.body.getReader();
  const limit = 2 * 1024 * 1024;
  let bytes = new Uint8Array(0);
  let length = 0;
  for (;;) {
    const { value, done } = await stream.read();
    if (done) return bytes.subarray(0, length).toBase64();
    if (length + value.length > limit) {
      await stream.cancel();
      throw new Error("large");
    }
    if (length + value.length > bytes.length) {
      const size = Math.min(limit, Math.max(length + value.length, bytes.length * 2));
      const grown = new Uint8Array(size);
      grown.set(bytes);
      bytes = grown;
    }
    bytes.set(value, length);
    length += value.length;
  }
}

/** 等响应读完才释放请求，流式内容也受 2 MB 上限约束。 */
export async function run(env, command, invoke) {
  const { hash, scope, request } = command;
  const key = releaseKey(command);
  const body = request.body === null ? null : Uint8Array.fromBase64(request.body);
  if (body && body.length > 512 * 1024) throw new Error("large");
  const input = new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body,
  });
  let output;
  try {
    const worker = scope
      ? env.LOADER.get(key + "/" + scope, () => load(env, key, hash))
      : env.LOADER.load(await load(env, key, hash));
    output = await worker.getEntrypoint().run(input, invoke);
    if (!(output instanceof Response) || output.webSocket) throw new Error("invalid");
    if (encoder.encode(JSON.stringify([...output.headers])).length > 16 * 1024)
      throw new Error("invalid");
  } catch {
    // 用户代码和未捕获的异常不通过响应原样返回。两种执行器对外统一成 500。
    output = Response.json({ error: "应用执行失败" }, { status: 500 });
  }
  const headers = [...output.headers].filter(([name]) => name !== "set-cookie");
  return {
    status: output.status,
    headers,
    body: request.method === "HEAD" ? null : await bodyText(output),
  };
}
