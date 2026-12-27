/**
 * 比较整轮公开调用和实际结果的摘要。多步重复按最近三轮内的周期识别。
 * 不按参数跳过执行，也不把文件正文、私有操作或凭证放进计数器。
 */
import { createHash } from "node:crypto";
import { usesDeviceCopy, type ToolVisibility } from "@minibot/protocol";

function fingerprint(value: unknown) {
  const stable = JSON.stringify(value, (_key, v: unknown) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  });
  return createHash("sha256").update(stable).digest("hex");
}

function polling(name: string, args: Record<string, unknown>) {
  const op = String(args.action ?? args.op ?? "");
  return (
    /(?:^|[_-])(wait|poll|watch|status|sleep)(?:$|[_-])/i.test(name) ||
    /^(status|poll|wait|watch|log)$/i.test(op)
  );
}

type Call = { name: string; id: string; arguments: Record<string, unknown> };

/** 独立跟踪一次任务。只有整轮工具都完成才比较，插话和无法比较的结果会重置进度判断。 */
export function progressGuard(visibility: (name: string) => ToolVisibility) {
  const recent: { key: string; id: string }[] = [];
  const round = new Map<string, { name: string; key: string; result?: string }>();
  let stopped = false;
  let warnings = 0;
  function reset() {
    recent.length = 0;
    round.clear();
    stopped = false;
  }
  return {
    get warnings() {
      return warnings;
    },
    get stopped() {
      return stopped;
    },
    reset,
    start(calls: Call[]) {
      round.clear();
      for (const call of calls) {
        if (
          visibility(call.name) !== "public" ||
          usesDeviceCopy(call.name, call.arguments) ||
          polling(call.name, call.arguments) ||
          round.has(call.id)
        )
          return reset();
        round.set(call.id, { name: call.name, key: fingerprint([call.name, call.arguments]) });
      }
    },
    finish(id: string, name: string, text: string, error: boolean) {
      const call = round.get(id);
      if (!call || call.name !== name || call.result) {
        reset();
        return;
      }
      // 结果引用每次可能不同，比较原文的指纹或摘录本身。
      const body = text.startsWith('{"resultId":')
        ? text.replace(/^(\{"resultId":")[^"]+/, "$1")
        : text;
      call.result = fingerprint([body, error]);
      const entries = [...round.values()];
      if (entries.some((e) => !e.result)) return;
      round.clear();
      recent.push({ key: fingerprint(entries), id });
      if (recent.length > 15) recent.shift();
      for (let period = 1; period <= 3; period++) {
        let length = period;
        while (
          length < recent.length &&
          recent.at(-length - 1)?.key === recent.at(-length - 1 + period)?.key
        )
          length++;
        const times = Math.floor(length / period);
        if (times >= 5) stopped = true;
        if (times >= 3) {
          warnings++;
          return `相同操作和结果连续重复了 ${times} 次，上次调用编号 ${recent.at(-period - 1)!.id}。请依据已有结果换一种方法，避免重复执行。`;
        }
      }
    },
  };
}
