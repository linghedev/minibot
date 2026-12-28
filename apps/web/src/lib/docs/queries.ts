/**
 * 资料库以交付时间翻页，阅读器以提交序号补拉。初读和增量之间允许收到重复提示，
 * 缺页时回到当前快照。分享页用单独的访问者身份、缓存和错误处理。
 */
import {
  compileDoc,
  replayChanges,
  windowable,
  type Change,
  type DocIntent,
  type TableReader,
} from "@minibot/doc";
import type { ApiBody, DocPage, DocShare, SharedPage } from "@minibot/protocol/api";
import { infiniteQueryOptions, queryOptions, type QueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import { fileQueries } from "#lib/files/queries.ts";
import { randomId } from "#lib/id.ts";
import { errorText } from "#lib/errors.ts";

type ReadPage = DocPage & { batch?: Change[] };
type Visitor = ApiBody<"POST /api/shared/:token">;

/** 文档相关的查询键与读取函数。每次重取只从缓存里最后确认的位置往后拉。 */
export const docQueries = {
  library: (botId: string | undefined, q: string | undefined, trash: boolean) =>
    infiniteQueryOptions({
      queryKey: [...fileQueries.allDeliverables(), "docs", botId, q, trash],
      initialPageParam: 0,
      queryFn: ({ pageParam }) =>
        api("GET /api/docs", {
          query: { botId, q, trash: trash ? "1" : undefined, limit: 50, offset: pageParam },
        }),
      getNextPageParam: (page, pages) => (page.length === 50 ? pages.length * 50 : undefined),
    }),
  comments: (id: string) =>
    queryOptions({
      queryKey: ["docs", "read", id, "live", "comments"],
      staleTime: 0,
      queryFn: () => api("GET /api/docs/:id/comments", { params: { id } }),
    }),
  history: (id: string) =>
    infiniteQueryOptions({
      queryKey: ["docs", "read", id, "live", "history"],
      initialPageParam: undefined as number | undefined,
      staleTime: 0,
      gcTime: 0,
      queryFn: ({ pageParam }) =>
        api("GET /api/docs/:id/history", { params: { id }, query: { before: pageParam } }),
      getNextPageParam: (page) => page.before,
    }),
  historyItem: (id: string, seq: number) =>
    queryOptions({
      queryKey: ["docs", "read", id, "live", "entry", seq],
      gcTime: 0,
      queryFn: async () => {
        const result = await api("GET /api/docs/:id/history", {
          params: { id },
          query: { before: seq + 1, limit: 1 },
        });
        return result.items.find((item) => item.seq === seq) ?? null;
      },
    }),
  revision: (id: string, seq: number) =>
    queryOptions({
      queryKey: ["docs", "read", id, "revision", seq],
      staleTime: Infinity,
      gcTime: 0,
      enabled: seq > 0,
      queryFn: () => api("GET /api/docs/:id/revision", { params: { id }, query: { seq } }),
    }),
  permissions: (id: string) =>
    queryOptions({
      queryKey: ["docs", "permissions", id],
      staleTime: 0,
      queryFn: () => api("GET /api/docs/:id/permissions", { params: { id } }),
    }),
  shares: (id: string) =>
    queryOptions({
      queryKey: ["docs", "shares", id],
      queryFn: () => api("GET /api/docs/:id/shares", { params: { id } }),
    }),
  read: (id: string, seq?: number) => {
    const queryKey = ["docs", "read", id, seq ?? "live"] as const;
    return queryOptions({
      queryKey,
      staleTime: 0,
      refetchInterval: seq ? false : 45_000,
      queryFn: async ({ client, signal }): Promise<ReadPage> => {
        const current = client.getQueryData<ReadPage>(queryKey);
        const fetchPage = () =>
          api("GET /api/docs/:id", {
            params: { id },
            query: { seq, windows: seq ? undefined : "1" },
          });
        if (seq || !current) return fetchPage();
        let snapshot = current.snapshot;
        const batch: Change[] = [];
        for (;;) {
          signal.throwIfAborted();
          const windows = Object.keys(snapshot.datasets).filter(
            (key) => snapshot.datasets[key]!.window !== undefined,
          );
          const updates = windows.length
            ? await api("POST /api/docs/:id/sync", {
                params: { id },
                body: { since: snapshot.seq, windows },
              })
            : await api("GET /api/docs/:id/changes", {
                params: { id },
                query: { since: snapshot.seq },
              });
          if (updates.resetRequired || (updates.more && !updates.changes.length))
            return fetchPage();
          let cursor = snapshot.seq;
          const start = batch.length;
          for (const change of updates.changes) {
            if (change.seq <= cursor) continue;
            if (change.seq !== cursor + 1) return fetchPage();
            batch.push(change);
            cursor = change.seq;
          }
          if (updates.more && start === batch.length) return fetchPage();
          snapshot = replayChanges(snapshot, batch.slice(start));
          if (
            windows.length &&
            updates.changes.some(
              ({ delta }) => delta.manifest || delta.datasets || Object.keys(delta.nodes).length,
            )
          ) {
            const supported = windowable(snapshot);
            if (windows.some((key) => !supported.has(key))) return fetchPage();
          }
          const { info, receipts, disabled } = updates;
          if (!updates.more) return { snapshot, info, receipts, disabled, batch };
        }
      },
    });
  },
  shared: (token: string, credentials: Visitor, attempt: number) => {
    const queryKey = ["doc-link", token, attempt] as const;
    return queryOptions<SharedPage>({
      queryKey,
      gcTime: 0,
      refetchInterval: (query) => (query.state.error ? false : 5000),
      retry: false,
      queryFn: async ({ client }): Promise<SharedPage> => {
        const prior = client.getQueryData<SharedPage>(queryKey);
        try {
          const page = await api("POST /api/shared/:token", {
            params: { token },
            body: { ...credentials, since: prior?.snapshot?.seq },
          });
          return !page.snapshot && prior?.snapshot ? { ...page, snapshot: prior.snapshot } : page;
        } catch (error) {
          // 口令不对时也会返回 401，不能因此清除成员自己的登录态。
          throw new Error(errorText(error), { cause: error });
        }
      },
    });
  },
};

/** 同表相同窗口的请求共享一次查询。快于推送的新数据需等阅读器追上对应版本。 */
export function tableReader(client: QueryClient, id: string): TableReader {
  const read = docQueries.read(id);
  return async (query, signal) => {
    signal.throwIfAborted();
    const current = client.getQueryData(read.queryKey)?.snapshot;
    const page = await client.fetchQuery({
      queryKey: ["docs", "table", id, current?.datasets[query.dataset]?.window, query],
      gcTime: 10000,
      staleTime: 0,
      queryFn: () => api("POST /api/docs/:id/query", { params: { id }, body: query }),
    });
    signal.throwIfAborted();
    if (page.seq > (client.getQueryData(read.queryKey)?.snapshot.seq ?? 0)) {
      const next = await client.fetchQuery(read);
      if (next.snapshot.seq < page.seq) await client.invalidateQueries({ queryKey: read.queryKey });
    }
    return page;
  };
}

/** 业务请求提交后立刻拉取回执，后续依靠增量提示更新。 */
export async function submitIntent(
  client: QueryClient,
  id: string,
  intent: DocIntent,
  seq: number,
) {
  try {
    return await api("POST /api/docs/:id/request", { params: { id }, body: { ...intent, seq } });
  } finally {
    void client.invalidateQueries({ queryKey: ["docs", "read", id] });
  }
}

/** 分享动作只经外部投影入口提交。 */
export function submitShared(token: string, credentials: Visitor, intent: DocIntent, seq: number) {
  return api("POST /api/shared/:token/request", {
    params: { token },
    body: { ...credentials, intent: { ...intent, seq } },
  });
}

/** 团队操作在成功后作废对应资料库或授权列表。 */
export function docMutations(client: QueryClient, id: string) {
  return {
    async comment(body: ApiBody<"POST /api/docs/:id/comments">) {
      const thread = await api("POST /api/docs/:id/comments", { params: { id }, body });
      await client.invalidateQueries({ queryKey: docQueries.comments(id).queryKey });
      return thread;
    },
    async restore(input: ApiBody<"POST /api/docs/:id/restore">) {
      const result = await api("POST /api/docs/:id/restore", { params: { id }, body: input });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["docs", "read", id, "live"] }),
        client.invalidateQueries({ queryKey: fileQueries.allDeliverables() }),
      ]);
      return result.seq;
    },
    async full(seq: number) {
      const result = await api("GET /api/docs/:id", { params: { id } });
      if (result.snapshot.seq !== seq) {
        await client.invalidateQueries({ queryKey: docQueries.read(id).queryKey });
        throw new Error("文档已更新，请核对后再次导出");
      }
      return result.snapshot;
    },
    async manage(body: ApiBody<"POST /api/docs/:id/manage">) {
      await api("POST /api/docs/:id/manage", { params: { id }, body });
      await client.invalidateQueries({ queryKey: fileQueries.allDeliverables() });
    },
    async create(body: ApiBody<"POST /api/docs/:id/shares">) {
      const result = await api("POST /api/docs/:id/shares", { params: { id }, body });
      await client.invalidateQueries({ queryKey: docQueries.shares(id).queryKey });
      return result;
    },
    async revoke(link: DocShare) {
      await api("DELETE /api/docs/:id/shares/:share", { params: { id, share: link.id } });
      await client.invalidateQueries({ queryKey: docQueries.shares(id).queryKey });
    },
  };
}

/** 将不同链接的匿名空间分开保存；浏览器禁用持久存储时只在当前页面内保留。 */
export function visitorKey(token: string) {
  const key = "minibot.share." + token;
  const fresh = randomId();
  try {
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    localStorage.setItem(key, fresh);
  } catch {
    // 隐私模式可能禁用 localStorage，继续提供本次访问。
  }
  return fresh;
}

/** 已校验的归档只导入正文、可移植组件和数据。导入的副本进入团队资料库。 */
export async function importDoc(client: QueryClient, file: File) {
  const { importSnapshot } = await import("./exports.ts");
  const response = await api("POST /api/docs/import", {
    body: { snapshot: await importSnapshot(file) },
  });
  await client.invalidateQueries({ queryKey: fileQueries.allDeliverables() });
  return response;
}

/** 直接填入 Markdown 节点，避免把回答里的示例标签编译成文档组件。 */
export async function saveAnswer(
  client: QueryClient,
  question: string,
  name: string,
  text: string,
) {
  const snapshot = compileDoc({
    title: question.replace(/\s+/g, " ").slice(0, 60),
    source: '<Markdown id="answer" text="正文"/>',
  });
  snapshot.nodes.answer!.props.text = question + "\n\n**" + name + "**\n\n" + text;
  const result = await api("POST /api/docs/import", { body: { snapshot } });
  await client.invalidateQueries({ queryKey: fileQueries.allDeliverables() });
  return result.id;
}
