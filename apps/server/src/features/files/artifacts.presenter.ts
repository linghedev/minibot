/** 用对话、作者和文件名区分同名文件。文档始终按文档编号归组。 */
import { createHash } from "node:crypto";
import type { Artifact, ArtifactVersion } from "@minibot/protocol/api";
import type { artifactRows } from "./artifacts.repository.ts";
import { fileRef } from "./files.presenter.ts";

type Rows = Awaited<ReturnType<typeof artifactRows>>;
type Source = Omit<Rows["cards"][number], "parts"> | Rows["attachments"][number];
function context(row: Source | undefined) {
  const source =
    row?.chatId && row.messageId
      ? {
          chatId: row.chatId,
          messageId: row.messageId,
          name: row.chatName ?? row.chatBotName ?? "对话",
          botId: row.chatBot,
        }
      : null;
  const initiator = row?.member ?? (row?.origin?.kind === "routine" ? "例行任务" : null);
  return { source, initiator };
}

/** 文件链接按文件编号定位，版本序号只用于展示。 */
export function presentArtifacts(rows: Rows): Artifact[] {
  const groups = new Map<string, Artifact>();
  const projects = new Map(rows.projects.map((p) => [p.key, p.project]));
  function add(identity: string[], version: ArtifactVersion) {
    const key = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
    const group = groups.get(key) ?? { key, project: projects.get(key) ?? "", versions: [] };
    group.versions.push(version);
    groups.set(key, group);
  }
  for (const row of rows.attachments) {
    const file = fileRef(row.file);
    add(
      [
        "file",
        row.chatId ?? file.id,
        row.botId ? "bot" : "member",
        row.botId ?? row.author ?? file.id,
        file.name,
      ],
      {
        id: file.id,
        title: file.name,
        createdAt: row.at.getTime(),
        botId: row.botId,
        botName: row.botName,
        ...context(row),
        content: { kind: "file", file },
      },
    );
  }
  const links = new Map<string, Source>();
  for (const card of rows.cards)
    for (const part of card.parts) {
      for (const key of [part.docId, part.docId + "@" + part.seq])
        if (!links.has(key)) links.set(key, card);
    }
  const titles = new Map(rows.docs.map((d) => [d.id, d.title]));
  for (const row of [
    ...rows.docs.map((d) => ({
      id: d.id,
      botId: d.originalId ?? d.botId,
      botName: d.originalName ?? d.botName,
      seq: 1,
      createdAt: d.createdAt,
    })),
    ...rows.commits,
  ]) {
    const id = row.id + "@" + row.seq;
    const member = row.botId.startsWith("member-");
    const { source, initiator } = context(links.get(id) ?? links.get(row.id));
    add(["doc", row.id], {
      id,
      title: titles.get(row.id)!,
      createdAt: row.createdAt.getTime(),
      source,
      initiator: member ? row.botName : initiator,
      botId: member ? null : row.botId,
      botName: member ? null : row.botName,
      content: { kind: "doc", docId: row.id, seq: row.seq },
    });
  }
  for (const group of groups.values())
    group.versions.sort((a, b) =>
      a.content.kind === "doc" && b.content.kind === "doc"
        ? b.content.seq - a.content.seq
        : b.createdAt - a.createdAt || b.id.localeCompare(a.id),
    );
  return [...groups.values()].toSorted(
    (a, b) => b.versions[0]!.createdAt - a.versions[0]!.createdAt,
  );
}
