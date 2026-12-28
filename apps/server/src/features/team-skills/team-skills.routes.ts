/** 团队成员登录后可以浏览、修改和运行技能。发起人从登录会话取得。 */
import { Hono } from "hono";
import { teamSkillSchema, runTeamSkillSchema } from "@minibot/protocol/api";
import { parseBody } from "#core/http/body.ts";
import { currentMember, type ApiEnv } from "#core/http/env.ts";
import type { createTeamSkillsService } from "./team-skills.service.ts";

/** 复制和新建使用相同入口，复制不带原技能的运行记录。 */
export function createTeamSkillsRoutes(service: ReturnType<typeof createTeamSkillsService>) {
  return new Hono<ApiEnv>()
    .get("/team-skills", async (c) => c.json(await service.list()))
    .post("/team-skills", async (c) =>
      c.json(await service.save(await parseBody(c, teamSkillSchema))),
    )
    .put("/team-skills/:id", async (c) =>
      c.json(await service.save(await parseBody(c, teamSkillSchema), c.req.param("id"))),
    )
    .post("/team-skills/:id/run", async (c) =>
      c.json(
        await service.run(
          c.req.param("id"),
          await parseBody(c, runTeamSkillSchema),
          currentMember(c),
        ),
      ),
    );
}
