/** Bot 设置和个人账号复用同一套引导，账号页只能管理本人的绑定。 */
import { useState, useMemo, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImHistorySheet, type ImConversation } from "#components/chat/im-messages.tsx";
import type { Bot, ImPlatform, ImScan, ImReceipt, Message } from "@minibot/protocol/api";
import { imActions, imQueries } from "#lib/im/queries.ts";
import { errorText } from "#lib/errors.ts";
import { ImSettings } from "#views/bot/im-settings.tsx";

/** 按消息归并回执；只在有收发记录的 Bot 页定时更新。 */
export function useImConversation(botId: string, messages: readonly Message[], now: number) {
  const [selected, select] = useState<Message>();
  const client = useQueryClient();
  const watching = messages.some(
    (m) => m.source || m.parts.some((p) => p.kind === "tool" && p.tool === "im"),
  );
  const receipts = useQuery({
    ...imQueries.receipts(botId),
    refetchInterval: (query) =>
      query.state.data?.some((row) => ["queued", "retry", "sending"].includes(row.state))
        ? 2000
        : watching || query.state.data?.length
          ? 6000
          : false,
  });
  const history = useQuery(imQueries.history(selected?.source?.placeId ?? ""));
  const im = useMemo<ImConversation>(() => {
    const byId = new Map<string, ImReceipt[]>();
    for (const row of receipts.data ?? []) {
      if (!row.messageId || row.kind === "progress" || row.draftId) continue;
      const list = byId.get(row.messageId) ?? [];
      list.push(row);
      byId.set(row.messageId, list);
    }
    return {
      open: select,
      receipts: byId,
      retry: async (id) => {
        await imActions.retry(id);
        await client.invalidateQueries({ queryKey: imQueries.receipts(botId).queryKey });
      },
    };
  }, [botId, client, receipts.data]);
  return {
    im,
    sheet: selected && (
      <ImHistorySheet
        key={selected.id}
        botId={botId}
        message={selected}
        now={now}
        close={() => select(undefined)}
        rows={history.data}
        error={history.error ? errorText(history.error) : undefined}
        reload={() => void history.refetch()}
        send={async (id, text, requestId) => {
          await imActions.reply(id, text, requestId);
          await Promise.all([history.refetch(), receipts.refetch()]);
        }}
      />
    ),
  };
}

/** 配置弹窗关闭即停止扫码查询，二维码和设备码不会写入本地存储。 */
export function ImPanel({ bot, bots }: { bot?: Bot; bots?: readonly Bot[] | undefined }) {
  const [active, pick] = useState<{ platform: ImPlatform; botId: string }>();
  const [scan, setScan] = useState<ImScan>();
  const version = useRef(0);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  useEffect(
    () => () => {
      if (scan) void imActions.cancel(scan.id).catch(() => undefined);
    },
    [scan],
  );
  const client = useQueryClient();
  const list = useQuery({ ...imQueries.apps(), refetchInterval: active ? 2000 : 15000 });
  const poll = useQuery(imQueries.scan(scan?.id ?? ""));
  const refresh = () => client.invalidateQueries({ queryKey: imQueries.apps().queryKey });
  function clear() {
    version.current++;
    setScan(undefined);
  }
  return (
    <ImSettings
      bot={bot}
      bots={bots}
      apps={list.data}
      active={active}
      scan={scan}
      needsPin={!!poll.data?.needsPin}
      scanError={poll.error ? errorText(poll.error) : undefined}
      connected={poll.data?.app}
      error={list.error ? errorText(list.error) : undefined}
      actions={{
        select: (next) => {
          clear();
          pick(next);
        },
        refresh,
        clear,
        scan: async (id, platform) => {
          clear();
          const attempt = version.current;
          const result = await imActions.scan(id, platform);
          if (attempt !== version.current) await imActions.cancel(result.id);
          else setScan(result);
        },
        verify: async (id, pin) => {
          const attempt = version.current;
          await imActions.verify(id, pin);
          if (attempt === version.current) await poll.refetch();
        },
        save: async (id, body) => {
          const app = await imActions.save(id, body);
          await refresh();
          return app;
        },
        code: imActions.code,
        approve: async (id, value) => {
          await imActions.approve(id, value);
          await refresh();
        },
        disconnect: async (id) => {
          const attempt = version.current;
          await imActions.disconnect(id);
          await refresh();
          // 切换平台后，旧连接的结果不能关闭新表单或撤销新二维码。
          if (attempt !== version.current) return;
          clear();
          pick(undefined);
        },
        unbind: async (id) => {
          await imActions.unbind(id);
          await refresh();
        },
      }}
    />
  );
}
