/** 共享表的网页与 Bot 写入在同一个事务内校验，整批成功后通知其他页面。 */
import {
  tableDefinitionSchema,
  type SharedTable,
  type TableChange,
  type TableDefinition,
  type Member,
} from "@minibot/protocol/api";
import { z } from "zod";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { AppError } from "#core/errors.ts";
import * as repo from "./tables.repository.ts";
import { presentRow } from "./tables.presenter.ts";

function normalize(
  columns: TableDefinition["columns"],
  members: Member[],
  cells: Record<string, string>,
  index: number,
) {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(cells)) {
    const column = columns.find((c) => c.name === key);
    function invalid(reason: string): never {
      throw new AppError("invalid", `第 ${index + 1} 条记录的「${key}」${reason}`);
    }
    if (!column) return invalid("列不存在");
    const v = column.type === "text" ? value : value.trim();
    result[key] = v;
    if (!v) continue;
    switch (column.type) {
      case "date":
        if (!z.iso.date().safeParse(v).success) invalid("请用有效日期 YYYY-MM-DD");
        break;
      case "number":
        if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v) || !Number.isFinite(Number(v)))
          invalid("请填写数字");
        break;
      case "select":
        if (!column.options.includes(v)) invalid("请选择已有选项");
        break;
      case "link":
        if (!z.httpUrl().safeParse(v).success) invalid("请填写 HTTP 或 HTTPS 链接");
        break;
      case "member": {
        const found = members.filter((m) => m.id === v || m.email === v || m.name === v);
        if (found.length !== 1) invalid("请填写唯一的团队成员姓名或邮箱");
        result[key] = found[0]!.id;
        break;
      }
    }
  }
  return result;
}
/** 每次写入由调用方提供已认证的身份，成员名和 Bot 名保留当时的值。 */
export function createTablesService(db: Db, events: Events) {
  return {
    async list(): Promise<SharedTable[]> {
      const { tables, rows } = await repo.readTables(db);
      return tables.map(({ name, columns }) => ({
        name,
        columns,
        rows: rows.filter((r) => r.table === name).map(presentRow),
      }));
    },
    members: () => repo.members(db),
    async change(change: TableChange, actor: { botId: string } | { name: string }) {
      const saved = await db.transaction(async (tx) => {
        if (change.action === "create") {
          await repo.createTable(tx, change);
          return [];
        }
        const table = await repo.lockTable(tx, change.table);
        if (change.action === "column") {
          const parsed = tableDefinitionSchema.safeParse({
            ...table,
            columns: [...table.columns, change.column],
          });
          if (!parsed.success) throw new AppError("invalid", parsed.error.issues[0]!.message);
          await repo.setColumns(tx, parsed.data);
          return [];
        }
        const by = "botId" in actor ? `Bot · ${await repo.botName(tx, actor.botId)}` : actor.name;
        const members = await repo.members(tx);
        const clean = (cells: Record<string, string>, index: number) =>
          normalize(table.columns, members, cells, index);
        if (change.action === "update")
          return repo.patchRow(tx, table.name, by, change.id, clean(change.cells, 0));
        return repo.insertRows(tx, table.name, by, change.rows.map(clean));
      });
      events.publish({ type: "changed", resource: "tables" });
      return saved.map(presentRow);
    },
  };
}
/** 网页接口与工具共享的服务。 */
export type TablesService = ReturnType<typeof createTablesService>;
