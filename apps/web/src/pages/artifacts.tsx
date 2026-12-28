/** 目录按需加载选中版本的正文。交给 Bot 时复制具体版本，原附件不可再次绑定到消息。 */
import type { ReactNode } from "react";
import type { DocSnapshot } from "@minibot/doc";
import type { ArtifactVersion } from "@minibot/protocol/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { api } from "#lib/api.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { docQueries } from "#lib/docs/queries.ts";
import { downloadDoc } from "#lib/docs/exports.ts";
import { fileQueries, fetchPreview, uploadFile } from "#lib/files/queries.ts";
import { randomId } from "#lib/id.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { ArtifactsView } from "#views/artifacts.tsx";

/** 所有成员共用同一项目目录。 */
export function ArtifactsPage() {
  const client = useQueryClient(),
    navigate = useNavigate(),
    paths = usePaths();
  const items = useQuery(fileQueries.artifacts()),
    bots = useQuery(botQueries.list());
  if (!items.data || !bots.data) {
    const failed = [items, bots].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="产物库"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  async function revision(content: Extract<ArtifactVersion["content"], { kind: "doc" }>) {
    return (await client.fetchQuery(docQueries.revision(content.docId, content.seq))).snapshot;
  }
  return (
    <ArtifactsView
      items={items.data}
      bots={bots.data}
      onSave={async (body) => {
        await api("PUT /api/artifacts/project", { body });
        await items.refetch();
      }}
      renderBody={(version, show) => (
        <VersionBody
          version={version}
          show={show}
          read={async () => {
            const { content } = version;
            if (content.kind === "doc") {
              const snapshot = await revision(content);
              return {
                snapshot,
                text: (await import("@minibot/doc/archive")).markdownDoc(snapshot),
              };
            }
            const { file } = content;
            if (file.preview === "mdoc") {
              const snapshot = await client.fetchQuery(fileQueries.archive(file.id));
              return { text: (await import("@minibot/doc/archive")).markdownDoc(snapshot) };
            }
            if (file.preview && ["markdown", "text", "html"].includes(file.preview))
              return { text: await client.fetchQuery(fileQueries.text(file.id)) };
            return {};
          }}
        />
      )}
      onDownload={(snapshot) => downloadDoc(snapshot, "mdoc")}
      onSend={async (version, bot, instruction) => {
        const { content } = version;
        const signal = new AbortController().signal;
        const file =
          content.kind === "file"
            ? new File(
                [await (await fetchPreview(content.file.id, signal)).blob()],
                content.file.name,
                { type: content.file.mime },
              )
            : new File(
                [await (await import("@minibot/doc/archive")).packDoc(await revision(content))],
                version.title.replace(/[\\/:*?"<>|]/g, "_") + ".mdoc",
                { type: "application/zip" },
              );
        const attachment = await uploadFile(file, () => undefined, signal);
        const reference =
          content.kind === "doc"
            ? "《" + version.title + "》第 " + content.seq + " 版（文档 ID " + content.docId + "）"
            : "《" + file.name + "》";
        await api("POST /api/chats/:id/messages", {
          params: { id: bot.chatId },
          body: {
            text: "请以附件中的" + reference + "为基础继续修改。\n" + instruction,
            attachments: [attachment.id],
            clientMessageId: randomId(),
            deviceTargets: [],
          },
        });
        await client.invalidateQueries({ queryKey: chatQueries.messages(bot.chatId).queryKey });
        void navigate(paths.bot(bot.id));
      }}
    />
  );
}

type Body = { text?: string; snapshot?: DocSnapshot };
function VersionBody({
  version,
  show,
  read,
}: {
  version: ArtifactVersion;
  show: (body: Body) => ReactNode;
  read: () => Promise<Body>;
}) {
  const query = useQuery({
    queryKey: ["artifact-body", version.id],
    queryFn: read,
    staleTime: Infinity,
    gcTime: 0,
  });
  if (query.data) return show(query.data);
  return query.isError ? (
    <LoadError what="版本" error={errorText(query.error)} onRetry={() => void query.refetch()} />
  ) : (
    <Loading />
  );
}
