/**
 * miniBot Server 专用的 Cloudflare 网关。浏览器不接入这个端点。由 Server 负责
 * 站点路由、用户授权、静态资源和能力分派，网关按签名指令执行应用或操作独立存储。
 */
import { serve } from "./channel.mjs";
import { prepare, run } from "./runtime.mjs";
import { storage } from "./storage.mjs";

// 只在真的连接 SQL 数据库时初始化远端驱动。纯静态代码和对象存储不需要数据库。
async function openDatabase(config) {
  const { createClient } = await import("@tursodatabase/serverless/compat");
  return createClient(config);
}

/** Workers 模块入口必须用默认导出。未配置配对密钥时拒绝连接。 */
export default {
  async fetch(request, env) {
    const clientNonce = request.headers.get("x-minibot-nonce");
    if (
      new URL(request.url).pathname !== "/v1/apps" ||
      request.headers.has("origin") ||
      !/^[0-9a-f-]{36}$/.test(clientNonce ?? "") ||
      request.headers.get("upgrade")?.toLowerCase() !== "websocket" ||
      !env.MINIBOT_TOKEN ||
      env.MINIBOT_TOKEN.trim().length < 32
    )
      return new Response(null, { status: 404 });

    const [client, socket] = Object.values(new WebSocketPair());
    socket.accept();
    await serve(socket, env.MINIBOT_TOKEN, clientNonce, (operation, invoke) => {
      if (operation.type === "prepare") return prepare(env, operation);
      if (operation.type === "run") return run(env, operation, invoke);
      return storage(env, operation, openDatabase);
    });
    return new Response(null, { status: 101, webSocket: client });
  },
};
