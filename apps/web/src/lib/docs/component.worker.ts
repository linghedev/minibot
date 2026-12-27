/**
 * 一个工作线程只接收一次渲染输入。WASM 随模块内嵌，不给访客代码任何网络入口。
 * 异常一律只报告失败，避免将访客的错误文本当作宿主提示。
 */
import bytes from "quickjs-wasi/quickjs.wasm?inline&url";
import { evaluateComponent } from "./sandbox.ts";

self.addEventListener(
  "message",
  async ({ data }: MessageEvent<{ code: string; input: string }>) => {
    try {
      const binary = atob(bytes.slice(bytes.indexOf(",") + 1));
      const wasm = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
      const value = await evaluateComponent(wasm, data.code, data.input);
      self.postMessage({ ok: true, value }, { transfer: [] });
    } catch {
      self.postMessage({ ok: false }, { transfer: [] });
    }
  },
  { once: true },
);
