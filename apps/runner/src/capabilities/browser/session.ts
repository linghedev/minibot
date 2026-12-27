/** 一次任务内的浏览器生命周期。第一条操作才打开会话，每条操作独占会话，取消时释放已经打开的浏览器。 */
import type { BrowserArgs } from "@minibot/protocol";
import { allowedBrowserUrl } from "./origins.ts";

/** 浏览器工作进程的文字和可选屏幕截图，只供发起调用的模型读。 */
export type BrowserOutput = { text: string; images?: { mime: string; data: string }[] };

/** 已打开的浏览器会话。execute 按顺序调用，close 可以重复调用。 */
type BrowserSession = {
  execute(args: Exclude<BrowserArgs, { op: "close" }>, signal: AbortSignal): Promise<BrowserOutput>;
  close(): Promise<void>;
};

/** 驱动只在第一次操作时启动浏览器，打开失败或取消时由驱动清理已分配的资源。 */
export type BrowserDriver = { open(signal: AbortSignal): Promise<BrowserSession> };

/** 驱动仍可继续使用时，允许把预先定义的错误交给模型。 */
export class BrowserActionError extends Error {}

/** 在会话的各轮之间复用同一进程。close 取消正在执行的操作，再等待资源释放。 */
export function browserSessionService(
  driver: BrowserDriver,
  origins: ReadonlySet<string>,
  allowActions: boolean,
) {
  const lifetime = new AbortController();
  let session: BrowserSession | undefined;
  let tail = Promise.resolve();
  let closing: Promise<void> | undefined;

  async function release() {
    const active = session;
    session = undefined;
    await active?.close();
  }

  async function run(args: BrowserArgs, caller?: AbortSignal): Promise<BrowserOutput> {
    if (lifetime.signal.aborted) throw new Error("本次任务的浏览器已关闭");
    const signal = caller ? AbortSignal.any([caller, lifetime.signal]) : lifetime.signal;
    if (signal.aborted) throw new Error("浏览器操作已取消");
    if (args.op === "close") {
      lifetime.abort();
      await release();
      return { text: "浏览器已关闭。" };
    }
    if (
      !allowActions &&
      (args.op === "click" || args.op === "input" || args.op === "upload" || args.op === "download")
    )
      throw new Error("本次任务未授权网页交互");
    if ((args.op === "navigate" || args.op === "newTab") && args.url !== undefined) {
      const url = allowedBrowserUrl(args.url, origins);
      if (!url) throw new Error("只允许访问符合工作环境设置的 HTTP 或 HTTPS 网址");
      args = { ...args, url: url.href };
    }

    try {
      session ??= await driver.open(signal);
      signal.throwIfAborted();
      const result = await session.execute(args, signal);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (signal.aborted || !(error instanceof BrowserActionError)) await release();
      if (signal.aborted) throw new Error("浏览器操作已取消", { cause: error });
      if (error instanceof BrowserActionError) throw error;
      throw new Error("浏览器进程无法启动或已断开，请核对 Browser Use 与 Chromium 配置", {
        cause: error,
      });
    }
  }

  return {
    execute(args: BrowserArgs, signal?: AbortSignal) {
      const call = tail.then(() => run(args, signal));
      tail = call.then(
        () => undefined,
        () => undefined,
      );
      return call;
    },
    close() {
      lifetime.abort();
      return (closing ??= tail.then(release));
    },
  };
}
