/**
 * 例行任务的接口（PRD R-7），挂在 `/api` 下：`GET /bots/:id/routines` 列出、`PATCH /routines/:id` 启用停用、
 * `DELETE /routines/:id` 删除、`POST /routines/:id/trigger` 立即触发；成员在事件触发页管理链接、过滤条件和历史。
 * 另有 webhook 的入口 `/hook/:token`（PRD R-4），不在 `/api` 下，不用登录：链接本身就是凭证。业务规则在 `routines.service.ts`。
 *
 * webhook 的几个约定：GET 和 POST 都返回 202，带触发标记或过滤结果，不等 Bot 做完；
 * 随机串不存在 404；例行任务被停用时 409（调用方看得到原因，监控系统一般也不会对 4xx 反复重试）；
 * 正文超过 `WEBHOOK_BODY_MAX` 时 413，不截断；HEAD 返回 405，不触发。
 * 先认随机串，再查正文的大小：随机串不对一律 404，不管正文多大。
 */
import {
  createHookSchema,
  hookRequestSchema,
  updateHookSchema,
  type ApiError,
  type Ok,
  type Routine,
  type TriggerResult,
  updateRoutineBodySchema,
} from "@minibot/protocol/api";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AppError } from "#core/errors.ts";
import { parseBody } from "#core/http/body.ts";
import type { ApiContext, ApiEnv } from "#core/http/env.ts";
import { resolveServerUrl } from "#core/http/server-url.ts";
import type { RoutinesService } from "./routines.service.ts";
import { WEBHOOK_BODY_MAX } from "./webhook.ts";

/**
 * 例行任务和事件触发的管理接口。webhook 链接里的 server 地址按这次请求推断（设了 `MINIBOT_URL` 时用它）。
 * @param serverUrl 环境变量 `MINIBOT_URL` 的值，没设时是 `undefined`
 */
export function createRoutinesRoutes(routines: RoutinesService, serverUrl: string | undefined) {
  const base = (c: ApiContext) => resolveServerUrl(serverUrl, (name) => c.req.header(name));
  return new Hono<ApiEnv>()
    .get("/triggers", async (c) => c.json(await routines.triggers(base(c))))
    .post("/triggers", async (c) =>
      c.json(await routines.createHook(await parseBody(c, createHookSchema), base(c))),
    )
    .patch("/triggers/:id", async (c) =>
      c.json(
        await routines.filterHook(
          c.req.param("id"),
          (await parseBody(c, updateHookSchema)).filter,
          base(c),
        ),
      ),
    )
    .get("/triggers/:id/events", async (c) => c.json(await routines.history(c.req.param("id"))))
    .post("/trigger-events/:id/replay", async (c) =>
      c.json(await routines.replay(c.req.param("id")), 202),
    )
    .get("/bots/:id/routines", async (c) =>
      c.json((await routines.list(c.req.param("id"), base(c))) satisfies Routine[]),
    )
    .patch("/routines/:id", async (c) => {
      const body = await parseBody(c, updateRoutineBodySchema);
      const routine = await routines.setEnabled(c.req.param("id"), body.enabled, base(c));
      if (routine === "missing") throw new AppError("not-found", "没有这条例行任务");
      if (routine === "expired")
        throw new AppError(
          "conflict",
          "这条一次性的例行任务时间已经过了，启用了也不会再触发。可以立即触发一次，或者删除它",
        );
      return c.json(routine satisfies Routine);
    })
    .delete("/routines/:id", async (c) => {
      if (!(await routines.remove(c.req.param("id"))))
        throw new AppError("not-found", "没有这条例行任务");
      return c.json({ ok: true } satisfies Ok);
    })
    .post("/routines/:id/trigger", async (c) =>
      c.json({ fireId: await routines.trigger(c.req.param("id")) } satisfies TriggerResult),
    );
}

const tooLarge = (c: ApiContext) =>
  c.json({ error: `请求的正文不能超过 ${WEBHOOK_BODY_MAX / 1024} KB` } satisfies ApiError, 413);

/** webhook 的入口 `/hook/:token`，挂在根路径下，不用登录。 */
export function createHookRoutes(routines: RoutinesService) {
  return new Hono<ApiEnv>().on(
    ["GET", "POST"],
    "/hook/:token",
    // 写在 bodyLimit 前面：随机串不对的请求不管多大都是 404。处理函数里 `hook` 再认一次。
    async (c, next) => {
      // Hono 把 HEAD 交给 GET 的路由。HEAD 多半是链接预览、探活，不算调用，也不触发，随机串对不对都是 405。
      if (c.req.method === "HEAD") return c.body(null, 405);
      await routines.checkHook(c.req.param("token"));
      await next();
    },
    bodyLimit({ maxSize: WEBHOOK_BODY_MAX, onError: tooLarge }),
    async (c) => {
      const url = new URL(c.req.url);
      const contentType = c.req.header("content-type");
      const result = await routines.hook(
        c.req.param("token"),
        hookRequestSchema.parse({
          method: c.req.method,
          query: [...url.searchParams],
          ...(contentType && { contentType }),
          body: c.req.method === "POST" ? await c.req.text() : "",
        }),
      );
      return c.json(result, 202);
    },
  );
}
