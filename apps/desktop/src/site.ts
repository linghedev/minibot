/**
 * 团队网页和预览窗口共享一个独立分区，两个窗口都没有预加载脚本。当前站点决定
 * 可以请求的网络地址。站外链接必须经过系统对话框，下载由系统保存面板选择位置。
 */
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  session,
  shell,
  type Session,
  type WebPreferences,
} from "electron";
import { allowRequest, canNavigate, externalLink, suggestedFileName, teamFile } from "./policy.ts";
import type { Profile } from "./profile.ts";
import { isTeamUrl } from "./team.ts";

/** 所有窗口都使用 Chromium 沙箱。只有应用自己的连接页可以另配预加载脚本。 */
export function preferences(partition: Session): WebPreferences {
  return {
    session: partition,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webviewTag: false,
    webSecurity: true,
    navigateOnDragDrop: false,
    disableDialogs: true,
    spellcheck: false,
    devTools: !app.isPackaged,
  };
}

const configured = new WeakSet<Session>();

/** 主进程读取该团队独占分区的 Cookie。远程窗口仍没有任何设备接口。 */
export function teamSession({ id, origin }: Profile) {
  const partition = session.fromPartition("persist:team-" + id);
  // 重连可能沿用同一分区，下载事件不能重复安装。
  if (configured.has(partition)) return partition;
  configured.add(partition);
  partition.webRequest.onBeforeRequest(({ url, resourceType, frame }, callback) => {
    callback({ cancel: !allowRequest(url, origin, resourceType, frame) });
  });
  // 不覆盖部署者的策略。HTML 附件的沙箱 srcdoc 继承父页面策略，需要内联脚本，
  // 在线文档的组件还需要 WebAssembly。导航、网络请求和本机权限另行限制。
  partition.webRequest.onHeadersReceived(({ responseHeaders, resourceType }, callback) => {
    const headers = responseHeaders ?? {};
    if (
      resourceType !== "mainFrame" ||
      Object.keys(headers).some((name) => name.toLowerCase() === "content-security-policy")
    )
      return callback({});
    callback({
      responseHeaders: {
        ...headers,
        "Content-Security-Policy": [
          [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "worker-src 'self' blob:",
            "connect-src 'self' blob: wss://" + new URL(origin).host,
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join("; "),
        ],
      },
    });
  });
  // 网页按已登录成员的开关发送通知。子框架、后台脚本和其他站点没有此权限。
  partition.setPermissionCheckHandler(
    (contents, permission, requestingOrigin, details) =>
      Boolean(contents) &&
      details.isMainFrame &&
      isTeamUrl(requestingOrigin, origin) &&
      (permission === "notifications" ||
        (permission === "clipboard-sanitized-write" && Boolean(contents?.isFocused()))),
  );
  partition.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      details.isMainFrame &&
        isTeamUrl(details.requestingUrl, origin) &&
        (permission === "notifications" ||
          (permission === "clipboard-sanitized-write" && contents.isFocused())),
    );
  });
  partition.on("will-download", (event, item, contents) => {
    if (
      !contents ||
      contents.isDestroyed() ||
      !isTeamUrl(contents.getURL(), origin) ||
      !teamFile(item.getURL(), origin) ||
      !item.getURLChain().every((url) => teamFile(url, origin))
    ) {
      event.preventDefault();
      return;
    }
    // 不调用 setSavePath，否则 Chromium 会跳过用户确认。
    item.setSaveDialogOptions({
      title: "保存团队文件",
      defaultPath: join(app.getPath("downloads"), suggestedFileName(item.getFilename())),
    });
  });
  return partition;
}

/** 调用前先销毁旧团队的所有页面，避免清理期间又写回登录状态。 */
export async function clearTeam(profile: Profile): Promise<void> {
  const partition = teamSession(profile);
  await partition.closeAllConnections();
  await partition.clearAuthCache();
  await partition.clearData();
  await partition.cookies.flushStore();
}

const confirming = new WeakSet<BrowserWindow>();

async function openExternal(parent: BrowserWindow, raw: string, origin: string) {
  const url = externalLink(raw, origin);
  if (!url || parent.isDestroyed() || !parent.isFocused() || confirming.has(parent)) return;
  confirming.add(parent);
  try {
    const answer = await dialog.showMessageBox(parent, {
      type: "question",
      message: "在默认浏览器中打开外部链接？",
      detail: url.origin,
      buttons: ["取消", "打开"],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer.response === 1 && !parent.isDestroyed()) await shell.openExternal(url.href);
  } catch {
    if (!parent.isDestroyed()) dialog.showErrorBox("无法打开链接", "请检查默认浏览器设置。");
  } finally {
    confirming.delete(parent);
  }
}

/** 只创建窗口，不加载页面。主进程确认导航成功并保存站点后才显示团队页。 */
export function teamWindow(profile: Profile): BrowserWindow {
  const { origin } = profile;
  const partition = teamSession(profile);
  const title = "minibot · " + new URL(origin).host;
  const main = new BrowserWindow({
    title,
    show: false,
    width: 1180,
    height: 800,
    minWidth: 480,
    minHeight: 420,
    webPreferences: preferences(partition),
  });
  let preview: BrowserWindow | undefined;

  function secure(win: BrowserWindow) {
    const contents = win.webContents;
    // 用户始终能从系统标题栏核对站点。团队页面不能把它替换成另一个域名。
    win.on("page-title-updated", (event) => event.preventDefault());
    contents.on("will-frame-navigate", (event) => {
      if (canNavigate(event.url, origin, event.isMainFrame, event.frame?.parent?.url)) return;
      event.preventDefault();
      if (event.isMainFrame) void openExternal(win, event.url, origin);
    });
    contents.on("will-redirect", (event) => {
      if (!canNavigate(event.url, origin, event.isMainFrame)) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url, postBody }) => {
      if (!postBody && win.isFocused()) {
        if (isTeamUrl(url, origin)) openPreview(url);
        else void openExternal(win, url, origin);
      }
      return { action: "deny" };
    });
  }

  // 同站的 PDF 和图片链接使用新窗口，保留聊天位置，忽略网页传入的窗口参数。
  function openPreview(url: string) {
    if (!preview || preview.isDestroyed()) {
      preview = new BrowserWindow({
        title,
        width: 900,
        height: 720,
        webPreferences: preferences(partition),
      });
      secure(preview);
    }
    const win = preview;
    win.focus();
    void win.loadURL(url).catch(() => {
      if (win.isDestroyed()) return;
      win.destroy();
      dialog.showErrorBox("无法打开预览", "请检查团队连接，或下载文件后打开。");
    });
  }

  secure(main);
  main.on("closed", () => {
    if (preview && !preview.isDestroyed()) preview.destroy();
  });
  return main;
}
