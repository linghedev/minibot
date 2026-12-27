/**
 * 私有设备数据只经登录 HTTP 返回，带来源的浏览器请求必须同源。文件接口独立使用操作凭证或任务令牌，
 * 即使请求带着有效的网页 cookie 也不授予读写权。
 */
import { deviceDecisionSchema, deviceGrantSchema, updateDeviceSchema } from "@minibot/protocol/api";
import { Hono } from "hono";
import { AppError } from "#core/errors.ts";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import { runnerJob } from "#core/http/runner-job.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { DeviceOperations } from "./operations.service.ts";

/** 配对只信任部署者配置的站点地址或本机调试地址，不能让转发头改写安装指令。 */
export function createDeviceRoutes(
  devices: DeviceOperations,
  hub: Hub,
  serverUrl: string | undefined,
) {
  const { identity, transfers, grants } = devices;
  const app = new Hono<ApiEnv>();
  app.use("*", async (c, next) => {
    if (
      !/^\/api\/(?:devices|device-requests|device-transfer|runner\/device-files)(?:\/|$)/.test(
        c.req.path,
      )
    )
      return next();
    c.header("Cache-Control", "private, no-store");
    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    const server = new URL(serverUrl ?? c.req.url);
    if ((origin && origin !== server.origin) || (site && site !== "same-origin" && site !== "none"))
      throw new AppError("invalid", "请在当前站点操作设备");
    await next();
  });
  return app
    .get("/devices", async (c) => c.json(await identity.list(currentMember(c).id)))
    .post("/devices/pair", async (c) => {
      const url = new URL(serverUrl ?? c.req.url);
      if (!serverUrl && url.hostname === "localhost") url.hostname = "127.0.0.1";
      if (!serverUrl && !["127.0.0.1", "[::1]"].includes(url.hostname))
        throw new AppError("invalid", "请由部署者先配置 HTTPS 的 MINIBOT_URL，再接入设备");
      return c.json(await identity.pair(currentMember(c).id, url.origin));
    })
    .patch("/devices/:id", async (c) =>
      c.json(
        await identity.update(
          currentMember(c).id,
          c.req.param("id"),
          await parseBody(c, updateDeviceSchema),
        ),
      ),
    )
    .delete("/devices/:id", async (c) => {
      await identity.remove(currentMember(c).id, c.req.param("id"));
      return c.json({ ok: true });
    })
    .get("/devices/:id/grants", async (c) =>
      c.json(await grants.list(currentMember(c).id, c.req.param("id"))),
    )
    .post("/devices/:id/grants", async (c) =>
      c.json(
        await grants.issue(
          currentMember(c).id,
          c.req.param("id"),
          await parseBody(c, deviceGrantSchema),
        ),
      ),
    )
    .delete("/devices/:id/grants/:grantId", async (c) => {
      await grants.withdraw(currentMember(c).id, c.req.param("id"), c.req.param("grantId"));
      return c.json({ ok: true });
    })
    .get("/devices/:id/records", async (c) =>
      c.json(await devices.records(currentMember(c).id, c.req.param("id"))),
    )
    .get("/device-requests", (c) => c.json(devices.pending(currentMember(c).id)))
    .get("/device-requests/:id", (c) =>
      c.json(devices.request(currentMember(c).id, c.req.param("id"))),
    )
    .post("/device-requests/:id/decision", async (c) => {
      if (!c.req.header("content-type")?.startsWith("application/json"))
        throw new AppError("invalid", "请使用 JSON 提交设备决定");
      await devices.decision(
        currentMember(c).id,
        c.req.param("id"),
        await parseBody(c, deviceDecisionSchema),
      );
      return c.json({ ok: true });
    })
    .put("/device-transfer/:id", async (c) => {
      const secret = c.req.header("authorization")?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1];
      if (!secret || c.req.header("content-type") !== "application/octet-stream")
        throw new AppError("unauthenticated", "设备文件上传授权无效");
      await transfers.upload(
        c.req.param("id"),
        secret,
        Number(c.req.header("content-length")),
        c.req.raw.body,
      );
      return c.body(null, 204);
    })
    .get("/runner/device-files/:id", async (c) => {
      const job = runnerJob(c, hub);
      const bytes = await devices.file(job.id, c.req.param("id"));
      return c.body(new Uint8Array(bytes), 200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.length),
      });
    })
    .delete("/runner/device-files/:id", (c) => {
      const job = runnerJob(c, hub);
      transfers.get(c.req.param("id"), job.id);
      transfers.discard(c.req.param("id"));
      return c.body(null, 204);
    });
}
