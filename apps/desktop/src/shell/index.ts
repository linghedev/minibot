/**
 * 本地连接页通过预加载脚本请求主进程连接或更换团队。已保存的地址只能重试，
 * 确认清除后才可重新填写。连接取消后，忽略上一次请求迟到的结果。
 */
import type { DesktopBridge } from "#bridge.ts";

const desktop: DesktopBridge = window.minibot;
const form = document.querySelector("form")!;
const address = document.querySelector<HTMLInputElement>("#origin")!;
const submit = document.querySelector<HTMLButtonElement>("#connect")!;
const edit = document.querySelector<HTMLButtonElement>("#edit")!;
const forget = document.querySelector<HTMLButtonElement>("#forget")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
const notice = document.querySelector<HTMLParagraphElement>("#status")!;
const error = document.querySelector<HTMLParagraphElement>("#error")!;
const addressHint = "请填写团队管理员提供的 HTTPS 地址。";

type Phase = "loading" | "ready" | "connecting" | "cancelling" | "forgetting";
let phase: Phase = "loading";
let saved = false;
let attempt = 0;

function show(next: Phase, problem = "", hint = "") {
  phase = next;
  const ready = next === "ready";
  const connecting = next === "connecting" || next === "cancelling";
  const retry = saved || (Boolean(problem) && Boolean(address.value.trim()));
  address.readOnly = saved || !ready;
  address.setAttribute("aria-invalid", String(Boolean(problem) && !saved));
  submit.textContent = retry ? "重试" : "连接";
  submit.hidden = connecting;
  submit.disabled = !ready;
  edit.hidden = !ready || !retry || saved;
  forget.hidden = !saved || connecting;
  forget.disabled = !ready;
  cancel.hidden = !connecting;
  cancel.disabled = next !== "connecting";
  error.textContent = problem;
  notice.classList.toggle("busy", connecting);
  notice.textContent = problem ? "" : hint || (saved ? "更换团队后需要重新登录。" : addressHint);
}

function focusForm() {
  if (saved) submit.focus();
  else address.focus();
}

async function connect() {
  if (phase !== "ready") return;
  if (!address.value.trim()) {
    show("ready", "请填写团队地址。");
    address.focus();
    return;
  }
  const current = ++attempt;
  show("connecting", "", "正在连接团队…");
  try {
    const result = await desktop.connect(address.value);
    // 连接成功由主进程关闭本页。取消按钮负责恢复被打断的表单。
    if (current !== attempt || !result.error) return;
    show("ready", result.error);
  } catch {
    if (current !== attempt) return;
    show("ready", "连接中断，请重试。");
  }
  focusForm();
}

async function stopConnecting() {
  if (phase !== "connecting") return;
  attempt++;
  show("cancelling", "", "正在取消连接…");
  try {
    await desktop.cancel();
    show("ready", "", "已取消连接。");
  } catch {
    show("ready", "未能取消连接，请重新打开 minibot。");
  }
  focusForm();
}

async function changeTeam() {
  if (phase !== "ready" || !saved) return;
  const previous = error.textContent;
  show("forgetting");
  try {
    if (await desktop.forget()) {
      saved = false;
      address.value = "";
      show("ready");
    } else {
      show("ready", previous);
    }
  } catch {
    show("ready", "未能清除之前的团队，请再试一次「更换团队」。");
  }
  focusForm();
}

async function start() {
  try {
    const initial = await desktop.initial();
    saved = Boolean(initial.origin);
    address.value = initial.origin ?? "";
    show("ready", initial.error);
    if (saved && initial.autoConnect && !initial.error) {
      await connect();
      return;
    }
  } catch {
    show("ready", "无法读取团队设置，请重新打开 minibot。");
  }
  focusForm();
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void connect();
});
address.addEventListener("input", () => {
  // 只在第一次修改时清掉错误或取消提示，避免读屏软件随每次按键重复播报。
  if (phase === "ready" && !saved && notice.textContent !== addressHint) show("ready");
});
edit.addEventListener("click", () => {
  address.focus();
  address.select();
});
cancel.addEventListener("click", () => void stopConnecting());
forget.addEventListener("click", () => void changeTeam());
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing) void stopConnecting();
});

void start();
