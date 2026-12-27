/** 设备 CLI 使用独立身份连接专用 WebSocket。配对码只在本地交互中输入，普通工作环境的模块不参与启动。 */
import { randomUUID } from "node:crypto";
import { watch } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  computerAppsSchema,
  deviceCapabilitySchema,
  deviceClientSchema,
  deviceServerSchema,
  PROTOCOL_VERSION,
  type DeviceClientMessage,
  type DeviceServerMessage,
} from "@minibot/protocol";
import {
  computerTerminalAvailable,
  createComputerDriver,
  type ComputerDriver,
} from "#capabilities/computer/index.ts";
import { enabledComputer } from "#cli/computer-component.ts";
import { dataDir } from "#machine/home.ts";
import { deviceComputer } from "./computer.ts";
import { deviceOperations } from "./operations.ts";
import {
  checkDeviceStatePath,
  createDevicePolicy,
  devicePaths,
  DeviceSetupError,
  type LocalPolicy,
} from "./policy.ts";
import {
  deviceState,
  makeDeviceStateDirectory,
  validDeviceSecret,
  type DeviceIdentity,
} from "./state.ts";

const usage = `用法：
  minibot runner device --server URL --root /专用绝对目录 [--allow read,disk] [--computer-app com.apple.TextEdit] [--name 名称] [--revoke]
  minibot runner device --help
能力：read、create、update、delete、disk、command、computer。默认不开启能力。
启用 computer 需要先安装并启用 computer 组件，在 Apple 芯片的 Mac 本机交互终端运行，并用 --computer-app 指定 1 至 5 个不同的应用 Bundle ID。macOS 14.0 和 14.1 仅支持核对窗口，完整功能需要 macOS 14.2 或更新版本。
设备身份默认保存在 ~/.minibot-device，可用 MINIBOT_DEVICE_HOME 指定。
停止进程会暂停本机设备。`;

type Owner = Pick<DeviceIdentity, "ownerName" | "ownerId">;
type SessionResult =
  | "offline"
  | "stopped"
  | "revoked"
  | "auth"
  | "upgrade"
  | "invalid"
  | "declined";
type Pair = { code: string; confirm: (owner: Owner) => Promise<boolean> };

function serverOrigin(input: string): string {
  const url = new URL(input);
  if (
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    input.trim() !== input ||
    /[\\\p{Cc}\p{Cf}]/u.test(input)
  ) {
    throw new DeviceSetupError("请指定 Server 站点 URL，不含账号、路径、查询或片段。");
  }
  if (url.protocol === "https:" || url.protocol === "wss:") {
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      throw new DeviceSetupError("设备连接必须验证 Server 的 TLS 证书。");
    url.protocol = "https:";
  } else if (!/^(?:http|ws):\/\/(?:127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/.test(input)) {
    throw new DeviceSetupError("远端设备连接需要 HTTPS。本机测试可使用数字回环地址。");
  } else {
    const useProxy =
      process.env.NODE_USE_ENV_PROXY === "1" ||
      process.execArgv.includes("--use-env-proxy") ||
      (process.env.NODE_OPTIONS ?? "").includes("--use-env-proxy");
    if (useProxy) throw new DeviceSetupError("本机设备测试需要直连回环地址。");
    url.protocol = "http:";
  }
  return url.origin;
}

function pairInput(signal: AbortSignal) {
  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  signal.addEventListener("abort", () => input.close(), { once: true });
  const lines = input[Symbol.asyncIterator]();
  const onData = (chunk: Buffer) => {
    if (chunk.includes(3)) input.close();
  };

  return {
    async code(): Promise<string> {
      const tty = process.stdin.isTTY;
      if (tty) {
        process.stdin.setRawMode(true);
        process.stdin.on("data", onData);
      }
      try {
        // 提示出现后就可能收到粘贴的配对码，必须先关闭终端回显。
        process.stdout.write("一次性配对码（输入不会显示）：");
        const line = await lines.next();
        if (!validDeviceSecret(line.value)) throw new DeviceSetupError("一次性配对码不可用。");
        return line.value;
      } finally {
        if (tty) {
          process.stdin.off("data", onData);
          process.stdin.setRawMode(false);
        }
        process.stdout.write("\n");
      }
    },
    async confirm(summary: string): Promise<boolean> {
      process.stdout.write(summary);
      const line = await lines.next();
      return !line.done && line.value === "yes";
    },
    close(): void {
      input.close();
      process.stdin.pause();
    },
  };
}

function session(input: {
  origin: string;
  home: string;
  name: string;
  deviceId: string;
  local: LocalPolicy;
  state: ReturnType<typeof deviceState>;
  identity: DeviceIdentity | undefined;
  pair: Pair | undefined;
  signal: AbortSignal;
  revoke: boolean;
  computerDriver: ComputerDriver | undefined;
}): Promise<SessionResult> {
  const { origin, name, deviceId, local, state, identity, pair, signal } = input;
  const url = new URL("/ws/device", origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);
  let phase: "opening" | "owner" | "confirming" | "welcome" | "ready" | "revoking" | "done" =
    "opening";
  let confirmed: Owner | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watcher: ReturnType<typeof watch> | undefined;
  let revocationCheck: ReturnType<typeof setInterval> | undefined;

  function send(message: DeviceClientMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    const checked = deviceClientSchema.safeParse(message);
    if (!checked.success) throw new Error("设备消息无法发送。");
    socket.send(JSON.stringify(checked.data));
  }

  const computer =
    local.policy.computerApps &&
    input.computerDriver &&
    deviceComputer(
      local.policy.computerApps,
      () => (identity ?? confirmed)?.ownerId,
      input.computerDriver,
    );
  const operations = deviceOperations(origin, deviceId, local, state, send, computer);
  const hello = {
    type: "device.hello" as const,
    protocol: PROTOCOL_VERSION,
    deviceId,
    name,
    os: platform(),
    policy: local.policy,
  };

  return new Promise((resolve) => {
    function stop(reason: SessionResult): void {
      if (phase === "done") return;
      phase = "done";
      operations.stop();
      clearTimeout(timer);
      clearInterval(revocationCheck);
      watcher?.close();
      signal.removeEventListener("abort", cancel);
      socket.close();
      resolve(reason);
    }

    function cancel(): void {
      stop("stopped");
    }

    function revokeIfMarked(): void {
      try {
        if (phase !== "ready" || (!input.revoke && !state.isRevoked(deviceId))) return;
        operations.stop();
        phase = "revoking";
        send({ type: "device.revoke" });
        timer = setTimeout(() => stop("offline"), 5000);
      } catch {
        stop("offline");
      }
    }

    async function receive(message: DeviceServerMessage): Promise<void> {
      if (phase === "done") return;
      if (message.type === "device.reject") {
        const { reason } = message;
        if (reason === "revoked" && (identity || confirmed)) {
          operations.stop();
          state.markRevoked(deviceId);
          state.forget(deviceId);
          stop("revoked");
          return;
        }
        stop(reason === "busy" ? "offline" : reason);
        return;
      }
      if (phase === "owner" && pair && message.type === "device.owner") {
        phase = "confirming";
        confirmed = { ownerId: message.ownerId, ownerName: message.ownerName };
        if (!(await pair.confirm(confirmed))) {
          stop("declined");
          return;
        }
        if (signal.aborted || socket.readyState !== WebSocket.OPEN) return;
        phase = "welcome";
        send({ ...hello, code: pair.code });
        return;
      }
      if (phase === "welcome" && message.type === "device.welcome") {
        const owner = identity ?? confirmed;
        if (
          message.deviceId !== deviceId ||
          message.ownerId !== owner?.ownerId ||
          (pair && message.ownerName !== owner.ownerName)
        ) {
          stop("invalid");
          return;
        }
        if (pair) {
          if (!validDeviceSecret(message.credential)) {
            stop("invalid");
            return;
          }
          state.save({
            deviceId,
            origin,
            ownerId: message.ownerId,
            ownerName: message.ownerName,
            credential: message.credential,
          });
        } else if (
          message.credential !== undefined &&
          message.credential !== identity?.credential
        ) {
          stop("invalid");
          return;
        }
        clearTimeout(timer);
        phase = "ready";
        if (input.revoke || state.isRevoked(deviceId)) {
          revokeIfMarked();
          return;
        }
        watcher = watch(input.home, revokeIfMarked);
        watcher.on("error", () => stop("offline"));
        revocationCheck = setInterval(revokeIfMarked, 100);
        process.stdout.write("设备已连接。\n");
        return;
      }
      if (
        phase === "ready" &&
        (message.type === "device.prepare" ||
          message.type === "device.execute" ||
          message.type === "device.query" ||
          message.type === "device.cancel" ||
          message.type === "device.computer.close")
      ) {
        await operations.receive(message);
        return;
      }
      if (phase !== "revoking") stop("invalid");
    }

    socket.addEventListener(
      "open",
      () => {
        try {
          if (pair) {
            phase = "owner";
            send({ type: "device.pair", protocol: PROTOCOL_VERSION, code: pair.code });
          } else if (identity) {
            phase = "welcome";
            send({ ...hello, credential: identity.credential });
          } else {
            stop("auth");
          }
        } catch {
          stop("invalid");
        }
      },
      { once: true },
    );
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string" || Buffer.byteLength(event.data) > 512 * 1024) {
        stop("invalid");
        return;
      }
      try {
        const parsed = deviceServerSchema.safeParse(JSON.parse(event.data) as unknown);
        if (!parsed.success) stop("invalid");
        else void receive(parsed.data).catch(() => stop("invalid"));
      } catch {
        stop("invalid");
      }
    });
    socket.addEventListener("error", () => stop("offline"), { once: true });
    socket.addEventListener("close", () => stop("offline"), { once: true });
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    else timer = setTimeout(() => stop("offline"), pair ? 120_000 : 10_000);
  });
}

function describe(result: SessionResult): string {
  switch (result) {
    case "stopped":
      return "设备已在本机暂停。";
    case "revoked":
      return "设备配对已解除。";
    case "declined":
      return "设备配对已取消。";
    case "auth":
      return "设备身份或配对码无效，请在 Server 检查配对状态。";
    case "upgrade":
      return "设备与 Server 的协议版本不同，请升级后重试。";
    case "invalid":
      return "设备连接收到无效协议消息。";
    case "offline":
      return "设备无法连接 Server。";
  }
}

/** 运行设备模式直至用户停止或配对失效。启动错误只输出分类，防止系统错误泄露参数。 */
export async function runDevice(args: string[]): Promise<void> {
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  let input: ReturnType<typeof pairInput> | undefined;
  try {
    const { values } = parseArgs({
      args,
      options: {
        server: { type: "string" },
        root: { type: "string" },
        allow: { type: "string" },
        "computer-app": { type: "string", multiple: true },
        name: { type: "string" },
        revoke: { type: "boolean" },
        help: { type: "boolean" },
      },
    });
    if (values.help) {
      process.stdout.write(usage + "\n");
      return;
    }
    if (!values.server || !values.root) throw new DeviceSetupError("需要指定 --server 和 --root。");
    const origin = serverOrigin(values.server);
    const paths = devicePaths(
      values.root,
      process.env.MINIBOT_DEVICE_HOME ?? join(homedir(), ".minibot-device"),
      values.revoke,
    );
    makeDeviceStateDirectory(paths.home);
    await checkDeviceStatePath(paths.home);
    const state = deviceState(paths.home);
    let identity = state.load();
    if (identity && identity.origin !== origin)
      throw new DeviceSetupError("设备身份已绑定另一 Server。");
    if (values.revoke && !identity) {
      process.stdout.write("本机没有已配对的设备。\n");
      return;
    }
    const deviceId = identity?.deviceId ?? randomUUID();
    const revoke = Boolean(values.revoke) || state.isRevoked(deviceId);
    if (revoke) state.markRevoked(deviceId);
    const capabilities =
      values.allow === undefined
        ? []
        : [
            ...new Set(values.allow.split(",").map((value) => deviceCapabilitySchema.parse(value))),
          ].toSorted();
    const name = values.name ?? "个人设备";
    if (!/^[^\p{Cc}\p{Cf}]{1,96}$/u.test(name)) throw new DeviceSetupError("设备名称不可用。");
    const computerApps = values["computer-app"]?.toSorted();
    let computerDriver: ComputerDriver | undefined;
    if (!revoke && (capabilities.includes("computer") || computerApps !== undefined)) {
      if (!capabilities.includes("computer") || !computerAppsSchema.safeParse(computerApps).success)
        throw new DeviceSetupError(
          "请用 --allow computer 和 --computer-app 指定 1 至 5 个不同的应用 Bundle ID。",
        );
      if (!(await computerTerminalAvailable(controller.signal)))
        throw new DeviceSetupError(
          "电脑操作需要非 root 用户在 Apple silicon 的 macOS 14 或更新版本本机图形会话的交互终端运行。",
        );
      const executable = await enabledComputer(dataDir, controller.signal);
      if (!executable)
        throw new DeviceSetupError("请先安装并启用 computer 组件，并检查本机安装完整性。");
      computerDriver = await createComputerDriver(executable, {
        enabled: (signal) => enabledComputer(dataDir, signal),
      });
    }
    const local = await createDevicePolicy(
      paths.root,
      revoke ? [] : capabilities,
      deviceId,
      revoke ? undefined : computerApps,
    );
    let pair: Pair | undefined;
    if (!identity) {
      input = pairInput(controller.signal);
      const interactive = input;
      const code = await interactive.code();
      pair = {
        code,
        confirm: async (owner) => {
          try {
            return await interactive.confirm(
              "Server：" +
                origin +
                "\n所有者：" +
                owner.ownerName +
                " (" +
                owner.ownerId +
                ")\n本机根目录：" +
                local.policy.root +
                "\n允许能力：" +
                (local.policy.capabilities.join(", ") || "无") +
                (local.policy.computerApps
                  ? "\n允许应用：" +
                    local.policy.computerApps.join(", ") +
                    "\n电脑操作需要本机已安装并启用 computer 组件。每步都须在本机弹窗确认。"
                  : "") +
                "\n核对后请输入 yes 确认配对：",
            );
          } finally {
            interactive.close();
          }
        },
      };
    }
    let retry = 500;
    while (!controller.signal.aborted) {
      const result = await session({
        origin,
        home: paths.home,
        name,
        deviceId,
        local,
        state,
        identity,
        pair,
        signal: controller.signal,
        revoke,
        computerDriver,
      });
      if (result !== "offline") {
        process.stdout.write(describe(result) + "\n");
        if (result === "auth" || result === "upgrade" || result === "invalid") process.exitCode = 1;
        return;
      }
      identity = state.load();
      if (pair && identity) pair = undefined;
      if (!identity || revoke || state.isRevoked(deviceId)) {
        process.stderr.write(
          (revoke || state.isRevoked(deviceId)
            ? "本机已暂停设备，Server 尚未确认解除配对。"
            : describe(result)) + "\n",
        );
        process.exitCode = 1;
        return;
      }
      await delay(retry, undefined, { signal: controller.signal });
      retry = Math.min(retry * 2, 10_000);
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      const message =
        error instanceof DeviceSetupError
          ? error.message
          : "设备启动失败。请检查站点 URL、设备目录、授权参数和配对码。";
      process.stderr.write(message + "\n");
      process.exitCode = 1;
    }
  } finally {
    input?.close();
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
