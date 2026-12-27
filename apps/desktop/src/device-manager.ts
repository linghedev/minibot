/** 主进程管理桌面设备。设备凭证只存在于子进程的独立槽位，团队窗口不参与本机操作。 */
import { randomUUID } from "node:crypto";
import { mkdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserWindow, Dialog, Session } from "electron";
import {
  currentDeviceAccount,
  pairDeviceAccount,
  removeDeviceAccount,
  shareNewDevice,
  watchDeviceAccount,
} from "./device-account.ts";
import {
  devicePairFormSchema,
  type DeviceRecord,
  type WorkerReply,
  type WorkerRequest,
} from "./device-contract.ts";
import type { startDeviceWorker } from "./device-process.ts";
import { readDevices, removeDevice, writeDevice } from "./device-store.ts";
import type { deviceWindow } from "./device-window.ts";
import type { reviewDeviceBrowser } from "./device-review.ts";
import type { Profile } from "./profile.ts";

const resultText = {
  offline: "设备离线，应用会重试连接。",
  stopped: "本机访问已暂停。",
  revoked: "设备已解除配对。",
  auth: "无法核对设备身份，请在团队检查配对状态。",
  upgrade: "设备与团队版本不同，请升级后重试。",
  invalid: "无法确认设备连接。",
  declined: "已取消配对。",
  unpaired: "本机设备尚未完成配对。",
  changed: "操作目录已变化。请解除配对后重新选择目录。",
  cleanup: "本机访问已停用，等待清除网站登录。",
  ok: "操作已完成。",
  error: "设备启动检查失败。",
};

type Worker = ReturnType<typeof startDeviceWorker>;

/** 账号或电源状态变化时取消正在执行的本机操作。管理窗口和应用菜单只读取有限状态。 */
export async function createDeviceManager(
  directory: string,
  changed: () => void,
  dependencies: {
    dialog: Pick<Dialog, "showMessageBox" | "showOpenDialog">;
    locked: boolean;
    teamSession: (site: Profile) => Session;
    currentAccount?: typeof currentDeviceAccount;
    requestPair?: typeof pairDeviceAccount;
    shareDevice?: typeof shareNewDevice;
    startWorker: typeof startDeviceWorker;
    createWindow: typeof deviceWindow;
    reviewBrowser: typeof reviewDeviceBrowser;
    write?: typeof writeDevice;
  },
) {
  const { dialog, startWorker, teamSession, createWindow, reviewBrowser } = dependencies;
  const currentAccount = dependencies.currentAccount ?? currentDeviceAccount;
  const requestPair = dependencies.requestPair ?? pairDeviceAccount;
  const shareDevice = dependencies.shareDevice ?? shareNewDevice;
  const write = dependencies.write ?? writeDevice;
  const devices = await readDevices(directory);
  let profile: Profile | undefined;
  let partition: Session | undefined;
  let unwatch: (() => void) | undefined;
  let window: BrowserWindow | undefined;
  let action: AbortController | undefined;
  let connection: Worker | undefined;
  let lifecycle = new AbortController();
  let locked = dependencies.locked;
  let sleeping = false;
  let closed = false;
  let checking = false;
  let pausing = false;
  let blockedSlot: string | undefined;
  let detaching = false;
  let writes = Promise.resolve();
  let status = "本机访问未启用。";
  let staleRoot = "";
  const revocations = new Map<string, Worker>();
  const localWorkers = new Set<Worker>();
  type Preview = Extract<WorkerReply, { kind: "review" }>;
  let reviewPending: { worker: Worker; requestId: string; controller: AbortController } | undefined;

  const record = (site = profile) =>
    devices.find((device) => device.profileId === site?.id && device.origin === site?.origin);
  const canReview = (worker: Worker, device: DeviceRecord) =>
    connection === worker &&
    record()?.slotId === device.slotId &&
    record()?.status === "enabled" &&
    !closed &&
    !locked &&
    !sleeping &&
    !detaching &&
    !pausing &&
    blockedSlot !== device.slotId;
  function update(message: string) {
    if (status === message) return;
    status = message;
    changed();
  }

  function rotate() {
    lifecycle.abort();
    lifecycle = new AbortController();
    action?.abort();
    return Promise.all([stopConnection(), ...Array.from(localWorkers, (worker) => worker.stop())]);
  }

  function writeInOrder(run: () => Promise<void>) {
    const done = writes.then(run);
    writes = done.catch(() => {
      // 调用者显示本次失败，后续暂停和撤销仍可写入。
    });
    return done;
  }

  async function save(device: DeviceRecord, signal?: AbortSignal) {
    await writeInOrder(async () => {
      signal?.throwIfAborted();
      await write(directory, device);
      const index = devices.findIndex((item) => item.slotId === device.slotId);
      if (index < 0) devices.push(device);
      else devices[index] = device;
      changed();
    });
  }

  async function erase(device: DeviceRecord) {
    await writeInOrder(async () => {
      await removeDevice(directory, device);
      const index = devices.findIndex((item) => item.slotId === device.slotId);
      if (index >= 0) devices.splice(index, 1);
      changed();
    });
  }

  async function revoke(device: DeviceRecord, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    const existing = revocations.get(device.slotId);
    if (existing) {
      await existing.done;
      return !devices.some((stored) => stored.slotId === device.slotId);
    }
    const worker = startWorker({ kind: "connect", device }, () => {});
    revocations.set(device.slotId, worker);
    const cancel = () => void worker.stop();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = await worker.done;
      signal.throwIfAborted();
      const team = partition;
      const member =
        team &&
        profile?.origin === device.origin &&
        (await currentAccount(team, device.origin, signal).catch(() => undefined));
      // 成功配对但来不及保存身份时，可用原成员会话按预分配 ID 补撤销。
      if (
        result.result === "revoked" ||
        (result.result === "unpaired" &&
          (device.policyVersion === undefined ||
            (team &&
              member &&
              member.id === device.ownerId &&
              (await removeDeviceAccount(team, device.origin, device.deviceId, signal)))))
      ) {
        await erase(device);
        return true;
      }
      return false;
    } finally {
      revocations.delete(device.slotId);
      signal.removeEventListener("abort", cancel);
    }
  }

  function stopConnection() {
    if (!connection) return undefined;
    cancelReview(connection);
    return connection.stop();
  }

  function cancelReview(worker: Worker, requestId?: string) {
    if (reviewPending?.worker === worker && (!requestId || reviewPending.requestId === requestId)) {
      reviewPending.controller.abort();
      reviewPending = undefined;
    }
  }

  function handleReview(worker: Worker, device: DeviceRecord, message: Preview) {
    const site = URL.parse(message.review.url)?.origin;
    const team = partition;
    const current = record();
    if (
      reviewPending ||
      !canReview(worker, device) ||
      !team ||
      !site ||
      !current?.settings.browserSites?.includes(site) ||
      current.disabledComponents?.includes("browser")
    ) {
      worker.decide(message.requestId, false);
      return;
    }
    const controller = new AbortController();
    reviewPending = { worker, requestId: message.requestId, controller };
    const signal = AbortSignal.any([
      controller.signal,
      lifecycle.signal,
      AbortSignal.timeout(180_000),
    ]);
    const checkAccount = async () => {
      signal.throwIfAborted();
      const account = await currentAccount(team, device.origin, signal);
      signal.throwIfAborted();
      return canReview(worker, device) &&
        account?.id === device.ownerId &&
        account.name === message.review.memberName
        ? account
        : undefined;
    };
    void (async () => {
      const account = await checkAccount();
      if (!account) return false;
      const allowed = await reviewBrowser(
        {
          ...message.review,
          team: device.origin,
          account: account.name + "（" + account.email + "）",
        },
        signal,
      );
      return allowed && Boolean(await checkAccount());
    })()
      .then(
        (allowed) => worker.decide(message.requestId, allowed && !signal.aborted),
        () => worker.decide(message.requestId, false),
      )
      .finally(() => {
        if (reviewPending?.controller === controller) reviewPending = undefined;
      });
  }

  async function pulse() {
    if (checking || closed || locked || sleeping || pausing || detaching) return;
    checking = true;
    const signal = lifecycle.signal;
    try {
      const current = record();
      if (current?.status === "enabled" && blockedSlot !== current.slotId && partition && profile) {
        const owner = await currentAccount(partition, profile.origin, signal);
        signal.throwIfAborted();
        if (!owner || owner.id !== current.ownerId) {
          await stopConnection();
          update("无法核对原团队账号，本机访问已暂停。");
        } else if (!connection && !action && !pausing && !detaching && record() === current) {
          const worker = startWorker({ kind: "connect", device: current }, (message) => {
            if (!signal.aborted && message.kind === "ready") update("设备在线");
            if (message.kind === "review") handleReview(worker, current, message);
            if (message.kind === "review.cancel") cancelReview(worker, message.requestId);
          });
          connection = worker;
          void worker.done
            .then(async (reply) => {
              cancelReview(worker);
              const wasActive = connection === worker;
              if (wasActive) connection = undefined;
              if (!wasActive || signal.aborted || action) return;
              if (reply.result === "revoked") await erase(current);
              else if (reply.result !== "offline" && reply.result !== "stopped")
                await save(
                  {
                    ...current,
                    status: reply.result === "cleanup" ? "revoking" : "paused",
                  },
                  signal,
                );
              update(reply.message ?? resultText[reply.result]);
            })
            .catch(() => update("无法保存本机设备状态。"));
        }
      }
      for (const pending of devices.filter((device) => device.status === "revoking")) {
        if (action || signal.aborted) break;
        const done = await revoke(pending, signal);
        if (record()?.slotId === pending.slotId || (done && profile?.id === pending.profileId))
          update(done ? resultText.revoked : "已停用，待服务器确认解除。");
      }
    } catch {
      if (!signal.aborted) {
        await stopConnection();
        update("无法复核团队连接，本机访问已暂停。");
      }
    } finally {
      checking = false;
    }
  }

  async function runLocalAction(
    request: WorkerRequest,
    signal: AbortSignal,
    confirmSave?: (signal: AbortSignal) => Promise<boolean>,
  ) {
    signal.throwIfAborted();
    let pending: { requestId: string; controller: AbortController } | undefined;
    const worker = startWorker(request, (message) => {
      if (message.kind === "review.cancel" && pending?.requestId === message.requestId)
        pending.controller.abort();
      if (message.kind !== "browser.save") return;
      if (!confirmSave || pending) {
        worker.decide(message.requestId, false);
        return;
      }
      const controller = new AbortController();
      pending = { requestId: message.requestId, controller };
      const stop = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(180_000)]);
      void confirmSave(stop)
        .then(
          (accepted) => worker.decide(message.requestId, accepted && !stop.aborted),
          () => worker.decide(message.requestId, false),
        )
        .finally(() => {
          if (pending?.controller === controller) pending = undefined;
        });
    });
    localWorkers.add(worker);
    const stop = () => void worker.stop();
    signal.addEventListener("abort", stop, { once: true });
    try {
      return await worker.done;
    } finally {
      pending?.controller.abort();
      signal.removeEventListener("abort", stop);
      localWorkers.delete(worker);
    }
  }

  const timer = setInterval(() => void pulse(), 12_000);

  async function withAction(
    run: (context: { win: BrowserWindow; signal: AbortSignal }) => Promise<string>,
  ) {
    if (
      action ||
      closed ||
      locked ||
      sleeping ||
      pausing ||
      detaching ||
      !window ||
      window.isDestroyed()
    )
      return "请解锁本机后重试，或等待上一步完成。";
    const win = window;
    const controller = new AbortController();
    action = controller;
    try {
      return await run({ win, signal: controller.signal });
    } catch {
      if (controller.signal.aborted) return "操作已取消。";
      // 系统网络和文件错误可能含实际路径或请求细节。
      return "操作失败，请检查团队连接、目录和组件后重试。";
    } finally {
      action = undefined;
      void pulse();
    }
  }

  async function pair(raw: unknown, win: BrowserWindow, signal: AbortSignal) {
    const form = devicePairFormSchema.safeParse(raw);
    const root = staleRoot;
    if (!profile || !partition || record() || !root || !form.success)
      return "请选择专用目录，并完整填写本机访问范围。";
    const { shared, ...settings } = form.data;
    const team = partition;
    const origin = profile.origin;
    const member = await currentAccount(team, origin, signal);
    if (!member) return "请先在团队窗口登录。";
    const code = await requestPair(team, origin, signal);
    signal.throwIfAborted();
    let device: DeviceRecord = {
      settings,
      root,
      profileId: profile.id,
      slotId: randomUUID(),
      deviceId: randomUUID(),
      origin,
      ownerId: member.id,
      ownerName: member.name,
      status: "pending",
    };
    await save(device, signal);
    signal.throwIfAborted();
    const approval = new AbortController();
    let committed = false;
    let reached!: (online: boolean) => void;
    const online = new Promise<boolean>((resolve) => {
      reached = resolve;
    });
    const worker = startWorker({ kind: "connect", device, pairCode: code }, (message) => {
      if (message.kind === "ready") {
        reached(true);
        return;
      }
      if (message.kind === "review") {
        handleReview(worker, device, message);
        return;
      }
      if (message.kind === "review.cancel") cancelReview(worker, message.requestId);
      if (message.kind !== "confirm") return;
      void (async () => {
        if (message.ownerId !== member.id || message.ownerName !== member.name) return false;
        const stop = AbortSignal.any([signal, approval.signal, AbortSignal.timeout(110_000)]);
        const answer = await dialog.showMessageBox(win, {
          type: "warning",
          message: "允许这个团队使用本机设备？",
          detail: [
            origin,
            `团队成员：${member.name}（${member.email}）`,
            scopeText(device),
            shared ? "允许团队成员发起请求。浏览器和电脑操作仍仅限本人。" : "仅自己可以发起请求。",
          ].join("\n"),
          buttons: ["取消", "允许配对"],
          defaultId: 0,
          cancelId: 0,
          signal: stop,
        });
        if (answer.response !== 1 || stop.aborted) return false;
        const fresh = await currentAccount(team, origin, stop);
        stop.throwIfAborted();
        if (fresh?.id !== member.id || fresh.name !== member.name) return false;
        device = { ...device, policyVersion: message.policyVersion };
        await save(device, stop);
        return !stop.aborted;
      })().then(
        (allowed) => worker.confirm(allowed),
        () => worker.confirm(false),
      );
    });
    connection = worker;
    void worker.done.then(() => {
      cancelReview(worker);
      reached(false);
      approval.abort();
      if (connection === worker) connection = undefined;
    });
    const cancel = () => void worker.stop();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const connected = await online;
      signal.throwIfAborted();
      if (!connected) {
        const reply = await worker.done;
        if (!device.policyVersion) await erase(device);
        return reply.message ?? resultText[reply.result];
      }
      await save({ ...device, status: "enabled" }, signal);
      signal.throwIfAborted();
      const sharedOk =
        shared &&
        connection === worker &&
        (await shareDevice(team, origin, device.deviceId, settings.capabilities, signal).catch(
          () => false,
        ));
      signal.throwIfAborted();
      const sharing = !shared
        ? ""
        : sharedOk
          ? "已允许团队成员发起请求。"
          : "未能确认共享状态，请在团队窗口的「设备」页核对。";
      if (connection !== worker) return "设备配对已保存，正在重新连接。" + sharing;
      committed = true;
      update("设备在线");
      void worker.done
        .then(async (reply) => {
          if (record()?.slotId !== device.slotId || record()?.status !== "enabled" || action)
            return;
          if (reply.result === "revoked") await erase(device);
          else if (reply.result !== "offline" && reply.result !== "stopped")
            await save({ ...device, status: reply.result === "cleanup" ? "revoking" : "paused" });
          update(reply.message ?? resultText[reply.result]);
        })
        .catch(() => update("无法保存本机设备状态。"));
      return "已配对，设备在线。" + sharing;
    } finally {
      signal.removeEventListener("abort", cancel);
      if (!committed) await worker.stop();
    }
  }

  async function pause() {
    if (pausing) {
      await writes;
      return resultText.stopped;
    }
    const current = record();
    if (!current || current.status === "revoking") return resultText.stopped;
    pausing = true;
    blockedSlot = current.slotId;
    const stopping = rotate();
    try {
      await writes;
      const latest = record();
      if (
        latest?.slotId === current.slotId &&
        latest.status !== "revoking" &&
        (latest.status === "enabled" || latest.policyVersion)
      )
        await save({ ...latest, status: "paused" });
      update(resultText.stopped);
      return status;
    } finally {
      await stopping;
      pausing = false;
    }
  }

  return {
    attach(site: Profile) {
      if (profile?.id === site.id) return;
      void rotate();
      unwatch?.();
      profile = site;
      partition = teamSession(site);
      unwatch = watchDeviceAccount(partition, () => {
        if (record()?.status === "enabled" || action) {
          void rotate();
          update("正在复核团队账号…");
          setTimeout(() => void pulse(), 500);
        }
      });
      const current = record();
      const labels = {
        enabled: "正在核对本机设备…",
        paused: resultText.stopped,
        pending: resultText.unpaired,
        revoking: "已停用，待服务器确认解除。",
      };
      update(current ? labels[current.status] : "本机访问未启用。");
      void pulse();
    },
    async detach(site: Profile) {
      detaching = true;
      const stopping = rotate();
      if (window && !window.isDestroyed()) window.destroy();
      try {
        await writes;
        const current = record(site);
        if (current) {
          const pending = { ...current, status: "revoking" as const };
          await save(pending);
          await stopping;
          await revoke(pending, AbortSignal.timeout(7000)).catch(() => false);
        } else await stopping;
        unwatch?.();
        partition = undefined;
        profile = undefined;
        update("本机访问未启用。");
      } finally {
        detaching = false;
      }
    },
    suspend(reason: "screen" | "power") {
      if (reason === "screen") locked = true;
      else sleeping = true;
      void rotate();
      if (record()?.status === "enabled") update("Mac 已锁定或休眠，本机访问暂停。");
    },
    wake(reason: "screen" | "power") {
      if (reason === "screen") locked = false;
      else sleeping = false;
      void pulse();
    },
    async stop() {
      closed = true;
      clearInterval(timer);
      unwatch?.();
      await Promise.all([
        rotate(),
        writes,
        ...Array.from(revocations.values(), (worker) => worker.stop()),
      ]);
    },
    async pause() {
      await pause();
    },
    status: () => status,
    active: () => Boolean(record() && (record()?.status === "enabled" || connection || action)),
    paired: () => Boolean(record()),
    canOpen: () => Boolean(profile),
    open() {
      if (window && !window.isDestroyed()) {
        window.focus();
        return;
      }
      if (!profile || closed) return;
      staleRoot = "";
      const win = createWindow({
        view: async () => {
          const current = record();
          return {
            status,
            revocations: devices.filter((device) => device.status === "revoking").length,
            origin: profile?.origin ?? "",
            root: current?.root ?? staleRoot,
            paired: Boolean(current),
            enabled: current?.status === "enabled",
            revoking: current?.status === "revoking",
            confirmed: Boolean(current?.policyVersion),
            disabledComponents: current?.disabledComponents ?? [],
            ...(current && { settings: current.settings, ownerName: current.ownerName }),
          };
        },
        chooseRoot: (create) =>
          withAction(async ({ win: parent, signal }) => {
            if (record()) return "已配对的目录请解除配对后重新选择。";
            const answer = await dialog.showOpenDialog(parent, {
              title: create ? "选择专用目录的上级目录" : "选择专用操作目录",
              properties: ["openDirectory", "createDirectory"],
            });
            signal.throwIfAborted();
            if (answer.canceled || !answer.filePaths[0]) return "";
            const parentDirectory = await realpath(answer.filePaths[0]);
            const root = create
              ? join(parentDirectory, "minibot-device-" + randomUUID().slice(0, 8))
              : parentDirectory;
            if (create) await mkdir(root, { mode: 0o700 });
            const info = await stat(root);
            if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
              return "请选择仅当前 Mac 用户可访问的目录，或使用「新建专用目录」。";
            signal.throwIfAborted();
            staleRoot = root;
            return "";
          }),
        pair: (input) => withAction(({ win: parent, signal }) => pair(input, parent, signal)),
        manage: (operation) =>
          withAction(async ({ win: parent, signal }) => {
            const current = record();
            if (!current) return "本机还未配对。";
            if (operation === "pause") return pause();
            if (operation === "resume") {
              if (!profile || !partition || !current.policyVersion || current.status === "revoking")
                return "请解除未完成的配对后重试。";
              const owner = await currentAccount(partition, profile.origin, signal);
              signal.throwIfAborted();
              if (owner?.id !== current.ownerId) return "请使用原账号登录团队。";
              update("正在连接本机设备…");
              await save({ ...current, status: "enabled" }, signal);
              signal.throwIfAborted();
              blockedSlot = undefined;
              return status;
            }
            const answer = await dialog.showMessageBox(parent, {
              type: "warning",
              message: "解除本机设备配对？",
              detail: "本机访问立即停止。团队离线时，应用会保存待撤销记录并重试。",
              buttons: ["取消", "解除配对"],
              defaultId: 0,
              cancelId: 0,
              signal,
            });
            if (answer.response !== 1 || signal.aborted) return "";
            await stopConnection();
            const pending = { ...current, status: "revoking" as const };
            await save(pending);
            update("已停用，待服务器确认解除。");
            if (await revoke(pending, signal)) update(resultText.revoked);
            return status;
          }),
        component: (name, operation) =>
          withAction(async ({ win: parent, signal }) => {
            if (operation === "install") {
              const answer = await dialog.showMessageBox(parent, {
                type: "question",
                message: "安装本机组件？",
                detail:
                  name === "computer"
                    ? "使用配套的本地归档或从正式发布页下载，核验后安装。之后可在此申请 macOS 权限。"
                    : "通过本机 Python 安装固定版本的依赖。浏览器还需要 Google Chrome 或 Chromium。",
                buttons: ["取消", "安装"],
                defaultId: 0,
                cancelId: 0,
                signal,
              });
              if (answer.response !== 1 || signal.aborted) return "";
            }
            const current = record();
            const selected = current?.settings.capabilities.includes(name);
            if (selected && current && operation === "disable") {
              if (connection) update("正在调整本机组件，设备会重新连接。");
              await stopConnection();
              await save(
                {
                  ...current,
                  disabledComponents: [...new Set([...(current.disabledComponents ?? []), name])],
                },
                signal,
              );
            }
            const reply = await runLocalAction(
              { kind: "component", name, action: operation },
              signal,
            );
            if (
              reply.result === "ok" &&
              selected &&
              current &&
              (operation === "enable" || operation === "install") &&
              current.disabledComponents?.includes(name)
            ) {
              if (connection) update("正在调整本机组件，设备会重新连接。");
              await stopConnection();
              const latest = record();
              if (latest?.slotId === current.slotId)
                await save(
                  {
                    ...latest,
                    disabledComponents: latest.disabledComponents?.filter((item) => item !== name),
                  },
                  signal,
                );
              return (
                (reply.message ?? resultText.ok) + "\n重新启用组件后，还需在设备页勾选对应操作。"
              );
            }
            return reply.message ?? resultText[reply.result];
          }),
        browser: (operation, site) =>
          withAction(async ({ win: parent, signal }) => {
            const current = record();
            if (
              !current?.policyVersion ||
              current.status === "revoking" ||
              !current.settings.browserSites?.includes(site) ||
              !partition
            )
              return "请先完成设备配对并选择已授权的网站。";
            const clearing = operation === "clear";
            const answer = await dialog.showMessageBox(parent, {
              type: "warning",
              message: clearing ? "清除网站登录？" : "打开专用浏览器登录？",
              detail: site + "\n登录或清除后，设备重新连接时原有授权将失效。",
              buttons: ["取消", clearing ? "清除登录" : "打开浏览器"],
              defaultId: 0,
              cancelId: 0,
              signal,
            });
            if (answer.response !== 1 || signal.aborted) return "";
            const owner = await currentAccount(partition, current.origin, signal);
            signal.throwIfAborted();
            if (owner?.id !== current.ownerId) return "请使用原账号登录团队。";
            await stopConnection();
            update("正在本机管理网站登录，设备暂时离线。");
            const reply = await runLocalAction(
              { kind: "browser", action: operation, device: current, site },
              signal,
              clearing
                ? undefined
                : async (stop) => {
                    const confirmation = await dialog.showMessageBox(parent, {
                      type: "question",
                      message: "保存这次网站登录？",
                      detail: site + "\n取消会保留原有登录；保存后设备重新连接时原有授权将失效。",
                      buttons: ["取消", "保存登录"],
                      defaultId: 0,
                      cancelId: 0,
                      signal: stop,
                    });
                    if (confirmation.response !== 1 || stop.aborted || !partition) return false;
                    const member = await currentAccount(partition, current.origin, stop);
                    return (
                      !stop.aborted &&
                      record()?.slotId === current.slotId &&
                      member?.id === current.ownerId
                    );
                  },
            );
            return reply.message ?? resultText[reply.result];
          }),
      });
      window = win;
      win.on("closed", () => {
        if (window === win) window = undefined;
        action?.abort();
      });
    },
  };
}

const capabilityLabels = {
  browser: "Browser Use",
  command: "受限命令",
  computer: "Computer Use",
  create: "新建文件",
  delete: "删除文件",
  disk: "磁盘容量",
  git: "Git",
  office: "Office",
  read: "读取文件",
  update: "修改文件",
};

function scopeText(device: DeviceRecord) {
  const { name, capabilities, computerApps, browserSites } = device.settings;
  return [
    `设备名：${name}`,
    `操作目录：${device.root}`,
    `能力：${capabilities.map((capability) => capabilityLabels[capability]).join("、")}`,
    ...(computerApps ? [`允许在本机逐步确认的应用：${computerApps.join("、")}`] : []),
    ...(browserSites ? [`允许的只读网站：${browserSites.join("、")}`] : []),
  ].join("\n");
}
