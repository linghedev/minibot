/** 回顾设计稿在页面内模拟提交和整理，刷新后还原。 */
import type { Retro } from "@minibot/protocol/api";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { usePaths } from "#lib/paths.ts";
import { RetroBoard, RetroList } from "#views/retros.tsx";
import { useDesign } from "./store.ts";
/** 初始记录展示匿名条目和已分配的行动。 */
export function DesignRetros() {
  const { members, meId } = useDesign();
  const me = members.find((m) => m.id === meId)!;
  const { retroId } = useParams();
  const paths = usePaths(),
    navigate = useNavigate();
  const base = { hostId: me.id, hostName: me.name, version: 0, published: false };
  const [rows, setRows] = useState<Retro[]>([
    {
      ...base,
      id: "demo",
      title: "十二月第二轮迭代",
      start: "2026-12-14",
      end: "2026-12-27",
      entries: [
        {
          id: "127ab116-8e1b-48fc-b9b4-cd611c2a23d0",
          kind: "good",
          text: "每次发布前都有人试跑安装步骤。",
          author: me.name,
          count: 1,
          status: "todo",
          owner: null,
        },
        {
          id: "127ab116-8e1b-48fc-b9b4-cd611c2a23d1",
          kind: "improve",
          text: "更新日志里缺少升级说明。",
          author: null,
          count: 2,
          status: "todo",
          owner: null,
        },
        {
          id: "127ab116-8e1b-48fc-b9b4-cd611c2a23d2",
          kind: "action",
          text: "给发布模板加上升级清单。",
          author: me.name,
          count: 1,
          status: "doing",
          owner: me,
        },
      ],
    },
  ]);
  const row = rows.find((r) => r.id === retroId);
  if (!row)
    return (
      <RetroList
        rows={rows}
        create={async (body) => {
          const id = crypto.randomUUID();
          setRows([{ ...base, ...body, id, entries: [] }, ...rows]);
          void navigate(paths.retro(id));
        }}
      />
    );
  return (
    <RetroBoard
      row={row}
      members={members}
      me={me.id}
      change={async (body) => {
        const copy = structuredClone(row);
        if (body.op === "publish") copy.published = true;
        else if (body.op === "add")
          copy.entries.push({
            id: crypto.randomUUID(),
            text: body.text,
            kind: body.kind,
            author: body.anonymous ? null : me.name,
            count: 1,
            status: "todo",
            owner: null,
          });
        else {
          const target = copy.entries.find((e) => e.id === body.id)!;
          const other = copy.entries.find((e) => e.id === body.mergeId);
          if (other) {
            target.count += other.count;
            target.author = target.author && other.author ? "团队整理" : null;
            copy.entries = copy.entries.filter((e) => e !== other);
          }
          Object.assign(target, {
            kind: body.kind,
            text: body.text,
            status: body.status,
            owner: members.find((m) => m.id === body.ownerId) ?? null,
          });
        }
        setRows(rows.map((r) => (r === row ? copy : r)));
      }}
    />
  );
}
