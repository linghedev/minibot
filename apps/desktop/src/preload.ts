/** 仅在应用自带的连接页载入，固定通道和参数，网页不能取得原始 IPC 对象。 */
import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge, DeviceBridge, ReviewBridge } from "./bridge.ts";

const desktop: DesktopBridge = {
  initial: () => ipcRenderer.invoke("minibot:initial"),
  connect: (input) => ipcRenderer.invoke("minibot:connect", input),
  cancel: () => ipcRenderer.invoke("minibot:cancel"),
  forget: () => ipcRenderer.invoke("minibot:forget"),
};

contextBridge.exposeInMainWorld("minibot", desktop);

const device: DeviceBridge = {
  view: () => ipcRenderer.invoke("device:view"),
  chooseRoot: (create) => ipcRenderer.invoke("device:root", create),
  pair: (input) => ipcRenderer.invoke("device:pair", input),
  manage: (operation) => ipcRenderer.invoke("device:manage", operation),
  component: (name, operation) => ipcRenderer.invoke("device:component", name, operation),
  browser: (operation, site) => ipcRenderer.invoke("device:browser", operation, site),
};
contextBridge.exposeInMainWorld("minibotDevice", device);

const review: ReviewBridge = {
  view: () => ipcRenderer.invoke("review:view"),
  decide: (approved) => ipcRenderer.invoke("review:decision", approved),
};
contextBridge.exposeInMainWorld("minibotReview", review);
