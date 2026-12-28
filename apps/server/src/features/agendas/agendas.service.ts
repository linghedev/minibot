/** 全队共享议程。按会议串行修改，提交后通知所有在线成员。 */
import { randomUUID } from "node:crypto";
import { changeAgenda, type AgendaChange, type CreateAgenda } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import type { AccountService } from "#features/account/account.service.ts";
import { presentAgenda } from "./agendas.presenter.ts";
import { insertAgenda, listAgendas, lockAgenda, saveAgenda } from "./agendas.repository.ts";

/** 参会名单只作展示，团队任何成员都可补充议题。 */
export function createAgendaService({
  db,
  events,
  account,
}: {
  db: Db;
  events: Events;
  account: AccountService;
}) {
  const publish = () => events.publish({ type: "changed", resource: "agendas" });
  return {
    async list() {
      return (await listAgendas(db)).map(presentAgenda);
    },
    async create({ title, startsAt, memberIds }: CreateAgenda) {
      const members = await account.listMembers();
      const ids = new Set(memberIds);
      const participants = members
        .filter((m) => ids.has(m.id))
        .map(({ id, name }) => ({ id, name }));
      if (participants.length !== ids.size)
        throw new AppError("invalid", "参与人已离开团队，请重新选择");
      const row = await insertAgenda(db, { title, startsAt: new Date(startsAt), participants });
      publish();
      return presentAgenda(row);
    },
    async change(id: string, change: AgendaChange) {
      const result = await db.transaction(async (tx) => {
        const row = await lockAgenda(tx, id);
        if (!row) throw new AppError("not-found", "没有这场会议");
        if (row.closed && change.action !== "close")
          throw new AppError("conflict", "会议已结束，请先重新打开议程");
        const updated = changeAgenda(presentAgenda(row), change, randomUUID);
        if (!updated) throw new AppError("not-found", "没有这个讨论项");
        await saveAgenda(tx, id, updated);
        return updated;
      });
      publish();
      return result;
    },
  };
}
