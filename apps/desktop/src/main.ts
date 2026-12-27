/**
 * macOS 单团队客户端。主进程负责连接、窗口交接和清除站点数据。
 * 登录、任务和实时连接属于团队网页，本机设备由独立进程管理。
 */
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  powerMonitor,
  protocol,
  session,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { createDeviceManager } from "./device-manager.ts";
import { startDeviceWorker } from "./device-process.ts";
import { reviewDeviceBrowser } from "./device-review.ts";
import { deviceWindow } from "./device-window.ts";
import type { Welcome } from "./bridge.ts";
import { newProfile, readProfile, removeProfile, writeProfile, type Profile } from "./profile.ts";
import { clearTeam, teamSession, teamWindow } from "./site.ts";
import { isTeamUrl, normalizeOrigin, probeTeam } from "./team.ts";
import { registerWelcome, welcomeWindow } from "./welcome.ts";

protocol.registerSchemesAsPrivileged([
  { scheme: "minibot-app", privileges: { standard: true, secure: true } },
]);

// 开发版与安装版不共用登录态。显式指定的用户目录供隔离验证使用。
if (!app.isPackaged && !app.commandLine.hasSwitch("user-data-dir"))
  app.setPath("userData", join(app.getPath("appData"), "minibot-dev"));
const directory = app.getPath("userData");
let saved: Profile | undefined;
let welcome: BrowserWindow | undefined;
let team: BrowserWindow | undefined;
let switching = false;
let quitting = false;
let quitReady = false;
let devices: Awaited<ReturnType<typeof createDeviceManager>> | undefined;
let tray: Tray | undefined;
let pending: { controller: AbortController; done: Promise<{ error?: string }> } | undefined;

function activate() {
  const win = team ?? welcome;
  if (!win) {
    // 刚关掉连接页就从程序坞重开时，先等旧连接释放分区，再恢复自动连接。
    if (pending) {
      void pending.done.then(
        () => showWelcome(),
        () => showWelcome("上一次连接中断，请重试。"),
      );
    } else showWelcome();
    return;
  }
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function showWelcome(error?: string) {
  if (quitting || switching || team || welcome) return;
  const initial: Welcome = {
    autoConnect: Boolean(saved && !error),
    ...(saved && { origin: saved.origin }),
    ...(error && { error }),
  };
  const win = welcomeWindow({
    initial: async () => initial,
    connect(input) {
      if (pending || switching || welcome !== win)
        return Promise.resolve({ error: "正在处理上一次连接，请稍后重试。" });
      const controller = new AbortController();
      const done = connect(input, controller.signal).finally(() => {
        pending = undefined;
      });
      pending = { controller, done };
      return done;
    },
    async cancel() {
      const attempt = pending;
      attempt?.controller.abort();
      await attempt?.done;
    },
    forget: () => forget(win),
  });
  welcome = win;
  win.on("closed", () => {
    if (welcome !== win) return;
    welcome = undefined;
    pending?.controller.abort();
  });
  installMenu();
}

async function connect(input: string, signal: AbortSignal): Promise<{ error?: string }> {
  const origin = normalizeOrigin(input);
  if (!origin) return { error: "请填写 HTTPS 根地址，例如 https://bot.example.com。" };
  if (saved && saved.origin !== origin) return { error: "请先选择「更换团队」。" };

  // 健康检查不使用已登录的分区，跨站重定向在发请求前拦截。
  const check = session.fromPartition("probe", { cache: false });
  check.webRequest.onBeforeRequest(({ url }, reply) =>
    reply({ cancel: url !== origin + "/api/health" }),
  );
  try {
    await probeTeam(
      origin,
      (url, options) => check.fetch(url instanceof URL ? url.href : url, options),
      signal,
    );
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "无法连接团队站点，请重试。" };
  }
  if (signal.aborted || quitting) return { error: "已取消连接。" };

  const profile = saved ?? newProfile(origin);
  const win = teamWindow(profile);
  const stop = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  const cancel = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  stop.addEventListener("abort", cancel, { once: true });
  // loadURL 在反向代理返回自定义 404 或 502 网页时仍可能成功。
  let ready = false;
  win.webContents.once("did-navigate", (_event, url, status) => {
    ready = isTeamUrl(url, origin) && status >= 200 && status < 300;
  });
  let wrote = false;
  let error = "团队页面未能加载，请检查地址或网络后重试。";
  try {
    await win.loadURL(origin + "/");
    stop.throwIfAborted();
    if (!ready || !isTeamUrl(win.webContents.getURL(), origin)) return { error };
    if (!saved) {
      error = "无法保存团队地址，请检查磁盘空间和文件权限。";
      await writeProfile(directory, profile);
      wrote = true;
    }
    stop.throwIfAborted();
    if (quitting || win.isDestroyed()) return { error: "已取消连接。" };
    saved = profile;
    devices?.attach(profile);
    showTeam(win);
    return {};
  } catch {
    if (signal.aborted) return { error: "已取消连接。" };
    if (stop.aborted) return { error: "团队页面加载超时，请检查网络后重试。" };
    return { error };
  } finally {
    stop.removeEventListener("abort", cancel);
    if (team !== win) {
      if (!win.isDestroyed()) win.destroy();
      // 首次连接中止时回收新分区。已登录团队的短暂网络故障不能清掉会话。
      if (!saved) {
        await clearTeam(profile);
        if (wrote) await removeProfile(directory);
      }
    }
  }
}

function showTeam(win: BrowserWindow) {
  team = win;
  const previous = welcome;
  welcome = undefined;
  installMenu();
  const disconnect = (error: string) => {
    if (team !== win || quitting || switching) return;
    team = undefined;
    showWelcome(error);
    win.destroy();
  };
  win.webContents.on("render-process-gone", () => disconnect("团队窗口意外关闭，请重新连接。"));
  win.webContents.on("did-navigate", (_event, _url, status) => {
    if (status >= 400) disconnect("无法打开团队页面，请检查网络后重试。");
  });
  win.webContents.on("did-fail-load", (_event, code, _reason, _url, isMainFrame) => {
    // Chromium 会在取消导航或把请求交给下载面板时返回 ERR_ABORTED。
    if (isMainFrame && code !== -3) disconnect("无法打开团队页面，请检查网络后重试。");
  });
  win.on("closed", () => {
    if (team === win) team = undefined;
  });
  win.show();
  previous?.destroy();
}

/** 确认后先关掉旧团队的页面，再清空分区。清空失败时保留原站点供用户重试。 */
async function forget(parent: BrowserWindow): Promise<boolean> {
  if (!saved || switching || pending || parent.isDestroyed()) return false;
  switching = true;
  try {
    const answer = await dialog.showMessageBox(parent, {
      type: "question",
      message: "更换团队？",
      detail: `将关闭本机设备并发起解除配对，清除这台 Mac 上 ${saved.origin} 的登录状态、网页缓存和未发送的草稿。团队数据和已下载的文件会保留。`,
      buttons: ["取消", "更换团队"],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer.response !== 1 || parent.isDestroyed() || quitting) return false;
    await devices?.detach(saved);
    team?.destroy();
    await clearTeam(saved);
    await removeProfile(directory);
    saved = undefined;
    return true;
  } finally {
    switching = false;
  }
}

function changeTeam() {
  if (!team || switching) return;
  void forget(team).then(
    (changed) => {
      if (changed) showWelcome();
    },
    () => {
      if (team) dialog.showErrorBox("未能更换团队", "请稍后重试。");
      else showWelcome("未能清除之前的团队，请重新尝试「更换团队」。");
    },
  );
}

function deviceMenu(): MenuItemConstructorOptions[] {
  return [
    { label: devices?.status() ?? "本机设备暂不可用", enabled: false },
    {
      label: devices?.paired() ? "管理这台 Mac…" : "接入这台 Mac…",
      enabled: devices?.canOpen() ?? false,
      click: () => devices?.open(),
    },
    {
      label: "暂停本机访问",
      enabled: devices?.active() ?? false,
      click: () =>
        void devices?.pause().catch(() => {
          dialog.showErrorBox("无法保存暂停状态", "请检查本机配置目录后重试。");
        }),
    },
  ];
}

function installMenu() {
  if (tray) {
    tray.setToolTip("minibot · " + (devices?.status() ?? "本机访问未启用"));
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "打开 minibot", click: activate },
        ...deviceMenu(),
        { role: "quit", label: "退出 minibot" },
      ]),
    );
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "minibot",
        submenu: [
          { role: "about", label: "关于 minibot" },
          { label: "更换团队…", enabled: Boolean(team), click: changeTeam },
          { type: "separator" },
          { role: "hide", label: "隐藏 minibot" },
          { role: "hideOthers", label: "隐藏其他" },
          { role: "unhide", label: "全部显示" },
          { type: "separator" },
          { role: "quit", label: "退出 minibot" },
        ],
      },
      { role: "editMenu", label: "编辑" },
      { label: "设备", submenu: deviceMenu() },
      {
        label: "显示",
        submenu: [
          { role: "reload", label: "重新载入", enabled: Boolean(team) },
          { type: "separator" },
          { role: "resetZoom", label: "实际大小" },
          { role: "zoomIn", label: "放大" },
          { role: "zoomOut", label: "缩小" },
          { type: "separator" },
          { role: "togglefullscreen", label: "进入全屏幕" },
        ],
      },
      { role: "windowMenu", label: "窗口" },
    ]),
  );
}

async function start() {
  await app.whenReady();
  registerWelcome();
  try {
    devices = await createDeviceManager(directory, installMenu, {
      dialog,
      locked: powerMonitor.getSystemIdleState(1) === "locked",
      teamSession,
      startWorker: startDeviceWorker,
      createWindow: deviceWindow,
      reviewBrowser: reviewDeviceBrowser,
    });
    const image = nativeImage
      .createFromNamedImage("NSStatusAvailable")
      .resize({ width: 14, height: 14 });
    image.setTemplateImage(true);
    tray = new Tray(image);
  } catch {
    // 设备记录无法读取时不恢复任何本机访问，团队登录仍由原分区处理。
  }
  powerMonitor.on("lock-screen", () => devices?.suspend("screen"));
  powerMonitor.on("unlock-screen", () => devices?.wake("screen"));
  powerMonitor.on("suspend", () => devices?.suspend("power"));
  powerMonitor.on("resume", () => devices?.wake("power"));
  let error: string | undefined;
  try {
    saved = await readProfile(directory);
  } catch {
    error = "无法读取已保存的团队，请重新填写团队地址。";
  }
  showWelcome(error);
  app.on("activate", activate);
  app.on("second-instance", activate);
}

if (process.platform !== "darwin" || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // 遵循 Mac 的窗口习惯。关窗后可从程序坞重新打开，完全退出由应用菜单处理。
  app.on("window-all-closed", () => {
    if (!switching && !quitting) installMenu();
  });
  app.on("before-quit", (event) => {
    if (quitReady) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    pending?.controller.abort();
    void Promise.allSettled([devices?.stop(), pending?.done]).finally(() => {
      quitReady = true;
      app.quit();
    });
  });
  void start().catch(() => {
    dialog.showErrorBox("无法启动 minibot", "请重新打开应用或重新安装。");
    app.quit();
  });
}
