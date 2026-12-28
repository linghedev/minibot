/**
 * 登录成员的文档路由与外部访问路由。二者不共用缓存或请求，外部页面不装载团队外框。
 * 仅首次读取或版本缺口需要取快照，后续通过阅读视图同步确认后的增量。
 */
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { Loading, LoadError, NotFound, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  docMutations,
  docQueries,
  tableReader,
  submitIntent,
  submitShared,
  visitorKey,
} from "#lib/docs/queries.ts";
import { ApiFailure, errorText } from "#lib/errors.ts";
import { DocPlaceholder, DocumentView, Reader } from "#views/docs/reader.tsx";
import { Share } from "#views/docs/share.tsx";
import { HistoryView } from "#views/docs/history.tsx";
import { useHistoryPanel } from "#lib/docs/history.ts";
import { LoginView } from "#views/auth/onboarding.tsx";
import { useCanvas } from "#lib/docs/canvas.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { useSendMessage } from "#lib/chats/queries.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { useLogin } from "#lib/account/queries.ts";

const emptyThreads: never[] = [];

/** 团队内文档可通过 seq 固定在一次发布。 */
export function DocPage() {
  const id = useParams().docId!;
  const [params] = useSearchParams();
  const seq = params.has("seq") ? Number(params.get("seq")) : undefined;
  if (seq !== undefined && (!Number.isSafeInteger(seq) || seq <= 0))
    return (
      <DocPlaceholder>
        <NotFound what="留档版本" />
      </DocPlaceholder>
    );
  return <TeamDoc key={id + "-" + seq} id={id} seq={seq} />;
}

function HistoryPage({
  id,
  initial,
  onReturn,
}: {
  id: string;
  initial: number;
  onReturn: () => void;
}) {
  const [selected, select] = useState(initial);
  const client = useQueryClient();
  const timeline = useInfiniteQuery(docQueries.history(id));
  const page = useQuery(docQueries.revision(id, selected));
  const latest = timeline.data?.pages[0]?.latest ?? initial;
  const items = timeline.data?.pages.flatMap((result) => result.items) ?? [];
  // 由旧留档进入，或在查看期间涌入新记录时，单独读取当前选项，避免逐页加载到该时间。
  const outside = items.length > 0 && !items.some((item) => item.seq === selected);
  const entry = useQuery({ ...docQueries.historyItem(id, selected), enabled: outside });
  const issue =
    page.error ??
    (outside && entry.error ? entry.error : timeline.isFetchNextPageError ? null : timeline.error);
  return (
    <HistoryView
      docId={id}
      selected={selected}
      latest={latest}
      items={items}
      extra={outside ? (entry.data ?? undefined) : undefined}
      revision={page.data}
      more={
        timeline.hasNextPage
          ? {
              pending: timeline.isFetchingNextPage,
              error: timeline.isFetchNextPageError ? errorText(timeline.error) : undefined,
              load: () => void timeline.fetchNextPage({ cancelRefetch: false }),
            }
          : undefined
      }
      error={issue ? errorText(issue) : undefined}
      onRetry={() => {
        void page.refetch();
        void timeline.refetch();
        if (outside) void entry.refetch();
      }}
      onReturn={onReturn}
      onSelect={select}
      onRestore={docMutations(client, id).restore}
    />
  );
}

function TeamDoc({ id, seq }: { id: string; seq: number | undefined }) {
  const client = useQueryClient();
  const result = useQuery(docQueries.read(id, seq));
  const canvas = useCanvas(id, !seq);
  const panel = useHistoryPanel();
  const comments = useQuery({ ...docQueries.comments(id), enabled: !seq });
  const session = useQuery(accountQueries.session()).data;
  const members = useQuery({ ...accountQueries.members(), enabled: !seq });
  const bots = useQuery({ ...botQueries.list(), enabled: !seq });
  const [choice, choose] = useState("");
  const mentioned = new Set(
    comments.data
      ?.filter((t) => !t.resolved)
      .flatMap((t) => t.messages.flatMap((m) => m.mentions?.bots ?? [])),
  );
  const bot =
    bots.data?.find((b) => b.id === choice) ??
    bots.data?.find((b) => mentioned.size === 1 && mentioned.has(b.id)) ??
    bots.data?.find((b) => b.id === result.data?.info.maintainer) ??
    bots.data?.[0];
  const send = useSendMessage(bot?.chatId ?? "");
  const readTable = useMemo(() => tableReader(client, id), [client, id]);
  const [sharing, show] = useState(false);
  const links = useQuery({ ...docQueries.shares(id), enabled: sharing });
  const actions = docMutations(client, id);
  if (result.error instanceof ApiFailure && [404, 410].includes(result.error.status))
    return (
      <DocPlaceholder>
        <NotFound what="文档" />
      </DocPlaceholder>
    );
  if (!result.data)
    return (
      <DocPlaceholder>
        {result.error ? (
          <LoadError
            what="文档"
            error={errorText(result.error)}
            onRetry={() => void result.refetch()}
          />
        ) : (
          <Loading />
        )}
      </DocPlaceholder>
    );
  return (
    <DocumentView
      canvas={seq ? undefined : canvas}
      page={result.data}
      review={
        seq
          ? undefined
          : {
              threads: comments.data ?? emptyThreads,
              me: session?.state === "signedIn" ? session.member.id : undefined,
              loading: comments.isPending,
              error: comments.error ? errorText(comments.error) : undefined,
              retry: () => void comments.refetch(),
              members: members.data ?? [],
              bots: bots.data ?? [],
              bot,
              choose,
              write: actions.comment,
              send: async (text) => (await send.mutateAsync({ text })).id,
              previous: async (anchor) =>
                (await client.fetchQuery(docQueries.revision(id, anchor.seq))).snapshot.nodes[
                  anchor.nodeId
                ]?.props.text,
            }
      }
      history={{
        ...panel,
        content: (
          <HistoryPage
            id={id}
            initial={result.data.snapshot.seq}
            onReturn={() => panel.toggle(false)}
          />
        ),
      }}
      readTable={readTable}
      seq={seq}
      error={result.error ? errorText(result.error) : undefined}
      share={
        <Share
          doc={result.data.snapshot}
          seq={seq}
          onOpen={show}
          controls={{
            ...actions,
            links: links.data ?? [],
            error: links.error ? errorText(links.error) : undefined,
          }}
        />
      }
      onRequest={(intent, version) => submitIntent(client, id, intent, version)}
    />
  );
}

function Visitor({ token }: { token: string }) {
  const [visitor] = useState(() => visitorKey(token));
  const [password, setPassword] = useState("");
  const [access, enter] = useState({ attempt: 0, password: "" });
  const credentials = { visitor, password: access.password || undefined };
  const result = useQuery(docQueries.shared(token, credentials, access.attempt));
  const login = useLogin();
  function retry() {
    enter({ attempt: access.attempt + 1, password });
  }
  if (result.error) {
    const problem = errorText(result.error);
    if (problem.includes("登录"))
      return (
        <LoginView
          mode="login"
          hostBotId={PLACEHOLDER_BOT_ID}
          pending={login.isPending}
          error={login.error ? errorText(login.error) : undefined}
          onSubmit={(input) => login.mutate(input, { onSuccess: retry })}
        />
      );
    if (problem.includes("口令"))
      return (
        <main className="grid min-h-dvh place-items-center bg-background px-5">
          <form
            className="flex w-full max-w-sm flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              retry();
            }}
          >
            <h1 className="text-headline-md">打开分享文档</h1>
            <Input
              type="password"
              autoComplete="current-password"
              placeholder="访问口令"
              aria-label="访问口令"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {access.attempt > 0 && (
              <p role="alert" className="text-body-sm text-destructive">
                {problem}
              </p>
            )}
            <Button type="submit" disabled={!password}>
              查看文档
            </Button>
          </form>
        </main>
      );
    return <LoadError what="分享文档" error={problem} onRetry={() => void result.refetch()} />;
  }
  const data = result.data;
  if (!data?.snapshot) return <Loading />;
  return (
    <main className="h-dvh overflow-auto bg-background">
      <div className="mx-auto max-w-page space-y-8 px-5 py-10 md:px-10">
        <h1 className="text-headline-lg">{data.snapshot.title}</h1>
        <Reader
          snapshot={data.snapshot}
          external
          receipts={data.receipts}
          disabled={data.disabled}
          onRequest={
            data.readonly
              ? undefined
              : async (intent, version) => {
                  try {
                    return await submitShared(token, credentials, intent, version);
                  } finally {
                    void result.refetch();
                  }
                }
          }
        />
      </div>
    </main>
  );
}

/** 随链接更换访问者空间，匿名访问不会发起团队资源请求。 */
export function SharedDocPage() {
  const token = useParams().token!;
  return <Visitor key={token} token={token} />;
}
