/**
 * 只给测试用的装配：和 `main.ts` 一样调用 `app.ts` 的 `assemble`，只把几项配置换成测试的。正式代码不引用。
 * 换掉的是：模型只有两个假模型（`testModels`），加入密钥是 `TEST_JOIN_KEY`、主机加入密钥是 `TEST_HOST_KEY`，
 * 文件存在一个临时目录里，Bot 拿到的 webhook 链接在没有网页请求过时是 `http://localhost:3000`。
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type App, assemble } from "#app.ts";
import type { Db } from "#core/db/client.ts";
import type { Models } from "#core/llm/llm.ts";
import type { Clock } from "#features/routines/scheduler.service.ts";
import { createJoinKeyService, type JoinKeyService } from "#features/settings/join-key.service.ts";
import { loadSettings } from "#features/settings/settings.service.ts";
import { testModels } from "./models.ts";
import { shareCredentials, TEST_HOST_KEY, TEST_JOIN_KEY, TEST_WORKSPACE_KEY } from "./runner.ts";

/** `testDeps` 装配出来的一套 server，和 `main.ts` 里的一样；`http` 可以直接交给 `testClient`。 */
export type TestDeps = App;

/**
 * 给测试装配一套 server，接法和 `main.ts` 一样（`app.ts` 的 `assemble`）：hub 报上来的事经 `persist` 和 `runs` 写进 `db`，
 * 再由 `events` 通知网页；由 server 执行的工具调用经 hub 按 `tools.ts` 的表交出去。
 * 顺带插入 `settings` 那一行（`main.ts` 启动时也会做）。每调用一次得到一套新的 hub 和 events；同一个 `db` 上可以建多套。
 * `routines.start`、`connections.start` 不会自动调用，用到连接的测试结束时要调用 `connections.close()`。
 * @param over 要换掉的配置：`models` 换了之后 `runs` 等用的也是它；`joinKey` 换了之后握手鉴权也用它
 *   （更换加入密钥会改数据库里的那一行，但这里起始的值不从数据库读）；`serverUrl` 是环境变量 `MINIBOT_URL` 的值，
 *   例行任务也用它；`clock` 是例行任务用的时钟，不写就是系统时钟
 * @returns 装配好的模块和 HTTP 应用。模型只有 `faux/m` 和 `faux/m2`，加入密钥是 `TEST_JOIN_KEY`、主机加入密钥是 `TEST_HOST_KEY`
 */
export async function testDeps(
  db: Db,
  over: {
    hosting?: import("#features/apps/backends.ts").HostingConfig;
    imConnect?: import("#features/im/adapter.ts").Connect;
    models?: Models;
    joinKey?: JoinKeyService;
    serverUrl?: string;
    clock?: Clock;
  } = {},
): Promise<TestDeps> {
  await loadSettings(db);
  const app = assemble({
    db,
    models: over.models ?? (await testModels()),
    joinKey: over.joinKey ?? createJoinKeyService({ db, stored: TEST_JOIN_KEY }),
    hostKey: TEST_HOST_KEY,
    workspaceKey: TEST_WORKSPACE_KEY,
    serverUrl: over.serverUrl,
    fallbackUrl: "http://localhost:3000",
    filesDir: mkdtempSync(join(tmpdir(), "minibot-test-files-")),
    hosting: { root: join(tmpdir(), "minibot-apps-" + crypto.randomUUID()), ...over.hosting },
    ...(over.imConnect && { imConnect: over.imConnect }),
    ...(over.clock && { clock: over.clock }),
  });
  shareCredentials(app.hub, db);
  return app;
}
