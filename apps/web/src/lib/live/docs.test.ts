/** 推送快于加载或频繁更新时，不丢提交、不取消进行中的读取，固定报告不跟新数据变化。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { docNotices } from "./docs.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("加载期间收到一百条文档通知只补拉一次，报告不跟着刷新", async () => {
  const client = new QueryClient();
  const notices = docNotices(client);
  const first = deferred<number>();
  let reads = 0;
  const key = ["docs", "read", "alpha", "live"];
  const frozen = ["docs", "read", "alpha", 1];
  client.setQueryData(frozen, "发布的报告");
  const observer = new QueryObserver(client, {
    queryKey: key,
    queryFn: async () => (++reads === 1 ? first.promise : reads),
  });
  const read = deferred<void>();
  const stop = observer.subscribe((result) => {
    if (result.data === 1) read.resolve();
  });
  try {
    assert.equal(reads, 1);
    for (let seq = 2; seq <= 101; seq++)
      notices.receive({ type: "doc.changed", docId: "alpha", seq });
    notices.flush();
    assert.equal(reads, 1);
    first.resolve(1);
    await read.promise;
    notices.flush();
    assert.equal(reads, 2);
    assert.equal(client.getQueryState(frozen)?.isInvalidated, false);
    notices.receive({ type: "doc.changed", docId: "alpha", seq: 101, allVersions: true });
    notices.receive({ type: "doc.changed", docId: "alpha", seq: 102 });
    await observer.refetch({ cancelRefetch: false });
    notices.flush();
    assert.equal(client.getQueryState(frozen)?.isInvalidated, true);
  } finally {
    notices.stop();
    stop();
    client.clear();
  }
});
