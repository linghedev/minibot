/**
 * 文档通知是提交提示，游标在阅读器查询中保存。短时间内同一份文档只需补拉一次。
 * 初读或补拉尚未结束时等请求落入缓存，避免覆盖期间收到的新提交或反复打断正在进行的请求。
 */
import type { QueryClient } from "@tanstack/react-query";
import type { ServerEvent } from "@minibot/protocol/api";
import { applyEvent, docKey } from "./events.ts";

type Notice = Extract<ServerEvent, { type: "doc.changed" }>;

/** 只合并重新查询的提示，提交记录和动作回执始终从实际游标开始逐条读取。 */
export function docNotices(client: QueryClient) {
  const held = new Map<string, Notice>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    for (const [id, item] of held) {
      if (client.isFetching({ queryKey: docKey(item) })) continue;
      held.delete(id);
      applyEvent(client, item);
    }
  }
  function schedule() {
    timer ??= setTimeout(flush, 100);
  }
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (!held.size || event.query.queryKey[0] !== "docs") return;
    if (
      event.type === "removed" ||
      (event.type === "updated" && event.query.state.fetchStatus === "idle")
    )
      schedule();
  });
  return {
    receive(item: Notice) {
      if (item.docId === "*") held.clear();
      else if (held.has("*") || held.get(item.docId)?.allVersions) return;
      held.set(item.docId, item);
      schedule();
    },
    flush,
    stop() {
      clearTimeout(timer);
      unsubscribe();
      held.clear();
    },
  };
}
