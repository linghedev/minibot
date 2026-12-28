/**
 * 浏览器通知的开关（D3，PRD C-14）：每个成员在每个浏览器里各自打开，存在这个浏览器的 `localStorage` 里，不经 server。
 * 默认关。打开时向浏览器申请授权，授权了才算打开；之后在浏览器设置里撤销了授权，也按关着算。
 *
 * 开关按成员分开存（键里带成员 id）：同一个浏览器换一个账号登录，不继承上一个人的选择。当前成员由外框登记（`setNotifyMember`）。
 * 浏览器存储读写都可能抛错（隐私模式、禁用了站点数据），这时按关着算、打不开。
 */
import { useSyncExternalStore } from "react";
import { type NotifySupport, notifySupport } from "./notify.ts";

let memberId = "";
let pending = false;
const listeners = new Set<() => void>();

const storageKey = () => `minibot.notify.${memberId}`;

function changed() {
  for (const listener of listeners) listener();
}

// 现在这个浏览器发通知的情况。
function browserSupport(): NotifySupport {
  const api = globalThis.Notification as typeof Notification | undefined;
  return notifySupport({
    hasApi: typeof api === "function",
    secure: globalThis.isSecureContext === true,
    permission: api?.permission,
  });
}

function stored(): boolean {
  try {
    return localStorage.getItem(storageKey()) === "on";
  } catch {
    // 读不到浏览器存储（隐私模式等），按没打开算。
    return false;
  }
}

function store(on: boolean) {
  try {
    if (on) localStorage.setItem(storageKey(), "on");
    else localStorage.removeItem(storageKey());
  } catch {
    // 写不进浏览器存储时开关保持原样，界面上看得到没打开。
  }
  changed();
}

/** 登记当前成员；开关按成员分开存。外框挂上时调用。 */
export function setNotifyMember(id: string): void {
  if (id === memberId) return;
  memberId = id;
  changed();
}

/** 现在要不要弹通知：开关打开、浏览器也允许。 */
export function notificationsOn(): boolean {
  return stored() && browserSupport() === "granted";
}

/**
 * 打开开关。还没问过浏览器时先申请授权，等结果出来：允许了才存成打开。
 * @returns 申请之后浏览器的情况；`granted` 表示已经打开
 */
export async function enableNotifications(): Promise<NotifySupport> {
  const requestedBy = memberId;
  let support = browserSupport();
  if (support === "default") {
    pending = true;
    changed();
    try {
      await Notification.requestPermission();
    } finally {
      pending = false;
      changed();
    }
    support = browserSupport();
  }
  if (requestedBy === memberId) store(support === "granted");
  return support;
}

/** 关掉开关。浏览器的授权不收回（网页做不到），只是不再弹。 */
export function disableNotifications(): void {
  store(false);
}

/** 设置页显示开关要的状态。 */
export type NotifyPrefs = {
  support: NotifySupport;
  /** 开关是不是打开的：存的是打开，并且浏览器允许。 */
  on: boolean;
  /** 正在等浏览器的授权弹窗。 */
  pending: boolean;
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  // 在浏览器设置里改了授权、别的标签页改了开关，回到这个页面时重新读一次。
  const recheck = () => listener();
  document.addEventListener("visibilitychange", recheck);
  window.addEventListener("storage", recheck);
  window.addEventListener("focus", recheck);
  return () => {
    listeners.delete(listener);
    document.removeEventListener("visibilitychange", recheck);
    window.removeEventListener("storage", recheck);
    window.removeEventListener("focus", recheck);
  };
}

// `useSyncExternalStore` 要求同样的状态返回同一个值，所以拼成字符串比较。
let lastKey = "";
let lastPrefs: NotifyPrefs = { support: "unsupported", on: false, pending: false };
function snapshot(): NotifyPrefs {
  const support = browserSupport();
  const on = stored() && support === "granted";
  const key = `${support}|${on}|${pending}`;
  if (key !== lastKey) {
    lastKey = key;
    lastPrefs = { support, on, pending };
  }
  return lastPrefs;
}

/** 开关的状态，变化时重新渲染。 */
export function useNotifyPrefs(): NotifyPrefs {
  return useSyncExternalStore(subscribe, snapshot);
}
