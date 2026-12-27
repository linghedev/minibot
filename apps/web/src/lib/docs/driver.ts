/**
 * 每次渲染新建专属工作线程，取消、超时、成功或失败均立即终止。只有清单已声明的投影进入虚拟机。
 * 消息不经窗口广播，旧实例无法向新组件发送响应。
 */
import type { ComponentDriver } from "@minibot/doc/sdk";

/** 阅读器仍需用 SDK 校验返回的显示元素，不能直接把结果当 DOM。 */
export const componentDriver: ComponentDriver = (spec, context, signal) =>
  new Promise((resolve, reject) => {
    if (!spec.code || signal.aborted) {
      reject(new Error("组件已经取消"));
      return;
    }
    const worker = new Worker(new URL("./component.worker.ts", import.meta.url), {
      type: "module",
    });
    const timer = setTimeout(cancel, 2500);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
    }
    function cancel() {
      finish();
      reject(new Error("组件运行失败或超时"));
    }
    signal.addEventListener("abort", cancel, { once: true });
    worker.addEventListener("error", cancel);
    worker.addEventListener("messageerror", cancel);
    worker.addEventListener(
      "message",
      ({ data }: MessageEvent<{ ok?: boolean; value?: unknown }>) => {
        if (data?.ok !== true) {
          cancel();
          return;
        }
        finish();
        resolve(data.value);
      },
    );
    worker.postMessage({ code: spec.code, input: JSON.stringify(context) }, { transfer: [] });
  });
