/** 整理和审核会议。正式列表由确认状态决定，编辑已确认内容需重新审核。 */
import { randomUUID } from "node:crypto";
import type { CreateMeeting, ReviewMeeting } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { extractMeeting } from "./extract.ts";
import { presentMeeting, summarizeMeeting } from "./meetings.presenter.ts";
import { findMeeting, insertMeeting, listMeetings, saveItems } from "./meetings.repository.ts";

/** 同一份会议的并发审核返回冲突，调用方需要重读。 */
export function createMeetingsService(db: Db) {
  async function get(id: string) {
    const row = await findMeeting(db, id);
    if (!row) throw new AppError("not-found", "没有这份会议记录");
    return presentMeeting(row);
  }
  return {
    get,
    async list() {
      return (await listMeetings(db)).map(summarizeMeeting);
    },
    async create(input: CreateMeeting) {
      const { title, items } = extractMeeting(input);
      return presentMeeting(await insertMeeting(db, { ...input, title }, items));
    },
    async review(id: string, { change, revision }: ReviewMeeting) {
      const meeting = await get(id);

      if (meeting.revision !== revision) throw conflict();
      const items = meeting.items;
      if (change.action === "add") {
        items.push({ ...change.item, id: randomUUID(), confirmed: false, done: false });
      } else {
        const index = items.findIndex((i) => i.id === change.id);
        const entry = items[index];
        if (!entry) throw new AppError("not-found", "没有这条会议内容");
        switch (change.action) {
          case "confirm":
            entry.confirmed = true;
            break;
          case "delete":
            items.splice(index, 1);
            break;
          case "edit":
            items[index] = { ...change.item, id: entry.id, confirmed: false, done: false };
            break;
          case "toggle":
            if (entry.kind !== "task" || !entry.confirmed)
              throw new AppError("invalid", "只能更新已确认的待办");
            entry.done = !entry.done;
            break;
        }
      }
      const saved = await saveItems(db, id, revision, items);
      if (!saved) throw conflict();
      return presentMeeting(saved);
    },
  };
}

const conflict = () => new AppError("conflict", "会议记录已更新，请刷新后重试");
