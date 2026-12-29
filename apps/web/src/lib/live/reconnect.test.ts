/** 用真实的查询缓存模拟断线期间完成任务、补读失败、切换对话和再次重连。 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { InfiniteQueryObserver } from "@tanstack/react-query";
import type { MessagePage, ServerEvent } from "@minibot/protocol/api";
import { accountQueries } from "#lib/account/queries.ts";
import { ApiFailure } from "#lib/errors.ts";
import { createQueryClient } from "#lib/query-client.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { eventSink } from "./live.ts";

function page(done: boolean): MessagePage {
  return {
    hasMore: false,
    messages: [
      {
        id: "reply",
        chatId: "chat",
        author: { kind: "bot", id: "bot" },
        createdAt: 1,
        run: {
          id: "run",
          startedAt: 1,
          ...(done ? { status: "succeeded", endedAt: 2 } : { status: "running" }),
        },
        parts: [{ kind: "text", text: done ? "已完成" : "未写完" }],
      },
    ],
  };
}

const options = chatQueries.messages("chat");
const warning = chatQueries.syncFailed("chat").queryKey;
const running: Extract<ServerEvent, { type: "run" }> = {
  type: "run",
  chatId: "chat",
  messageId: "reply",
  botId: "bot",
  run: { id: "run", status: "running", startedAt: 1 },
};

function conversation(t: TestContext, read?: typeof options.queryFn, first = page(false)) {
  const client = createQueryClient();
  client.setQueryData(options.queryKey, { pages: [first], pageParams: [undefined] });
  const sink = eventSink(client, undefined);
  const observer = new InfiniteQueryObserver(client, {
    ...options,
    retryDelay: 0,
    ...(read && { queryFn: read }),
  });
  let unsubscribe: (() => void) | undefined;
  function enter() {
    unsubscribe = observer.subscribe(() => {});
    return unsubscribe;
  }
  t.after(() => {
    unsubscribe?.();
    sink.stop();
    client.clear();
  });
  return { client, sink, observer, enter };
}

function withNewMessage() {
  const fresh = page(true);
  fresh.messages.push({
    id: "next",
    chatId: "chat",
    author: { kind: "member", id: "other" },
    createdAt: 3,
    parts: [{ kind: "text", text: "新消息" }],
  });
  return fresh;
}

for (const [name, status, failures, expected] of [
  ["重连后仅第一次补读失败，自动拿到完整回复", 503, 1, 2],
  ["连续失败只额外读两次，保留旧消息供手动同步", 502, 3, 3],
  ["网络中断时自动补读", 0, 1, 2],
  ["请求超时后恢复", 408, 1, 2],
  ["网关超时后恢复", 504, 2, 3],
  ["登录失效时不自动重试", 401, 1, 1],
  ["拒绝访问时不自动重试", 403, 1, 1],
  ["对话已删除时不自动重试", 404, 1, 1],
] as const) {
  test(name, async (t) => {
    let count = 0;
    const { sink, observer, enter } = conversation(t, async () => {
      if (++count <= failures) throw new ApiFailure(status, "暂时不可用");
      return page(true);
    });
    enter();
    assert.equal(count, 0);
    sink.connected();
    assert.equal(count, 1);
    // 等待重连已经触发的请求，不能额外发出一次读取。
    const result = await observer.refetch({ cancelRefetch: false });
    assert.equal(count, expected);
    assert.equal(result.isRefetchError, failures >= expected);
    assert.deepEqual(result.data?.pages, [page(expected > failures)]);
  });
}

test("新消息不能掩盖缺失的任务结果，手动同步只重新读取消息", async (t) => {
  const { client, sink, observer, enter } = conversation(t);
  const requests: string[] = [];
  const fresh = withNewMessage();
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(`${init.method} ${url}`);
    return requests.length <= 3
      ? Response.json({ error: "暂时不可用" }, { status: 503 })
      : Response.json(fresh);
  });
  enter();
  sink.connected();
  await observer.refetch({ cancelRefetch: false });
  assert.equal(requests.length, 3);
  assert.equal(client.getQueryData(warning), true);
  sink.receive({ type: "message", message: fresh.messages[1]! });
  assert.equal(observer.getCurrentResult().isRefetchError, false);
  assert.equal(client.getQueryData(warning), true);
  assert.equal(observer.getCurrentResult().data?.pages[0]?.messages[0]?.run?.status, "running");
  const result = await observer.refetch({ cancelRefetch: false });
  assert.deepEqual(requests, Array(4).fill("GET /api/chats/chat/messages"));
  assert.deepEqual(result.data?.pages, [fresh]);
  assert.equal(client.getQueryData(warning), false);
  client.removeQueries({ queryKey: options.queryKey });
  assert.equal(client.getQueryData(warning), undefined);
});

test("再次重连时，旧连接的事件和迟到的响应不能覆盖新结果", async (t) => {
  let release!: (value: MessagePage) => void;
  const first = new Promise<MessagePage>((resolve) => {
    release = resolve;
  });
  let count = 0;
  const { sink, observer, enter } = conversation(t, async () =>
    ++count === 1 ? first : page(true),
  );
  enter();
  sink.connected();
  sink.receive(running);
  sink.connected();
  assert.equal(count, 2);
  await observer.refetch({ cancelRefetch: false });
  release(page(false));
  await setImmediate();
  assert.deepEqual(observer.getCurrentResult().data?.pages, [page(true)]);
});

test("断线时没打开的对话，收到新消息后再进入仍会补读旧任务", async (t) => {
  const fresh = withNewMessage();
  let count = 0;
  const { sink, observer, enter } = conversation(t, async () => {
    count++;
    return fresh;
  });
  sink.connected();
  sink.receive({ type: "message", message: fresh.messages[1]! });
  assert.equal(count, 0);
  enter();
  await setImmediate();
  assert.equal(count, 1);
  assert.deepEqual(observer.getCurrentResult().data?.pages, [fresh]);
});

test("翻页和整份补读分别处理错误，只在整份补读成功后清除同步提示", async (t) => {
  let fail = true;
  const { client, observer, enter } = conversation(
    t,
    async ({ pageParam }) => {
      if (fail) throw new ApiFailure(503, "暂时不可用");
      return pageParam ? { hasMore: false, messages: [] } : page(true);
    },
    { ...page(false), hasMore: true },
  );
  enter();
  const older = await observer.fetchNextPage();
  assert.equal(older.isFetchNextPageError, true);
  assert.equal(client.getQueryData(warning), undefined);
  await observer.refetch();
  assert.equal(client.getQueryData(warning), true);
  fail = false;
  await observer.fetchNextPage();
  assert.equal(client.getQueryData(warning), true);
  await observer.refetch();
  assert.equal(client.getQueryData(warning), false);
});

test("补读中切走再返回时，取消的请求不会带回旧事件", async (t) => {
  let count = 0;
  const { sink, observer, enter } = conversation(t, async ({ signal }) => {
    if (++count > 1) return page(true);
    return new Promise<MessagePage>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });
  const leave = enter();
  sink.connected();
  sink.receive(running);
  leave();
  await setImmediate();
  enter();
  await setImmediate();
  assert.equal(count, 2);
  assert.deepEqual(observer.getCurrentResult().data?.pages, [page(true)]);
});

test("切换账号时清掉旧消息和同步提示，旧连接不能刷新新账号", async (t) => {
  const client = createQueryClient();
  const session = accountQueries.session().queryKey;
  const login = (id: string) =>
    client.setQueryData(session, {
      state: "signedIn",
      member: { id, name: id, email: id + "@example.test" },
    });
  login("before");
  const sink = eventSink(client, "before");
  t.after(() => {
    sink.stop();
    client.clear();
  });
  client.setQueryData(options.queryKey, { pages: [page(false)], pageParams: [undefined] });
  client.setQueryData(warning, true);
  login("after");
  assert.equal(client.getQueryData(options.queryKey), undefined);
  assert.equal(client.getQueryData(warning), undefined);
  client.setQueryData(options.queryKey, { pages: [page(true)], pageParams: [undefined] });
  sink.connected();
  sink.receive(running);
  await setImmediate();
  assert.equal(client.getQueryState(options.queryKey)?.isInvalidated, false);
  assert.deepEqual(client.getQueryData(options.queryKey)?.pages, [page(true)]);
});

test("补读已经拿到终态，暂存或迟到的进度不能让同一任务重新开始", async (t) => {
  const { sink, observer, enter } = conversation(t, async () => page(true));
  enter();
  sink.connected();
  sink.receive(running);
  await observer.refetch({ cancelRefetch: false });
  await setImmediate();
  assert.deepEqual(observer.getCurrentResult().data?.pages, [page(true)]);
  sink.receive({ ...running, run: { ...running.run, status: "lost" } });
  assert.deepEqual(observer.getCurrentResult().data?.pages, [page(true)]);
});

test("旧的失败事件不能抹掉补读时取得的未保存标记", async (t) => {
  const failed = { ...running.run, status: "failed", endedAt: 2 } as const;
  const incomplete = page(false);
  incomplete.messages[0]!.run = { ...failed, resultUnsaved: true };
  const { sink, observer, enter } = conversation(t, async () => incomplete);
  enter();
  sink.connected();
  sink.receive({ ...running, run: failed });
  await observer.refetch({ cancelRefetch: false });
  await setImmediate();
  assert.deepEqual(observer.getCurrentResult().data?.pages, [incomplete]);
});

test("已结束的回复重试时仍可切换到新的任务编号", (t) => {
  const reply = page(false);
  const failed = { ...running.run, status: "failed", endedAt: 2 } as const;
  reply.messages[0]!.run = failed;
  const { sink, observer, enter } = conversation(t, undefined, reply);
  enter();
  const next = { ...running.run, id: "new-run", startedAt: 3 };
  sink.receive({ ...running, run: next, retry: { previousRunId: failed.id, parts: [] } });
  assert.deepEqual(observer.getCurrentResult().data?.pages[0]?.messages[0]?.run, next);
});
