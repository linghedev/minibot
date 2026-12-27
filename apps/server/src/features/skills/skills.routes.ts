/**
 * 技能的接口（D4），挂在 `/api` 下。网页只读：`GET /skills`、`GET /skills/:id`、`GET /skills/:id/file`。
 * runner 的两个入口（任务令牌鉴权）：上传技能文件夹 `POST /runner/skill-uploads`（`SKILL_UPLOAD_PATH`），
 * 取用一条技能 `GET /runner/skills/:name`（`SKILL_PATH`）。`skill` 工具的管理动作走 `call`，处理函数在 `skill.tool.ts`。
 *
 * 上传的请求体是 JSON，内容 base64 编码，所以请求体的上限比 `SKILL_MAX_BYTES` 大三分之一多一点；
 * 解码后的大小在 `rules.ts` 的 `parseBundle` 里按约定的上限查。上传先认任务令牌，再查请求体的大小：令牌不对一律 401。
 */
import {
  SKILL_MAX_BYTES,
  SKILL_PATH,
  SKILL_UPLOAD_PATH,
  type SkillBundle,
} from "@minibot/protocol";
import { draftDecisionSchema } from "@minibot/protocol/api";
import type { ApiError, Skill, SkillDetail, SkillFileContent } from "@minibot/protocol/api";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AppError } from "#core/errors.ts";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import { runnerJob } from "#core/http/runner-job.ts";
import type { Hub } from "#core/hub/hub.ts";
import { parseBundle } from "./rules.ts";
import type { SkillsService } from "./skills.service.ts";

// base64 让内容变成 4/3 倍，再给文件名和 JSON 的符号留出余量。
const UPLOAD_BODY_MAX = Math.ceil((SKILL_MAX_BYTES * 4) / 3) + 1024 * 1024;

// `SKILL_PATH` 这些常量带着 `/api` 前缀，这里的路由挂在 `/api` 下。
const under = (path: string) => path.replace(/^\/api/, "");

/**
 * 技能的接口。
 * @param hub 认出 runner 的请求是哪个执行中的任务发的（任务令牌）
 */
export function createSkillsRoutes(skills: SkillsService, hub: Hub) {
  return new Hono<ApiEnv>()
    .get("/skill-drafts/:id", async (c) =>
      c.json(await skills.drafts.detail(c.req.param("id"), currentMember(c).id)),
    )
    .post("/skill-drafts/:id", async (c) =>
      c.json(
        await skills.drafts.decide(
          c.req.param("id"),
          currentMember(c).id,
          await parseBody(c, draftDecisionSchema),
        ),
      ),
    )
    .get("/skills", async (c) => c.json((await skills.list()) satisfies Skill[]))
    .get("/skills/:id", async (c) =>
      c.json((await skills.detail(c.req.param("id"))) satisfies SkillDetail),
    )
    .get("/skills/:id/file", async (c) => {
      const path = c.req.query("path");
      if (!path) throw new AppError("invalid", "要写明 path");
      return c.json((await skills.file(c.req.param("id"), path)) satisfies SkillFileContent);
    })
    .post(
      under(SKILL_UPLOAD_PATH),
      // 写在 bodyLimit 前面：令牌不对的请求不管多大都是 401。处理函数里再认一次，取出任务。
      async (c, next) => {
        runnerJob(c, hub);
        await next();
      },
      bodyLimit({
        maxSize: UPLOAD_BODY_MAX,
        onError: (c) =>
          c.json(
            {
              error: `技能的全部文件合计不能超过 ${SKILL_MAX_BYTES / 1024 / 1024} MB`,
            } satisfies ApiError,
            413,
          ),
      }),
      async (c) => {
        const job = runnerJob(c, hub);
        const body: unknown = await c.req.json().catch(() => undefined);
        return c.json({ uploadId: skills.upload(job.id, parseBundle(body)) });
      },
    )
    .get(`${under(SKILL_PATH)}/:name`, async (c) => {
      const job = runnerJob(c, hub);
      const owner = c.req.query("owner");
      if (owner !== undefined && owner !== "team" && owner !== "bot")
        throw new AppError("invalid", "owner 只能是 team 或 bot");
      const bundle = await skills.bundle(job.botId, c.req.param("name"), owner);
      return c.json(bundle satisfies SkillBundle);
    });
}
