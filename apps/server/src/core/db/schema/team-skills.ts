/** 可填写的团队任务模板。执行记录随请求消息写入，Bot 删除后仍保留当时的参数和发起人。 */
import type { TeamSkillBody } from "@minibot/protocol/api";
import { pgTable, jsonb, text } from "drizzle-orm/pg-core";
import { id, createdAt, time } from "./columns.ts";

/** 示例使用固定编号，成员创建的技能由数据库访问层生成编号。 */
export const teamSkills = pgTable("team_skills", {
  id: id(),
  body: jsonb("body").$type<TeamSkillBody>().notNull(),
  updatedAt: time("updated_at").defaultNow().notNull(),
});
/** 主键是请求消息编号，结果按回复中的引用查找。 */
export const teamSkillRuns = pgTable("team_skill_runs", {
  id: text("id").primaryKey(),
  skillId: text("skill_id")
    .notNull()
    .references(() => teamSkills.id),
  member: text("member").notNull(),
  memberId: text("member_id").notNull(),
  botId: text("bot_id").notNull(),
  fields: jsonb("fields").$type<TeamSkillBody["fields"]>().notNull(),
  createdAt: createdAt(),
});
