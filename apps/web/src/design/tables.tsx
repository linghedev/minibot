/** 设计稿在内存中保留表格修改，刷新后恢复样例。 */
import { useState } from "react";
import type { SharedTable, TableChange } from "@minibot/protocol/api";
import { TablesView } from "#views/tables.tsx";
import { useDesign } from "./store.ts";
/** 和真实页面共用表格、筛选与 CSV 操作。 */
export function DesignTables() {
  const { members, meId } = useDesign();
  const [tables, setTables] = useState<SharedTable[]>(() => [
    {
      name: "需求池",
      columns: [
        { name: "需求", type: "text", options: [] },
        { name: "阶段", type: "select", options: ["待评估", "进行中"] },
        { name: "负责人", type: "member", options: [] },
      ],
      rows: [
        {
          id: 1,
          cells: { 需求: "搜索历史对话", 阶段: "待评估", 负责人: meId },
          updatedBy: "示例",
          updatedAt: Date.now(),
        },
      ],
    },
  ]);
  async function save(change: TableChange) {
    const next = structuredClone(tables);
    if (change.action === "create") next.push({ ...change, rows: [] });
    else {
      const table = next.find((t) => t.name === change.table)!;
      const stamp = { updatedBy: members.find((m) => m.id === meId)!.name, updatedAt: Date.now() };
      if (change.action === "column") table.columns.push(change.column);
      else if (change.action === "add") {
        for (const cells of change.rows)
          table.rows.push({ id: table.rows.length + 1, cells, ...stamp });
      } else {
        const row = table.rows.find((r) => r.id === change.id)!;
        Object.assign(row, stamp, { cells: { ...row.cells, ...change.cells } });
      }
    }
    setTables(next);
  }
  return <TablesView tables={tables} members={members} save={save} />;
}
