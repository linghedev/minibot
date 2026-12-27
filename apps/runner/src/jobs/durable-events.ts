/**
 * 把检查点里的完整回复和工具事件补给 server。进程可能在写好 Durable 记录、写发件箱、收到确认三者之间退出。
 * 发件箱会按原序号补发已有事件，这里只发它还没见过的部分。流式增量在生成期间直接发，不参与历史重放。
 */
import {
  isBuiltinTool,
  MCP_TOOL_PREFIX,
  toolSummaryArgs,
  usesDeviceCopy,
  type JobEvent,
  type ToolVisibility,
} from "@minibot/protocol";
import type { toolPolicies } from "#tools/policy.ts";

/** 生成共享的工具事件。私有步骤仍保留调用编号，让 Server 可以关联授权。 */
export function toolEvents(policies: ReturnType<typeof toolPolicies>) {
  const copies = new Set<string>();
  return {
    start(id: string, name: string, args: unknown): JobEvent {
      const extension =
        !isBuiltinTool(name) && !policies.has(name) && !name.startsWith(MCP_TOOL_PREFIX);
      const { visibility } = policies.get(name);
      if (usesDeviceCopy(name, args)) copies.add(id);
      const shared = visibility === "summary" ? toolSummaryArgs(name, args) : args;
      return {
        kind: "tool_start",
        id,
        name: extension ? `pi__${name}` : name,
        ...(!extension &&
          !copies.has(id) &&
          visibility !== "private" &&
          shared !== undefined && { args: shared }),
      };
    },
    end(id: string, name: string, ok: boolean, output: () => string): JobEvent {
      return {
        kind: "tool_end",
        id,
        ok,
        output: !copies.delete(id) && policies.get(name).visibility === "public" ? output() : "",
      };
    },
  };
}

/** 按协议字段重建旧事件。未知结束事件没有可核对的起始记录，因此丢弃其输出。 */
export function recoverToolEvents(visibility: (name: string) => ToolVisibility) {
  const calls = new Map<string, { name: string; visibility: ToolVisibility }>();
  return (event: JobEvent): JobEvent => {
    if (event.kind === "tool_start") {
      const { id, name, args } = event;
      const previous = calls.get(id);
      const conflict = previous && (previous.name !== name || previous.visibility === "private");
      const allowed = conflict || usesDeviceCopy(name, args) ? "private" : visibility(name);
      const shared = allowed === "summary" ? toolSummaryArgs(name, args) : args;
      calls.set(id, { name, visibility: allowed });
      return {
        kind: "tool_start",
        id,
        name,
        ...(allowed !== "private" && shared !== undefined && { args: shared }),
      };
    }
    if (event.kind === "tool_chunk") {
      return {
        kind: "tool_chunk",
        id: event.id,
        index: event.index,
        output: calls.get(event.id)?.visibility === "public" ? event.output : "",
      };
    }
    if (event.kind === "tool_end") {
      const { id, ok, output } = event;
      const allowed = calls.get(id)?.visibility;
      calls.delete(id);
      return { kind: "tool_end", id, ok, output: allowed === "public" ? output : "" };
    }
    return event;
  };
}

function sameCommit(previous: JobEvent, event: JobEvent): boolean {
  if (previous.kind === "text" && event.kind === "text") return previous.text === event.text;
  if (previous.kind === "tool_start" && event.kind === "tool_start")
    return previous.id === event.id && previous.name === event.name;
  if (previous.kind === "tool_end" && event.kind === "tool_end")
    return previous.id === event.id && previous.ok === event.ok;
  return false;
}

/** 重放与正常生成共用一个出口。恢复尚未核对完整的发件箱前，不能再次执行任务。 */
export function committedEvents(
  prior: readonly JobEvent[] | undefined,
  send: (event: JobEvent) => void,
) {
  // 不能用文字或调用 id 去重。一次任务里可能连续给出相同的文字，模型也可能在后面的轮次复用调用 id。
  const pending =
    prior?.filter(
      (event) =>
        event.kind === "tool_start" ||
        event.kind === "tool_end" ||
        (event.kind === "text" && event.text !== ""),
    ) ?? [];
  if (prior?.at(-1)?.kind === "delta") send({ kind: "text", text: "" });
  let replayed = 0;
  return {
    verifyRecovery() {
      if (replayed !== pending.length) throw new Error("任务检查点与发件箱不一致，任务已停止");
    },
    send(event: JobEvent) {
      const previous = pending[replayed];
      if (previous && sameCommit(previous, event)) {
        replayed++;
        return;
      }
      if (previous) throw new Error("任务检查点与发件箱不一致，任务已停止");
      // 最坏时 JSON 中一个字符要写成六个字节，给 16 MB 的消息保留足够余量。
      const size = 2_000_000;
      if (event.kind === "tool_end" && event.output.length > size) {
        let start = 0;
        while (event.output.length - start > size) {
          send({
            kind: "tool_chunk",
            id: event.id,
            index: start / size,
            output: event.output.slice(start, start + size),
          });
          start += size;
        }
        send({ ...event, output: event.output.slice(start) });
      } else send(event);
    },
  };
}
