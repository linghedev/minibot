/** 回顾由发起人整理。只存展示所需的署名，任何成员都可以匿名追加内容。 */
import { randomUUID } from "node:crypto";
import type { Member, NewRetro, Retro, RetroChange } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import * as repo from "./retros.repository.ts";
import { presentRetro as present } from "./retros.presenter.ts";

async function editEntry(tx: Executor, row: Retro, body: Extract<RetroChange, { op: "edit" }>) {
  const entry = row.entries.find((e) => e.id === body.id);
  if (!entry) throw new AppError("not-found", "条目不存在");
  if (body.mergeId) {
    const other = row.entries.find((e) => e.id === body.mergeId);
    if (!other || other === entry || entry.kind !== other.kind)
      throw new AppError("invalid", "请选择同一分类的另一条内容");
    entry.count += other.count;
    entry.author = entry.author && other.author ? "团队整理" : null;
    row.entries = row.entries.filter((e) => e !== other);
  }
  entry.kind = body.kind;
  entry.text = body.text;
  entry.owner = null;
  entry.status = entry.kind === "action" ? body.status : "todo";
  if (entry.kind === "action" && body.ownerId !== null) {
    const owner = await repo.owner(tx, body.ownerId);
    if (!owner) throw new AppError("invalid", "负责人不在团队中");
    entry.owner = owner;
  }
}

/** 写入成功后通知其他成员刷新列表和打开的回顾。 */
export function createRetrosService(db: Db, events: Events) {
  function changed(row: Parameters<typeof present>[0]) {
    events.publish({ type: "changed", resource: "retros" });
    return present(row);
  }
  return {
    async list() {
      return (await repo.list(db)).map(present);
    },
    async create(member: Member, body: NewRetro) {
      return changed(await repo.insert(db, member, body));
    },
    async change(member: Member, id: string, body: RetroChange) {
      return changed(
        await db.transaction(async (tx) => {
          const row = await repo.lock(tx, id);
          if (!row) throw new AppError("not-found", "没有这次回顾");
          if (row.published) throw new AppError("conflict", "正式回顾不能修改");
          if (body.op === "add") {
            row.entries.push({
              id: randomUUID(),
              kind: body.kind,
              text: body.text,
              author: body.anonymous ? null : member.name,
              count: 1,
              owner: null,
              status: "todo",
            });
          } else {
            if (row.hostId !== member.id)
              throw new AppError("invalid", "只有主持人可以整理和确认回顾");
            if (body.version !== row.version)
              throw new AppError("conflict", "回顾有更新，请重新打开后确认");
            if (body.op === "publish") {
              if (!row.entries.length) throw new AppError("invalid", "请先添加回顾内容");
              row.published = true;
            } else {
              await editEntry(tx, row, body);
            }
          }
          return repo.save(tx, row);
        }),
      );
    },
  };
}
