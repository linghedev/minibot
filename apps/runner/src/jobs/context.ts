/**
 * 以实际发送的每次请求为单位估算窗口，累计计费用量不参与压缩。只保留最近一次主请求的估算差额，
 * 压缩后、切换任务或改用其他模型时重新估算。统计只含计数，不保存输入和工具输出。
 */
import type { ContextSample, JobModel, JobEvent } from "@minibot/protocol";
import { contextParts, type Msg } from "./sessions.ts";

type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };
const count = (n: number | undefined) => (Number.isFinite(n) ? Math.max(0, Math.round(n!)) : 0);

/** 一次任务独享；请求结束时报告分项，工具次数来自已经提交的结果，恢复时从已有记录重建。 */
export function contextTracker(
  model: JobModel,
  report?: (sample: ContextSample) => void,
  prior?: readonly JobEvent[],
) {
  const last = prior?.findLast((e) => e.kind === "context");
  const previous = last?.kind === "context" ? last.sample : undefined;
  let request = previous?.request ?? 0;
  let compactions = previous?.compactions ?? 0;
  const stats = { searches: 0, matches: 0, reads: 0, readHits: 0, warnings: 0 };
  const window = model.contextWindow;
  const reserved = Math.floor(
    Math.min(
      8192,
      window / 8,
      typeof model.maxTokens === "number" && model.maxTokens > 0 ? model.maxTokens : window,
    ),
  );
  let correction = 0;
  let reason: ContextSample["reason"];
  return {
    reserved,
    get correction() {
      return correction;
    },
    get available() {
      return window - reserved;
    },
    compress(why: NonNullable<ContextSample["reason"]>) {
      reason = why;
    },
    compacted() {
      compactions++;
      correction = 0;
    },
    tool(name: string, failed: boolean, text: string, warnings: number) {
      stats.warnings = warnings;
      if (name === "tool_search") {
        stats.searches++;
        if (!failed && text.includes('"matches":[{')) stats.matches++;
      }
      if (name === "read_result" || name === "get_search_content") {
        stats.reads++;
        if (!failed && !text.includes('"matched":false')) stats.readHits++;
      }
    },
    begin(kind: ContextSample["kind"], messages: readonly Msg[]) {
      const parts = contextParts(messages);
      const raw = Object.values(parts).reduce((a, b) => a + b, 0);
      const estimated = Math.max(0, raw + (kind === "main" ? correction : 0));
      const started = Date.now();
      const index = ++request;
      return (usage: Usage | undefined) => {
        const input = count(usage?.input) + count(usage?.cacheRead) + count(usage?.cacheWrite);
        if (kind === "main" && input && input >= raw / 4 && input <= raw * 4)
          correction = input - raw;
        report?.({
          request: index,
          kind,
          ...parts,
          window,
          reserved,
          estimated,
          input,
          output: count(usage?.output),
          cacheRead: count(usage?.cacheRead),
          cacheWrite: count(usage?.cacheWrite),
          elapsedMs: Math.max(0, Date.now() - started),
          compactions,
          ...(reason && { reason }),
          ...stats,
        });
        if (kind !== "summary") reason = undefined;
      };
    },
  };
}
