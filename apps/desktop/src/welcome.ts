/**
 * 连接页与远端窗口隔离。只向自己的无持久化分区注册固定的四个资源，
 * IPC 也只在这个窗口的顶层文档里有效。
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  nativeTheme,
  session,
  type IpcMainInvokeEvent,
} from "electron";
import type { DesktopBridge } from "./bridge.ts";
import { preferences } from "./site.ts";

const page = "minibot-app://connect/index.html";

/** 应用就绪后注册一次。请求路径只用于查表，不能指定本机文件名。 */
export function registerWelcome() {
  const local = session.fromPartition("connect");
  const assets = new Map([
    ["index.html", "text/html; charset=utf-8"],
    ["index.css", "text/css; charset=utf-8"],
    ["index.js", "text/javascript; charset=utf-8"],
    ["logo.svg", "image/svg+xml"],
    ["device.html", "text/html; charset=utf-8"],
    ["device.css", "text/css; charset=utf-8"],
    ["device.js", "text/javascript; charset=utf-8"],
  ]);
  local.protocol.handle("minibot-app", async ({ url, method }) => {
    const target = new URL(url);
    if (target.hash === "#review" && target.pathname === "/device.html") target.hash = "";
    const name = target.pathname.slice(1);
    const type = assets.get(name);
    if (method !== "GET" || !type || target.href !== "minibot-app://connect/" + name)
      return new Response(null, { status: 404 });
    const data = await readFile(join(app.getAppPath(), "shell", name));
    return new Response(data, {
      headers: { "content-type": type, "x-content-type-options": "nosniff" },
    });
  });
  local.setPermissionCheckHandler(() => false);
  local.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
}

/** 先绑定事件再加载连接页，窗口销毁时其 IPC 处理器一起失效。 */
export function welcomeWindow(actions: DesktopBridge): BrowserWindow {
  const win = new BrowserWindow({
    title: "minibot",
    width: 560,
    height: 440,
    useContentSize: true,
    minWidth: 380,
    minHeight: 370,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#121212" : "#fcfcfc",
    webPreferences: {
      ...preferences(session.fromPartition("connect")),
      preload: join(app.getAppPath(), "preload.cjs"),
    },
  });
  const contents = win.webContents;
  const trusted = (event: IpcMainInvokeEvent) => {
    const frame = event.senderFrame;
    if (!frame || event.sender !== contents || frame !== contents.mainFrame || frame.url !== page)
      throw new Error("请在连接团队窗口操作。");
  };
  contents.ipc.handle("minibot:initial", (event) => {
    trusted(event);
    return actions.initial();
  });
  contents.ipc.handle("minibot:connect", (event, input: unknown) => {
    trusted(event);
    if (typeof input !== "string") throw new Error("请填写团队地址。");
    return actions.connect(input);
  });
  contents.ipc.handle("minibot:cancel", (event) => {
    trusted(event);
    return actions.cancel();
  });
  contents.ipc.handle("minibot:forget", (event) => {
    trusted(event);
    return actions.forget();
  });
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  // 启动时立刻退出会先取消 loadURL，再销毁窗口。此时 isDestroyed() 仍可能为假。
  let closing = false;
  win.once("close", () => {
    closing = true;
  });
  win.once("ready-to-show", () => {
    if (!closing && !win.isDestroyed()) win.show();
  });
  void win.loadURL(page).catch(() => {
    if (closing || win.isDestroyed()) return;
    dialog.showErrorBox("无法打开连接页", "请确认应用完整，或重新安装 minibot。");
    win.destroy();
    app.quit();
  });
  return win;
}
