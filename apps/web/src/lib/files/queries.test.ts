import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { compileDoc } from "@minibot/doc";
import { packDoc } from "@minibot/doc/archive";
import { visualReport } from "@minibot/doc/examples";
import { applyEvent } from "#lib/live/events.ts";
import { fileQueries } from "./queries.ts";

test("预览 .mdoc 只读取已交付的归档，验证文件并禁用在线动作", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const bytes = await packDoc(compileDoc(visualReport));
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    requests.push(path);
    return new Response(path.includes("broken") ? bytes.slice(0, 200) : bytes);
  });
  const doc = await client.fetchQuery(fileQueries.archive("week"));
  assert.equal(doc.nodes.pipeline!.type, "FlowGraph");
  assert.equal(doc.actions.verify!.disabled, true);
  await assert.rejects(client.fetchQuery(fileQueries.archive("broken")), /无法读取 .mdoc/);
  assert.deepEqual(requests, ["/api/files/week?inline=1", "/api/files/broken?inline=1"]);
});

test("资料库按范围和筛选条件分别缓存，翻页沿用原条件，交付或删除时一起刷新", async (t) => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  t.after(() => client.clear());
  const requests: URL[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    const url = new URL(path, "http://localhost");
    requests.push(url);
    const count = url.searchParams.has("before") ? 1 : 50;
    return Response.json(Array.from({ length: count }, (_, i) => ({ id: `d-${i}` })));
  });

  const team = fileQueries.library(undefined, { q: "本周 & 明细", kind: "file" });
  const bot = fileQueries.library("b1", { q: "本周 & 明细", kind: "file" });
  const images = fileQueries.library("b1", { q: "本周 & 明细", kind: "image" });
  const allImages = fileQueries.library("b1", { kind: "image" });
  const pages = await client.fetchInfiniteQuery({ ...team, pages: 3 });
  assert.deepEqual(
    pages.pages.map((page) => page.length),
    [50, 1],
  );
  for (const options of [bot, images, allImages, team]) await client.fetchInfiniteQuery(options);
  assert.deepEqual(
    requests.map((url) => [url.pathname, Object.fromEntries(url.searchParams)]),
    [
      ["/api/deliverables", { q: "本周 & 明细", kind: "file", limit: "50" }],
      ["/api/deliverables", { q: "本周 & 明细", kind: "file", limit: "50", before: "d-49" }],
      ["/api/bots/b1/deliverables", { q: "本周 & 明细", kind: "file", limit: "50" }],
      ["/api/bots/b1/deliverables", { q: "本周 & 明细", kind: "image", limit: "50" }],
      ["/api/bots/b1/deliverables", { kind: "image", limit: "50" }],
    ],
  );
  applyEvent(client, { type: "changed", resource: "deliverables" });
  for (const options of [team, bot, images, allImages])
    assert.equal(client.getQueryState(options.queryKey)?.isInvalidated, true);
});
