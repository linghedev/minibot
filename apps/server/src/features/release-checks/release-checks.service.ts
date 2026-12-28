/** 发布检查只记录团队的确认结果。结束后冻结清单和署名。 */
import { randomUUID } from "node:crypto";
import {
  releaseTemplate,
  type Member,
  type ReleaseChange,
  type ReleaseCheck,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { findCheck, insertCheck, listChecks, updateCheck } from "./release-checks.repository.ts";

function present({
  id,
  title,
  date,
  revision,
  items,
  finishedAt,
}: Awaited<ReturnType<typeof insertCheck>>): ReleaseCheck {
  return { id, title, date, revision, items, finishedAt: finishedAt?.getTime() ?? null };
}
function stale() {
  return new AppError("conflict", "清单已更新，请核对最新内容后重试");
}

/** 包括已结束的清单。 */
export async function listReleases(db: Db) {
  return (await listChecks(db)).map(present);
}

/** 只允许在最新版本上操作，改写检查项标题后需要重新确认。 */
export async function changeRelease(db: Db, member: Member, change: ReleaseChange) {
  if (change.kind === "create") {
    const items = change.template
      ? releaseTemplate.map((title) => ({
          id: randomUUID(),
          title,
          required: true,
          note: "",
          checked: null,
        }))
      : [];
    return present(
      await insertCheck(db, { id: randomUUID(), date: change.date, title: change.title, items }),
    );
  }
  const row = await findCheck(db, change.id);
  if (!row) throw new AppError("not-found", "找不到发布清单");
  if (row.finishedAt) throw new AppError("conflict", "发布检查已结束");
  if (row.revision !== change.revision) throw stale();
  const items = row.items;
  if (change.kind === "finish") {
    if (!items.length || items.some((item) => !item.checked))
      throw new AppError("conflict", "请先完成所有检查项");
    row.finishedAt = new Date();
  } else if (change.kind === "add") {
    items.push({ ...change.fields, id: randomUUID(), checked: null });
  } else {
    const item = items.find((entry) => entry.id === change.itemId);
    if (!item) throw new AppError("not-found", "找不到检查项");
    switch (change.kind) {
      case "remove":
        items.splice(items.indexOf(item), 1);
        break;
      case "edit":
        if (item.title !== change.fields.title) item.checked = null;
        Object.assign(item, change.fields);
        break;
      case "check":
        if (change.done === Boolean(item.checked)) return present(row);
        item.checked = change.done ? { id: member.id, name: member.name, at: Date.now() } : null;
        break;
    }
  }
  const updated = await updateCheck(db, row);
  if (!updated) throw stale();
  return present(updated);
}
