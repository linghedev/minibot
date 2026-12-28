/** 按表名和固定行号操作，工具回执只列出已提交的记录。 */
import type { CallArgs } from "@minibot/protocol";
import type { CallSource } from "#core/hub/hub.ts";
import { AppError } from "#core/errors.ts";
import type { TablesService } from "./tables.service.ts";
/** 读取时把成员 ID 换成姓名，写入时使用任务所属 Bot 的身份。 */
export async function tableTool(
  service: TablesService,
  source: CallSource,
  args: CallArgs["shared_table"],
) {
  if (args.action === "list")
    return JSON.stringify((await service.list()).map(({ name, columns }) => ({ name, columns })));
  if (args.action === "read") {
    const table = (await service.list()).find((t) => t.name === args.table);
    if (!table) throw new AppError("not-found", "没有这个数据表");
    const members = await service.members();
    const rows = table.rows
      .map(({ id, cells }) => ({
        id,
        cells: Object.fromEntries(
          table.columns.map((c) => {
            const v = cells[c.name] ?? "";
            return [c.name, c.type === "member" ? (members.find((m) => m.id === v)?.name ?? v) : v];
          }),
        ),
      }))
      .filter(
        (r) =>
          !args.query ||
          Object.values(r.cells).some((v) => v.includes(args.query!)) ||
          String(r.id) === args.query,
      );
    return JSON.stringify({ columns: table.columns, rows });
  }
  const rows = await service.change(args, { botId: source.botId });
  return `「${args.table}」已${args.action === "add" ? "新增" : "更新"} ${rows.map((r) => "#" + r.id).join("、")}\n${JSON.stringify(args.action === "add" ? args.rows : args.cells)}`;
}
