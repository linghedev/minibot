/** 一场会议的议程存一行，事务锁住该行后再调整讨论顺序。 */
import type { Agenda } from "@minibot/protocol/api";
import { boolean, jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { id, time } from "./columns.ts";

/** 成员离队后，历史议程仍显示参会时的姓名。 */
export const agendas = pgTable("meeting_agendas", {
  id: id(),
  title: text("title").notNull(),
  startsAt: time("starts_at").notNull(),
  participants: jsonb("participants").$type<Agenda["participants"]>().notNull(),
  items: jsonb("items").$type<Agenda["items"]>().notNull().default([]),
  closed: boolean("closed").notNull().default(false),
});
