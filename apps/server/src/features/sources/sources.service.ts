/**
 * 对话和监控按相同的 Bot 身份读取业务资料。跨网络的检查分两段短事务，旧请求即使最后返回也不能覆盖新结果。
 */
import type { BusinessSource, CallArgs } from "@minibot/protocol";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";
import { describeSource, digest, type SourceData } from "./data.ts";
import { changedApp, readFeishu, type TableRead } from "./feishu.service.ts";
import { readGithub } from "./github.ts";
import {
  beginCheck,
  finishCheck,
  sameFeishuBinding,
  type WatchCheck,
} from "./sources.repository.ts";
import { createSourceHttp } from "./transport.ts";
import { evaluateWatch } from "./watch.ts";

type Observation = {
  data: SourceData;
  binding?: { id: string; version: string };
  identity?: string;
};
type Quiet = { kind: "quiet"; recovered?: boolean; error?: string };
type Notice = { kind: "notify" | "failure"; text: string };
type PreparedWatch = Quiet | (Notice & { commit: (tx: Executor) => Promise<boolean> });

/** 创建只读服务。只有新命中和一段连续失败的第一次会返回要投递的文字。 */
export function createSourcesService(deps: { db: Db; fetch?: typeof fetch; now?: () => Date }) {
  const { db, now = () => new Date() } = deps;
  async function observe(
    botId: string,
    source: BusinessSource,
    mode: TableRead,
    signal?: AbortSignal,
  ): Promise<Observation> {
    const http = createSourceHttp(deps.fetch ?? fetch, signal);
    switch (source.kind) {
      case "github_pr":
      case "github_issue":
      case "github_checks":
        return { data: await readGithub(http, source) };
      default:
        return readFeishu(db, botId, source, http, now(), mode);
    }
  }

  async function read(source: CallSource, args: CallArgs["source_read"]): Promise<string> {
    const { data, binding } = await observe(source.botId, args.source, "preview", source.signal);
    if (binding && !(await sameFeishuBinding(db, source.botId, binding))) throw changedApp();
    return describeSource(data);
  }

  /**
   * 静默检查直接落库。需要通知时，调用方必须在登记触发记录的同一事务内调用 commit。
   * 返回 false 表示已作废或已领取，不能派发。放弃本次结果或事务回滚都不推进基准。
   */
  async function prepareWatch(
    input: WatchCheck,
    onReadable?: (tx: Executor) => Promise<void>,
  ): Promise<PreparedWatch> {
    const state = await db.transaction((tx) => beginCheck(tx, input));
    if (!state) return { kind: "quiet" };
    try {
      const { source, condition } = input.watch;
      const mode = "field" in condition && condition.field === "count" ? "count" : "complete";
      const { data, binding, identity } = await observe(input.botId, source, mode);
      if (
        binding &&
        (binding.id !== state.claim.binding?.id || binding.version !== state.claim.binding.version)
      )
        return { kind: "quiet" };
      // 单行视图可能换成另一条记录，两个对象的价格不能共用同一降幅基准。
      const subject =
        source.kind === "feishu_table" && condition.kind === "drop" && data.items?.length === 1
          ? digest(JSON.stringify([identity, data.items[0]!.id]))
          : identity;
      const previous = state.snapshot?.identity === subject ? state.snapshot : null;
      const { snapshot, notice } = evaluateWatch(data, condition, previous);
      if (subject) snapshot.identity = subject;
      const checkedAt = now();
      const baselineAt = previous && state.baselineAt ? state.baselineAt : checkedAt;
      const commit = async (tx: Executor) => {
        const saved = await finishCheck(tx, input, state.claim, {
          snapshot,
          baselineAt,
          checkedAt,
        });
        // 重新启用时基准和失败标记已清空。新基准确实写入后，原有的读取失败也可以解除。
        if (saved && (!previous || state.failed)) await onReadable?.(tx);
        return saved;
      };
      if (notice) return { kind: "notify", text: notice + "\n原文 " + data.link, commit };
      const saved = await db.transaction(commit);
      return saved && state.failed ? { kind: "quiet", recovered: true } : { kind: "quiet" };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const text = "监控读取失败。" + error.message;
      const commit = (tx: Executor) => finishCheck(tx, input, state.claim);
      if (!state.failed) return { kind: "failure", text, commit };
      const saved = await db.transaction(commit);
      return saved ? { kind: "quiet", error: text } : { kind: "quiet" };
    }
  }

  /** 独立检查时立即提交。需要登记触发记录的调度器使用 prepareWatch。 */
  async function checkWatch(input: WatchCheck): Promise<Quiet | Notice> {
    const result = await prepareWatch(input);
    if (result.kind === "quiet") return result;
    if (!(await db.transaction(result.commit))) return { kind: "quiet" };
    return { kind: result.kind, text: result.text };
  }

  return { read, prepareWatch, checkWatch };
}

/** 工具使用 read，调度器使用 checkWatch，不直接接触提供方身份。 */
export type SourcesService = ReturnType<typeof createSourcesService>;
