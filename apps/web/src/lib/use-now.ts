/**
 * 每秒刷新的当前时刻，给「正在处理 · 21 秒」这类随时间变化的文字用。
 * 全页面共用一个定时器：有组件在用时才开，最后一个不用了就关。
 */
import { useSyncExternalStore } from "react";

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
};
const idle = () => () => {};

/**
 * 返回当前时刻（毫秒）。`active` 为真时每秒重新渲染一次；为假时不刷新，返回值可能是旧的，不要拿来计时。
 */
export function useNow(active: boolean) {
  return useSyncExternalStore(active ? subscribe : idle, () => now);
}
