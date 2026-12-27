/** 仅在应用自带的连接页载入，固定通道和参数，网页不能取得原始 IPC 对象。 */
import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "./bridge.ts";

const desktop: DesktopBridge = {
  initial: () => ipcRenderer.invoke("minibot:initial"),
  connect: (input) => ipcRenderer.invoke("minibot:connect", input),
  cancel: () => ipcRenderer.invoke("minibot:cancel"),
  forget: () => ipcRenderer.invoke("minibot:forget"),
};

contextBridge.exposeInMainWorld("minibot", desktop);
