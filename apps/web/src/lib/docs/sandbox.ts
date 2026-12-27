/**
 * 在独立的 QuickJS 虚拟机里运行一次纯展示函数。宿主不暴露 API、模块、上下文句柄或回调。
 * 数据先序列化，输出只取 JSON 文本，资源在单次绘制后全部释放。
 */
import { Intrinsics, QuickJS } from "quickjs-wasi";

/** 仅由隔离工作线程调用，超时或输出不合规由阅读器显示备用内容。 */
export async function evaluateComponent(wasm: BufferSource, source: string, input: string) {
  let deadline = Infinity;
  const vm = await QuickJS.create({
    wasm,
    memoryLimit: 8 * 1024 * 1024,
    maxStackSize: 256 * 1024,
    interruptHandler: () => performance.now() > deadline,
    intrinsics: Intrinsics.ALL & ~Intrinsics.PROXY,
  });
  try {
    deadline = performance.now() + 100;
    const result = vm.evalCode(
      `"use strict";JSON.stringify((${source}\n)(JSON.parse(${JSON.stringify(input)})))`,
    );
    try {
      const raw = vm.dump(result);
      if (typeof raw !== "string" || raw.length > 64000) throw new Error("组件未返回有效结果");
      return JSON.parse(raw) as unknown;
    } finally {
      result.dispose();
    }
  } finally {
    vm.dispose();
  }
}
