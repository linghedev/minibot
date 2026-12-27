/**
 * 单次模型请求的私有输出仅在内存中等待。进程恢复只有检查点中的关联编号，插话和取消也让在途结果失效。
 */
import { randomUUID } from "node:crypto";

/** 每次任务建一份。新操作取代旧结果，模型请求读出后立即清空。 */
export function nextRequestOutput<T>() {
  let generation = 0;
  let pending: { id: string; value: T } | undefined;
  return {
    begin() {
      pending = undefined;
      const started = ++generation;
      return (value: T): string | undefined => {
        if (started !== generation) return undefined;
        const id = randomUUID();
        pending = { id, value };
        return id;
      };
    },
    peek: () => pending,
    take() {
      const ready = pending;
      pending = undefined;
      return ready;
    },
    invalidate() {
      generation++;
      pending = undefined;
    },
  };
}
