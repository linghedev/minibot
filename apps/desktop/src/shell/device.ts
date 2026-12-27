/** 本机表单展示主进程的设备状态。所有账户、文件和授权动作通过限定接口完成。 */
import type { DeviceBridge } from "#bridge.ts";
import { startReviewPage } from "./review.ts";

function get<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const list = (value: string) =>
  value
    .split(/[,，\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);

function startDevicePage() {
  const desktop: DeviceBridge = window.minibotDevice;
  const form = get<HTMLFormElement>("device-form");
  const name = get<HTMLInputElement>("device-name");
  const apps = get<HTMLInputElement>("apps");
  const sites = get<HTMLInputElement>("sites");
  const site = get<HTMLSelectElement>("site");
  const component = get<HTMLSelectElement>("component-name");
  const sharing = get<HTMLSelectElement>("sharing");
  const boxes = [...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  let busy = false;

  function fields() {
    get("apps-section").hidden = !boxes.some((box) => box.checked && box.value === "computer");
    get("sites-section").hidden = !boxes.some((box) => box.checked && box.value === "browser");
  }

  form.addEventListener("change", fields);

  async function refresh() {
    const view = await desktop.view();
    get("team").textContent = [view.origin, view.ownerName].filter(Boolean).join(" · ");
    get("device-status").textContent = view.status;
    get("revocation-status").textContent = view.revocations
      ? `待完成的解除配对记录：${view.revocations}`
      : "";
    get("root").textContent = view.root || "未选择目录";
    const labels = { browser: "Browser Use", office: "Office", computer: "Computer Use" };
    get("disabled-components").textContent = view.disabledComponents.length
      ? "已停用：" + view.disabledComponents.map((item) => labels[item]).join("、")
      : "";
    get("login").hidden = view.disabledComponents.includes("browser");
    get("root-actions").hidden = view.paired;
    const settings = view.settings;
    if (settings) {
      name.value = settings.name;
      apps.value = settings.computerApps?.join(", ") ?? "";
      sites.value = settings.browserSites?.join(", ") ?? "";
      for (const box of boxes)
        box.checked = settings.capabilities.some((capability) => capability === box.value);
    }
    for (const input of form.querySelectorAll("input")) input.disabled = view.paired;
    get("sharing-section").hidden = view.paired;
    if (view.paired) sharing.value = "private";
    get("pair").hidden = view.paired;
    get("manage").hidden = !view.paired;
    get("pause").hidden = !view.enabled;
    get("resume").hidden = view.enabled || view.revoking || !view.confirmed;
    get("revoke").textContent = view.revoking ? "重试解除配对" : "解除配对";
    const origins = settings?.browserSites ?? [];
    get("browser-actions").hidden = !view.confirmed || view.revoking || origins.length === 0;
    if ([...site.options].map((option) => option.value).join(",") !== origins.join(",")) {
      site.replaceChildren(...origins.map((origin) => new Option(origin, origin)));
    }
    fields();
  }

  async function action(run: () => Promise<string>) {
    if (busy) return;
    busy = true;
    const buttons = [...document.querySelectorAll("button")];
    for (const button of buttons) button.disabled = true;
    get("result").textContent = "正在处理…";
    try {
      get("result").textContent = await run();
      await refresh();
    } catch {
      get("result").textContent = "操作失败，请关闭窗口后重试。";
    } finally {
      busy = false;
      for (const button of buttons) button.disabled = false;
    }
  }

  get("choose").addEventListener("click", () => void action(() => desktop.chooseRoot(false)));
  get("create").addEventListener("click", () => void action(() => desktop.chooseRoot(true)));
  for (const status of ["pause", "resume", "revoke"] as const)
    get(status).addEventListener("click", () => void action(() => desktop.manage(status)));
  for (const op of ["login", "clear"] as const)
    get(op).addEventListener("click", () => void action(() => desktop.browser(op, site.value)));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const capabilities = boxes.filter((box) => box.checked).map((box) => box.value);
    void action(() =>
      desktop.pair({
        name: name.value.trim(),
        capabilities,
        shared: sharing.value === "team",
        ...(capabilities.includes("computer") && { computerApps: list(apps.value) }),
        ...(capabilities.includes("browser") && { browserSites: list(sites.value) }),
      }),
    );
  });
  const componentActions = ["status", "install", "enable", "disable", "permissions"] as const;
  for (const op of componentActions) {
    document
      .querySelector<HTMLButtonElement>(`[data-action="${op}"]`)
      ?.addEventListener("click", () => {
        const value = component.value;
        if (value === "computer" || value === "browser" || value === "office")
          void action(() => desktop.component(value, op));
      });
  }
  component.addEventListener("change", () => {
    document.querySelector<HTMLButtonElement>('[data-action="permissions"]')!.hidden =
      component.value !== "computer";
  });
  void refresh().catch(() => {
    get("result").textContent = "无法读取本机设备状态。";
  });
  setInterval(() => {
    if (!busy)
      void refresh().catch(() => {
        get("device-status").textContent = "无法更新本机设备状态。";
      });
  }, 1500);
}

if (location.hash === "#review") startReviewPage();
else startDevicePage();
