/**
 * workerd 启动时只加载固定的分派模块。它持有回调通道，拿当次请求的随机凭证向
 * server 领代码，再把只会调用 invoke 的服务绑定交给新 isolate。应用拿不到凭证和加载器。
 */
import { APP_WORKER_MODULE } from "./bindings.ts";

/** 两个套接字都相对于子进程的私有目录。显式覆盖默认的 internet 服务，阻止分派模块意外出网。 */
export const WORKERD_CONFIG = `
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    (name = "internet", network = (allow = [])),
    (name = "rpc", external = (address = "unix:rpc.sock", http = ())),
    (name = "dispatcher", worker = (
      compatibilityDate = "2026-12-01",
      compatibilityFlags = ["no_nodejs_compat", "no_nodejs_compat_v2"],
      modules = [(name = "dispatcher.js", esModule = embed "dispatcher.js")],
      limits = (memoryMb = 128),
      bindings = [
        (name = "HOST", service = "rpc"),
        (name = "LOADER", workerLoader = (limits = (memoryMb = 64)))
      ]
    ))
  ],
  sockets = [(name = "run", address = "unix:run.sock", http = (), service = "dispatcher")]
);
`;

/** 每次 load 都创建新的 isolate，旧版本、全局变量和能力都不会沿用到下一次请求。 */
export const DISPATCHER_MODULE = `
import { WorkerEntrypoint } from "cloudflare:workers";

export class AppBridge extends WorkerEntrypoint {
  async invoke(operation, args) {
    const response = await this.env.HOST.fetch("http://host/invoke", {
      method: "POST",
      headers: { authorization: this.ctx.props.ticket },
      body: JSON.stringify({ operation, args }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      if (request.method === "HEAD") return new Response(null, { status: 204 });
      const ticket = request.headers.get("authorization");
      if (request.method !== "POST" || !ticket) return new Response(null, { status: 403 });
      const source = await env.HOST.fetch("http://host/open", {
        method: "POST",
        headers: { authorization: ticket },
      });
      if (!source.ok) return new Response(null, { status: 403 });
      const { code, url, method, headers, hasBody } = await source.json();
      const worker = env.LOADER.load({
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["no_nodejs_compat", "no_nodejs_compat_v2"],
        mainModule: "entry.js",
        modules: { "entry.js": ${JSON.stringify(APP_WORKER_MODULE)}, "app.js": code },
        globalOutbound: null,
        env: { MINIBOT: ctx.exports.AppBridge({ props: { ticket } }) },
        limits: { cpuMs: 1000, subRequests: 64 },
      });
      const input = new Request(url, {
        method, headers, redirect: "manual",
        body: hasBody ? request.body ?? new Uint8Array() : null,
      });
      const output = await worker.getEntrypoint().fetch(input);
      if (output.webSocket || output.statusText.length > 8192) throw new Error();
      // 在进入 HTTP 通道前限制响应头，避免单个应用超过 Node 的报文头上限。
      let size = output.statusText.length;
      let count = 0;
      for (const [key, value] of output.headers) {
        size += key.length + value.length + 4;
        if (++count > 128 || size > 8192) throw new Error();
      }
      return new Response(output.body, {
        status: output.status, statusText: output.statusText, headers: output.headers, encodeBody: "manual",
      });
    } catch {
      // 模块编译和执行异常可能包含源码或内部模块名，不能原样发给浏览器。
      return Response.json({ error: "应用执行失败" }, { status: 500 });
    }
  },
};
`;
