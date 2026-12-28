/**
 * server 进程：读配置（环境变量），检查数据库并执行迁移（PRD D-3），用 `app.ts` 装配好各模块，提供 HTTP 接口和网页，
 * 在 `/ws/runner` 和 `/ws` 上接受 runner 和网页的 WebSocket 连接（`core/ws/sockets.ts`）；开始监听后在本机拉起主机 runner（PRD D-8）。
 * 各模块之间怎么接不在这里定，见 `app.ts`；这里只管进程：配置、端口、后台工作的开始和停止、主机 runner 这个子进程、退出信号。
 * 开始监听之前先收拾上次进程退出时没结束的任务（`runs.recover`），再把例行任务排上定时（`routines.start`）。
 *
 * 环境变量：`DATABASE_URL`（必填）、`PORT`（默认 3000）、`HOST`（监听哪个地址，不设就监听全部；放在反向代理后面时设成 `127.0.0.1`）、`MINIBOT_HOME`（数据目录）、`MINIBOT_JOIN_KEY`（兼容旧配置）、`MINIBOT_WORKSPACE_KEY`（部署者额外登记工作环境）、
 * `MINIBOT_URL`（设备和外部系统访问 server 用的地址，如 `https://bot.example.com`；不设时按网页的请求推断）。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { DatabaseSetupError, openDatabase } from "#core/db/client.ts";
import { createModels, credentialEnvNames, settleCredentials } from "#core/llm/llm.ts";
import { mountSockets } from "#core/ws/sockets.ts";
import { startSweeping } from "#features/files/files.service.ts";
import { readHostingConfig } from "#features/apps/backends.ts";
import { hostRunnerEnv, hostRunnerExecArgv } from "#features/machines/host-runner.ts";
import { createJoinKeyService, newJoinKey } from "#features/settings/join-key.service.ts";
import { loadSettings } from "#features/settings/settings.service.ts";
import { assemble } from "./app.ts";

// 配置写错了：打印原因并退出，和数据库没准备好时一样不带调用栈。
function configError(message: string): never {
  console.error(message);
  process.exit(1);
}

// 站点地址会进入设备配对命令、网页来源校验和 webhook 链接。报错不包含可能误填的凭证。
function readServerUrl(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const url = URL.parse(value);
  if (
    !url ||
    !/^https?:\/\/[^/?#@\\]+\/?$/.test(value) ||
    /[\s\p{Cc}\p{Cf}\\]/u.test(value) ||
    url.username ||
    url.password ||
    url.pathname !== "/"
  )
    configError(
      "MINIBOT_URL 要填写 http:// 或 https:// 开头的站点根地址，不能含账号、路径、查询或片段。",
    );
  return url.origin;
}

const { db } = await openDatabase(process.env.DATABASE_URL).catch((error: unknown) => {
  // 数据库没准备好是部署的问题，只打印说明；其他异常是程序的问题，连同调用栈一起打印。
  console.error(error instanceof DatabaseSetupError ? error.message : error);
  process.exit(1);
});
// 加入密钥存在数据库里，第一次启动时生成，可以在网页上更换。环境变量可以盖过它（不改数据库里的值），这时不能在网页上更换。
const settings = await loadSettings(db);
const joinKey = createJoinKeyService({
  db,
  stored: settings.joinKey,
  env: process.env.MINIBOT_JOIN_KEY,
});
const serverUrl = readServerUrl(process.env.MINIBOT_URL);
const hosting = (() => {
  try {
    return readHostingConfig(process.env, serverUrl);
  } catch (error) {
    configError(error instanceof Error ? error.message : "应用运行环境配置无效");
  }
})();
const models = await createModels();
// 主机 runner 不继承这些环境变量：上面的 Bot 执行的命令不应该读到模型的凭证。
const credentialEnv = await credentialEnvNames(models);
// 主机加入密钥：每次启动生成，只交给自己拉起的主机 runner，凭它以主机加入（团队的加入密钥不能）。不存库、不打印。
const hostKey = newJoinKey();
const port = Number(process.env.PORT ?? 3000);
// 不设时监听全部地址。主机 runner 连本机：监听的是某一个具体地址时连那个地址，否则连回环地址。
const host = process.env.HOST?.trim() || undefined;
function runnerAddress() {
  const listening = server.address();
  if (!listening || typeof listening === "string") return "127.0.0.1";
  const { address } = listening;
  if (address === "0.0.0.0" || address === "::") return "127.0.0.1";
  return address.includes(":") ? "[" + address + "]" : address;
}
const app = assemble({
  hosting,
  db,
  models,
  joinKey,
  hostKey,
  workspaceKey: process.env.MINIBOT_WORKSPACE_KEY,
  serverUrl,
  fallbackUrl: `http://localhost:${port}`,
});
const { runs, routines, connections } = app;
await app.devices.recover();
const interrupted = await runs.recover();
if (interrupted > 0) console.log(`上次退出时有 ${interrupted} 个任务没结束，已标成失败`);
await app.docs.recover();
await routines.start();
void connections.start();
await app.im.start();
// 删 Bot、删对话、删成果之后没人引用的文件，和一直没发出去的附件，每小时清一次。
startSweeping(app.files);

// 构建后 web 在 bundle 旁边的 web/；开发时没有这个目录，页面由 vite 提供。挂在全部接口后面。
const webRoot = fileURLToPath(new URL("./web", import.meta.url));
if (existsSync(webRoot)) {
  app.http.use("*", serveStatic({ root: webRoot }));
  // 前端路由的地址（如 /machines）没有对应的文件，一律返回 index.html。
  app.http.get("*", serveStatic({ root: webRoot, path: "index.html" }));
}

// 加入密钥不打印：日志（装成服务后是 journal）比网页的设置页有更多人看得到。
const server = serve({ fetch: app.http.fetch, port, ...(host && { hostname: host }) }, () => {
  console.log(`server: http://${host ?? "localhost"}:${port}（设备请在网页的「设备」里配对）`);
  spawnHostRunner();
});
server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE")
    configError(`端口 ${port} 已经被别的进程占用。结束那个进程，或者用环境变量 PORT 换一个端口。`);
  if (error.code === "EADDRNOTAVAIL") configError(`HOST 写的地址 ${host} 不是这台机器上的地址。`);
  throw error;
});

mountSockets(server, app);

let stopping = false;
let hostRunner: ReturnType<typeof spawn> | undefined;

// 用同一个 Node 和同一个入口文件启动 runner：开发时是 cli.ts，发布后是 dist 里的 cli.js。
// 参数和环境变量里 server 自己的密钥都去掉，见 `features/machines/host-runner.ts`。
function spawnHostRunner() {
  const args = [
    ...hostRunnerExecArgv(process.execArgv),
    // Node 运行入口文件时，argv[1] 一定是这个文件的路径。
    process.argv[1]!,
    "runner",
    "--server",
    `http://${runnerAddress()}:${port}`,
    "--name",
    "主机",
    "--host",
  ];
  // 主机加入密钥经环境变量给：写在参数里的话，这台机器上的所有用户用 ps 都看得到。runner 读进去之后会从自己的环境里去掉。
  // 只有首次登记可以创建主机。已有主机的数据目录丢失时，要求恢复原身份。
  const env = { ...hostRunnerEnv(process.env, credentialEnv), MINIBOT_JOIN_KEY: hostKey };
  hostRunner = spawn(process.execPath, args, { stdio: "inherit", env });
  hostRunner.on("exit", (code) => {
    // 78 表示凭证或工作环境需要人工恢复，循环注册只会反复创建待核对的身份。
    if (!stopping && code !== 78) setTimeout(spawnHostRunner, 1000);
  });
}

// SIGINT、SIGTERM 的默认处理不触发 exit 事件，主机 runner 会留下来，所以自己处理。
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stopping = true;
    routines.stop();
    hostRunner?.kill();
    // 账号登录的令牌正在刷新时，等新的令牌写进文件再退出；连接（MCP）断开时告诉服务结束会话。
    void Promise.all([
      settleCredentials(models),
      connections.close(),
      app.devices.shutdown(),
      app.im.close(),
      app.apps.close(),
    ]).finally(() => process.exit(0));
  });
