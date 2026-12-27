/**
 * 把检查点里的完整回复和工具事件补给 server。进程可能在写好 Durable 记录、写发件箱、收到确认三者之间退出。
 * 发件箱会按原序号补发已有事件，这里只发它还没见过的部分。流式增量在生成期间直接发，不参与历史重放。
 */
import type { JobEvent } from "@minibot/protocol";

/** 重放与正常生成共用一个出口。返回的函数只接收已提交的事件，重试和增量另行发送。 */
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
  return (event: JobEvent) => {
    const previous = pending[replayed];
    if (
      previous &&
      previous.kind === event.kind &&
      (previous.kind === "text" && event.kind === "text"
        ? previous.text === event.text
        : "id" in previous && "id" in event && previous.id === event.id)
    ) {
      replayed++;
      return;
    }
    send(event);
  };
}
