/** 设备窗口只显示内置资源。IPC 按窗口、顶层文档和固定参数校验，团队网页没有预加载脚本。 */
import { join } from "node:path";
import { app, BrowserWindow, session } from "electron";
import { z } from "zod";
import type { DeviceBridge } from "./bridge.ts";
import { preferences } from "./site.ts";

const url = "minibot-app://connect/device.html";

/** 关窗时窗口自己的 IPC 失效，在重开的窗口重新绑定。 */
export function deviceWindow(actions: DeviceBridge): BrowserWindow {
  const win = new BrowserWindow({
    title: "minibot · 本机设备",
    show: false,
    width: 600,
    height: 720,
    minWidth: 420,
    minHeight: 480,
    webPreferences: {
      ...preferences(session.fromPartition("connect")),
      preload: join(app.getAppPath(), "preload.cjs"),
      devTools: false,
    },
  });
  const contents = win.webContents;
  function trusted(event: Electron.IpcMainInvokeEvent) {
    const frame = event.senderFrame;
    if (!frame || event.sender !== contents || frame !== contents.mainFrame || frame.url !== url)
      throw new Error("请在本机设备窗口操作。");
  }
  contents.ipc.handle("device:view", (event) => {
    trusted(event);
    return actions.view();
  });
  contents.ipc.handle("device:root", (event, create: unknown) => {
    trusted(event);
    return actions.chooseRoot(z.boolean().parse(create));
  });
  contents.ipc.handle("device:pair", (event, input: unknown) => {
    trusted(event);
    return actions.pair(input);
  });
  contents.ipc.handle("device:manage", (event, operation: unknown) => {
    trusted(event);
    return actions.manage(z.enum(["pause", "resume", "revoke"]).parse(operation));
  });
  contents.ipc.handle("device:component", (event, name: unknown, operation: unknown) => {
    trusted(event);
    return actions.component(
      z.enum(["computer", "browser", "office"]).parse(name),
      z.enum(["status", "install", "enable", "disable", "permissions"]).parse(operation),
    );
  });
  contents.ipc.handle("device:browser", (event, operation: unknown, site: unknown) => {
    trusted(event);
    return actions.browser(
      z.enum(["login", "clear"]).parse(operation),
      z.string().max(2048).parse(site),
    );
  });
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  void win.loadURL(url).catch(() => {
    if (!win.isDestroyed()) win.destroy();
  });
  return win;
}
