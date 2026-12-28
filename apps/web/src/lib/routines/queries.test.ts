import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { applyEvent } from "#lib/live/events.ts";
import { routineQueries } from "./queries.ts";

test("按发生记录编号翻页，保留任务筛选，跨窗口操作只刷新同一 Bot 的记录", async (t) => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  t.after(() => client.clear());
  const requests: URL[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    const url = new URL(path, "http://localhost");
    requests.push(url);
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json({
      items: [{ id: "first" }, { id: "last" }],
      hasMore: !url.searchParams.has("before"),
    });
  });
  const all = routineQueries.history("b", {});
  const single = routineQueries.history("b", { routineId: "r" });
  const link = routineQueries.history("b", { occurrence: "one" });
  const other = routineQueries.history("another", {});
  const pages = await client.fetchInfiniteQuery({ ...single, pages: 3 });
  assert.deepEqual(pages.pageParams, [undefined, "last"]);
  for (const options of [all, link, other, single]) await client.fetchInfiniteQuery(options);
  assert.deepEqual(
    requests.map((url) => [url.pathname, Object.fromEntries(url.searchParams)]),
    [
      ["/api/bots/b/routines/history", { routineId: "r", limit: "20" }],
      ["/api/bots/b/routines/history", { routineId: "r", limit: "20", before: "last" }],
      ["/api/bots/b/routines/history", { limit: "20" }],
      ["/api/bots/b/routines/history", { occurrence: "one", limit: "20" }],
      ["/api/bots/another/routines/history", { limit: "20" }],
    ],
  );
  applyEvent(client, { type: "changed", resource: "routines", botId: "b" });
  for (const options of [all, single, link])
    assert.equal(client.getQueryState(options.queryKey)?.isInvalidated, true);
  assert.equal(client.getQueryState(other.queryKey)?.isInvalidated, false);
  applyEvent(client, { type: "changed", resource: "devices" });
  assert.equal(client.getQueryState(other.queryKey)?.isInvalidated, true);
});
