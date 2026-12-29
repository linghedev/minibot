/** 在线画布用短时心跳标记编辑位置。保存失败也拉取最新版本供成员比较。 */
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { canvasSchema, suggestSchema, type ApiBody } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { randomId } from "#lib/id.ts";
import { schemaProblem } from "#lib/form.ts";
import { ApiFailure } from "#lib/errors.ts";
import { docQueries } from "./queries.ts";

/** 会话按页面隔离，留档页不登记在线状态。 */
export function useCanvas(id: string, live: boolean) {
  const [session] = useState(randomId);
  const [nodeId, editing] = useState<string | null>(null);
  const [paragraph, locate] = useState<number>();
  const params = { id };
  const client = useQueryClient();
  const bots = useQuery({ ...botQueries.list(), enabled: live });
  const peers = useQuery({
    queryKey: ["canvas", id, session, nodeId, paragraph],
    enabled: live,
    placeholderData: keepPreviousData,
    gcTime: 0,
    refetchInterval: 4000,
    refetchIntervalInBackground: true,
    queryFn: ({ signal }) =>
      api("POST /api/docs/:id/presence", { params, body: { session, nodeId, paragraph }, signal }),
  });
  return {
    editing(target: string | null, text: string, offset: number) {
      editing(target);
      locate(target ? text.slice(0, offset).split(/\n\s*\n/).length : undefined);
    },
    bots: bots.data ?? [],
    peers: peers.data?.peers ?? [],
    writable: peers.data?.writable ?? false,
    offline: peers.isError,
    botError: bots.error?.message,
    async suggest(body: ApiBody<"POST /api/docs/:id/suggest">, signal: AbortSignal) {
      const issue = schemaProblem(suggestSchema, body);
      if (issue) throw new Error(issue);
      return (await api("POST /api/docs/:id/suggest", { params, body, signal })).text;
    },
    async save(body: ApiBody<"POST /api/docs/:id/canvas">) {
      const issue = schemaProblem(canvasSchema, body);
      if (issue) throw new Error(issue);
      try {
        await api("POST /api/docs/:id/canvas", { params, body });
      } catch (error) {
        if (!(error instanceof ApiFailure && error.status === 409)) throw error;
        await client.invalidateQueries({ queryKey: docQueries.read(id).queryKey });
        throw new Error("在线版本已变化，请核对后选择要保留的内容", { cause: error });
      }
      await client.invalidateQueries({ queryKey: docQueries.read(id).queryKey });
    },
  };
}
