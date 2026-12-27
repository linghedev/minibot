/** 网站摘录只交给本地受信窗口。正文和目标都不写入日志、网页会话或记录。 */
import { join } from "node:path";
import { app, BrowserWindow, session, type IpcMainInvokeEvent } from "electron";
import type { BrowserReview } from "./device-contract.ts";
import { preferences } from "./site.ts";

const url = "minibot-app://connect/device.html#review";

/** 显示实际正文。关闭窗口、取消或会话中止均拒绝回传。 */
export function reviewDeviceBrowser(
  input: BrowserReview & { team: string; account: string },
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const win = new BrowserWindow({
    title: "minibot · 核对网站摘录",
    show: false,
    width: 680,
    height: 720,
    minWidth: 400,
    minHeight: 500,
    webPreferences: {
      ...preferences(session.fromPartition("connect")),
      preload: join(app.getAppPath(), "preload.cjs"),
      devTools: false,
    },
  });
  win.setContentProtection(true);
  const contents = win.webContents;
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  function trusted(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    return Boolean(
      frame && event.sender === contents && frame === contents.mainFrame && frame.url === url,
    );
  }
  return new Promise((resolve) => {
    let shown = false;
    let finished = false;
    function finish(allowed: boolean) {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", cancel);
      if (!win.isDestroyed()) win.destroy();
      resolve(allowed && !signal.aborted);
    }
    const cancel = () => finish(false);
    contents.ipc.handle("review:view", (event) => {
      if (!trusted(event) || signal.aborted) throw new Error("确认窗口已经失效。");
      shown = true;
      return input;
    });
    contents.ipc.handle("review:decision", (event, answer: unknown) => {
      if (trusted(event)) finish(shown && answer === true);
    });
    win.once("closed", cancel);
    contents.once("render-process-gone", cancel);
    win.once("ready-to-show", () => {
      if (!signal.aborted && !win.isDestroyed()) win.show();
    });
    signal.addEventListener("abort", cancel, { once: true });
    void win.loadURL(url).catch(cancel);
  });
}
