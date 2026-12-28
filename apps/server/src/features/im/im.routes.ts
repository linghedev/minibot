/** 配置操作要求网页登录。扫码和绑定码严格按当前成员隔离。 */
import {
  imCredentialsSchema,
  imDraftDecisionSchema,
  imPinSchema,
  scanPlatformSchema,
  imApprovalSchema,
  imReplySchema,
} from "@minibot/protocol/api";
import { z } from "zod";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { parseBody } from "#core/http/body.ts";
import { type ApiEnv, currentMember } from "#core/http/env.ts";
import type { ImService } from "./im.service.ts";

/** 只交由当前活动账号验签，回调不读取网页身份，也不记录原始请求。 */
export function createImHooks(im: ImService) {
  return new Hono<ApiEnv>().on(
    ["GET", "POST"],
    "/im-hook/:bot/:platform",
    bodyLimit({ maxSize: 2 * 1024 * 1024 }),
    (c) => im.hook(c.req.param("bot"), c.req.param("platform"), c.req.raw),
  );
}
/** 接入配置只写入凭证，不经 GET 回传。 */
export function createImRoutes(im: ImService) {
  return new Hono<ApiEnv>()
    .use("/im/*", async (c, next) => {
      c.header("Cache-Control", "no-store");
      await next();
    })
    .get("/im", async (c) => c.json(await im.list(currentMember(c).id)))
    .post("/im/bots/:id", async (c) =>
      c.json(
        await im.save(
          c.req.param("id"),
          await parseBody(c, imCredentialsSchema),
          currentMember(c).id,
        ),
      ),
    )
    .post("/im/bots/:id/scan", async (c) =>
      c.json(
        await im.scan(
          c.req.param("id"),
          currentMember(c).id,
          (await parseBody(c, z.strictObject({ platform: scanPlatformSchema }))).platform,
        ),
      ),
    )
    .post("/im/scan/:id/verify", async (c) => {
      im.verify(c.req.param("id"), currentMember(c).id, (await parseBody(c, imPinSchema)).pin);
      return c.json({ ok: true });
    })
    .post("/im/scan/:id", async (c) =>
      c.json(await im.poll(c.req.param("id"), currentMember(c).id)),
    )
    .delete("/im/scan/:id", (c) => {
      im.cancel(c.req.param("id"), currentMember(c).id);
      return c.json({ ok: true });
    })
    .post("/im/apps/:id/code", async (c) =>
      c.json(await im.code(c.req.param("id"), currentMember(c).id)),
    )
    .delete("/im/apps/:id/binding", async (c) => {
      await im.unbind(c.req.param("id"), currentMember(c).id);
      return c.json({ ok: true });
    })
    .delete("/im/apps/:id", async (c) => {
      await im.disconnect(c.req.param("id"));
      return c.json({ ok: true });
    })
    .put("/im/places/:id", async (c) => {
      await im.approve(c.req.param("id"), (await parseBody(c, imApprovalSchema)).approved);
      return c.json({ ok: true });
    })
    .get("/im/bots/:id/receipts", async (c) => c.json(await im.receipts(c.req.param("id"))))
    .get("/im/drafts/:id", async (c) =>
      c.json(await im.draft(c.req.param("id"), currentMember(c).id)),
    )
    .post("/im/drafts/:id", async (c) =>
      c.json(
        await im.decideDraft(
          c.req.param("id"),
          currentMember(c).id,
          await parseBody(c, imDraftDecisionSchema),
        ),
      ),
    )
    .get("/im/places/:id/history", async (c) => c.json(await im.history(c.req.param("id"))))
    .post("/im/messages/:id/reply", async (c) => {
      const { text, requestId } = await parseBody(c, imReplySchema);
      await im.reply(c.req.param("id"), text, requestId);
      return c.json({ ok: true });
    })
    .post("/im/deliveries/:id/retry", async (c) => {
      await im.retry(c.req.param("id"));
      return c.json({ ok: true });
    });
}
