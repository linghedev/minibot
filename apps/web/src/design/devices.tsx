/** 设备设计稿的内存模拟。批准、拒绝、策略变化和解绑同时改变两个审批入口与公开操作状态。 */
import type {
  Api,
  Device,
  DeviceGrant,
  DeviceGrantBody,
  DeviceRecord,
  DeviceRequest,
  DeviceStatus,
  Message,
  Routine,
} from "@minibot/protocol/api";
import { type ReactNode, useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import type { DeviceDecision } from "#components/devices/request-card.tsx";
import { DeviceApprovalsProvider } from "#components/devices/requests.tsx";
import { Button } from "#components/ui/button.tsx";
import { deviceChoices } from "#lib/devices/targets.ts";
import { DeviceGrantDialog } from "#views/devices/grant-form.tsx";
import { DevicesView } from "#views/devices/index.tsx";
import { DeviceManagement, type OwnedDevice } from "#views/devices/manage.tsx";
import { useDesign } from "./store.ts";

const loadedAt = Date.now();
const hour = 60 * 60 * 1000;
const laptop: OwnedDevice = {
  id: "demo-mac",
  name: "我的 Mac",
  os: "macOS",
  online: true,
  shared: false,
  paused: false,
  owner: {
    root: "/Users/demo/minibot-device",
    version: 1,
    capabilities: ["read", "create", "update", "delete", "disk", "computer", "browser", "office"],
    enabled: ["read", "create", "update", "delete", "disk", "computer", "browser", "office"],
    computerApps: ["com.apple.TextEdit"],
    browserSites: ["https://sales.example.org", "https://docs.example.org"],
  },
};
const buildServer: OwnedDevice = {
  id: "demo-build",
  name: "构建服务器",
  os: "macOS",
  online: true,
  shared: true,
  paused: false,
  owner: {
    root: "/Users/build/minibot/jobs",
    version: 1,
    capabilities: ["read", "disk", "command", "git"],
    enabled: ["read", "disk", "command", "git"],
  },
};
const teamDisk: Device = {
  id: "demo-team-disk",
  name: "团队备份服务器",
  os: "macOS",
  online: false,
  paused: false,
  shared: true,
  available: ["disk"],
};
const weeklyDirectory =
  "inventory/archive/production-server-disk-inventory-and-capacity-review/weekly/本周各项目构建产物与归档备份占用情况";
const readRequest: DeviceRequest = {
  id: "demo-read",
  version: "a".repeat(64),
  deviceId: laptop.id,
  deviceName: laptop.name,
  botId: "bot-host-35",
  botName: "团队助手",
  machineId: "host",
  machineName: "主机",
  chatId: "c-bot-host-35",
  chatName: "团队助手的对话",
  memberId: "wang",
  memberName: "Linghe",
  memberEmail: "linghe@example.com",
  model: "openai-codex/gpt-5.5",
  target: `${laptop.owner.root}/reports/销售数据.xlsx`,
  operation: { action: "read", path: "reports/销售数据.xlsx" },
  expiresAt: loadedAt + 5 * 60 * 1000,
};
const requests: DeviceRequest[] = [
  {
    id: "demo-computer",
    version: "d".repeat(64),
    deviceId: laptop.id,
    deviceName: laptop.name,
    botId: "bot-host-35",
    botName: "团队助手",
    machineId: "host",
    machineName: "主机",
    chatId: "c-bot-host-35",
    chatName: "团队助手的对话",
    memberId: "wang",
    memberName: "Linghe",
    memberEmail: "linghe@example.com",
    model: "openai-codex/gpt-5.5",
    target: "会议大纲.txt",
    operation: {
      action: "computer",
      appId: "com.apple.TextEdit",
      window: "会议大纲.txt",
      step: {
        kind: "screenshot",
        windowId: "6b93bbfb-fa76-4aa9-a53c-1e005072fa8a",
        destination: "model",
      },
    },
    expiresAt: loadedAt + 60_000,
  },
  readRequest,
  {
    id: "demo-command",
    version: "b".repeat(64),
    deviceId: buildServer.id,
    deviceName: buildServer.name,
    botId: "bot-host-35",
    botName: "团队助手",
    machineId: "host",
    machineName: "主机",
    chatId: "g-patrol",
    chatName: "每日进度",
    memberId: "li",
    memberName: "小李",
    memberEmail: "li@example.com",
    model: "openai-codex/gpt-5.5",
    target: `${buildServer.owner.root}/${weeklyDirectory}`,
    operation: {
      action: "command",
      command: "df",
      cwd: weeklyDirectory,
      args: ["-h", "."],
    },
    expiresAt: loadedAt + 5 * 60 * 1000,
  },
  {
    id: "demo-update",
    version: "c".repeat(64),
    deviceId: laptop.id,
    deviceName: laptop.name,
    botId: "bot-host-35",
    botName: "团队助手",
    machineId: "host",
    machineName: "主机",
    chatId: "g-patrol",
    chatName: "每日进度",
    memberId: "wang",
    memberName: "Linghe",
    memberEmail: "linghe@example.com",
    model: "openai-codex/gpt-5.5",
    target: `${laptop.owner.root}/reports/weekly-summary.md`,
    operation: {
      action: "update",
      path: "reports/weekly-summary.md",
      text: "# 本周销售汇总\n\n- 华东：128 单\n- 西南：94 单\n\n下周核对已退款订单和待寄出的订单。\n",
    },
    expiresAt: loadedAt + 5 * 60 * 1000,
  },
  {
    ...readRequest,
    id: "demo-browser",
    version: "e".repeat(64),
    target: "https://sales.example.org/orders/weekly",
    operation: { action: "browser", url: "https://sales.example.org/orders/weekly" },
  },
  {
    ...readRequest,
    id: "demo-office",
    version: "f".repeat(64),
    operation: { action: "office", path: "reports/销售数据.xlsx" },
  },
  {
    ...readRequest,
    id: "demo-git",
    version: "1".repeat(64),
    deviceId: buildServer.id,
    deviceName: buildServer.name,
    target: `${buildServer.owner.root}/minibot`,
    operation: { action: "git", op: "status", cwd: "minibot" },
  },
];

let demo = {
  devices: [laptop, buildServer, teamDisk] as Device[],
  grants: [] as DeviceGrant[],
  status: new Map<string, DeviceStatus>(requests.map(({ id }) => [id, "waiting"])),
  records: [
    {
      id: "demo-record",
      deviceId: laptop.id,
      botId: "bot-host-35",
      memberId: "wang",
      action: "read",
      basis: "once",
      decidedBy: "wang",
      status: "succeeded",
      createdAt: loadedAt - hour,
      endedAt: loadedAt - hour + 3200,
    },
  ] as DeviceRecord[],
};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const useDevices = () => useSyncExternalStore(subscribe, () => demo);
function setDevices(update: Partial<typeof demo>) {
  demo = { ...demo, ...update };
  for (const listener of listeners) listener();
}

/** URL 可切换旁观者或首次接入的设计场景。 */
export function useDesignDeviceVariant() {
  const [search] = useSearchParams();
  return search.has("viewer") ? "viewer" : search.has("empty") ? "empty" : "owner";
}

function useVisibleDevices() {
  const { devices } = useDevices();
  const variant = useDesignDeviceVariant();
  return useMemo(
    () =>
      devices.flatMap((item) => {
        const device = item.owner ? { ...item, available: item.owner.enabled } : item;
        if (device.id.startsWith(`paired-${variant}-`)) return [device];
        if (variant === "empty" || device.id.startsWith("paired-")) return [];
        if (variant === "viewer") {
          const { owner: _owner, ...publicDevice } = device;
          return device.shared
            ? [
                {
                  ...publicDevice,
                  available: (device.available ?? []).filter(
                    (action) => action !== "browser" && action !== "computer",
                  ),
                },
              ]
            : [];
        }
        return [device];
      }),
    [devices, variant],
  );
}

/** 设备管理和输入框共享同一份模拟列表。更改权限或解绑后要同步更新可选目标。 */
export function useDesignTaskDevices() {
  const devices = useVisibleDevices();
  return useMemo(() => ({ data: deviceChoices(devices) }), [devices]);
}

function changeStatus(id: string, status: DeviceStatus) {
  const request = requests.find((item) => item.id === id);
  if (!request) return;
  const prior = demo.records.find((record) => record.id === id);
  const record: DeviceRecord = {
    id,
    deviceId: request.deviceId,
    botId: request.botId,
    memberId: request.memberId,
    action: request.operation.action,
    basis: status === "cancelled" ? "none" : "once",
    status,
    createdAt: prior?.createdAt ?? Date.now(),
    ...(status === "cancelled" ? {} : { decidedBy: "wang" }),
    ...(status === "executing" ? {} : { endedAt: Date.now() }),
  };
  setDevices({
    status: new Map(demo.status).set(id, status),
    records: [record, ...demo.records.filter((priorRecord) => priorRecord.id !== id)],
  });
}

function invalidateGrantsAndRequests(id: string) {
  setDevices({
    grants: demo.grants.map((grant) =>
      grant.deviceId === id ? { ...grant, active: false } : grant,
    ),
  });
  for (const request of requests)
    if (
      request.deviceId === id &&
      ["waiting", "executing"].includes(demo.status.get(request.id) ?? "")
    )
      changeStatus(request.id, "cancelled");
}

const decide: DeviceDecision = async ({ id, version }, decision) => {
  const request = requests.find((item) => item.id === id && item.version === version);
  if (!request || demo.status.get(id) !== "waiting" || Date.now() >= request.expiresAt)
    throw new Error("请求已经失效。");
  changeStatus(id, decision === "allow" ? "executing" : "denied");
  if (decision === "allow")
    setTimeout(() => {
      if (demo.status.get(id) === "executing") changeStatus(id, "succeeded");
    }, 1000);
};

/** 假数据中的所有者能处理请求。旁观者的列表为空，只能看到公开状态。 */
export function DesignDeviceApprovals({ children }: { children: ReactNode }) {
  const state = useDevices();
  const variant = useDesignDeviceVariant();
  return (
    <DeviceApprovalsProvider
      value={{
        requests:
          variant === "owner"
            ? requests.filter((request) => state.status.get(request.id) === "waiting")
            : [],
        onRetry: () => {},
        onDecide:
          variant === "owner"
            ? decide
            : async () => {
                throw new Error("只有设备所有者能处理请求。");
              },
      }}
    >
      {children}
    </DeviceApprovalsProvider>
  );
}

/** 与真实对话的共享段落一样，设计稿的消息只带操作 id 和状态。 */
export function useDesignDeviceMessages(chatId: string | undefined): Message[] {
  const { status } = useDevices();
  const variant = useDesignDeviceVariant();
  if (variant === "empty") return [];
  return requests.flatMap((request, index) => {
    if (request.chatId !== chatId) return [];
    const current = status.get(request.id) ?? "waiting";
    const createdAt = loadedAt - 100_000 + index * 1000;
    return [
      {
        id: `message-${request.id}`,
        chatId,
        author: { kind: "bot", id: request.botId },
        createdAt,
        parts: [
          {
            kind: "tool",
            id: `call-${request.id}`,
            tool: request.operation.action === "computer" ? "computer" : "device",
            target: "",
            state:
              current === "succeeded"
                ? "ok"
                : current === "waiting" || current === "executing"
                  ? "running"
                  : "error",
            device: { id: request.id, status: current },
          },
        ],
      },
    ];
  });
}

/** 根据当前设备、修订和授权提供例行任务的公开状态，授权内容留在设备模拟数据里。 */
export function useDesignDeviceRoutines(routines: readonly Routine[]): Routine[] {
  const state = useDevices();
  const variant = useDesignDeviceVariant();
  return routines.map((routine) => {
    const revision = routine.revision ?? 1;
    if (variant === "empty" || routine.id !== "r-patrol") return { ...routine, revision };
    const target = state.devices.find((device) => device.id === buildServer.id);
    const active = (via: "schedule" | "manual") =>
      Boolean(
        target &&
        !target.paused &&
        state.grants.some(
          (grant) =>
            grant.kind === "routine" &&
            grant.routineId === routine.id &&
            grant.revision === revision &&
            target.id === grant.deviceId &&
            grant.via === via &&
            grant.active &&
            grant.expiresAt > Date.now(),
        ),
      );
    return {
      ...routine,
      revision,
      devices: [
        {
          ...(target?.shared ? { name: target.name } : {}),
          via: "schedule",
          status: active("schedule") ? "authorized" : "missing",
        },
        {
          ...(target?.shared ? { name: target.name } : {}),
          via: "manual",
          status: active("manual") ? "authorized" : "missing",
        },
        { name: teamDisk.name, via: "schedule", status: "offline" },
      ],
    };
  });
}

function DesignManagement({ device, close }: { device: OwnedDevice; close: () => void }) {
  const s = useDesign();
  const state = useDevices();
  const routines = useDesignDeviceRoutines(s.routines);
  const [botId, setBotId] = useState("");
  const variant = useDesignDeviceVariant();
  const onUpdate = async ({
    version,
    shared,
    paused,
    enabled,
  }: Api["PATCH /api/devices/:id"]["body"]) => {
    if (version !== device.owner.version) throw new Error("设备策略已变化。");
    setDevices({
      devices: demo.devices.map((item) =>
        item.id === device.id
          ? { ...device, shared, paused, owner: { ...device.owner, version: version + 1, enabled } }
          : item,
      ),
    });
    invalidateGrantsAndRequests(device.id);
  };
  const onGrant = async (body: DeviceGrantBody) => {
    setDevices({
      grants: [
        ...demo.grants,
        { ...body, id: crypto.randomUUID(), deviceId: device.id, active: true },
      ],
    });
  };
  return (
    <DeviceManagement
      device={device}
      serverUrl={s.serverUrl}
      bots={s.bots}
      machines={s.machines}
      chats={s.chats}
      members={s.members}
      routineNames={new Map(routines.map((routine) => [routine.id, routine.name]))}
      grants={{
        data: state.grants.filter((grant) => grant.deviceId === device.id),
        onRetry: () => {},
      }}
      records={{
        data: state.records.filter((record) => record.deviceId === device.id),
        onRetry: () => {},
      }}
      addGrant={
        <DeviceGrantDialog
          device={device}
          choices={{
            data: {
              bots: s.bots,
              machines: s.machines,
              chats: s.chats,
              members: s.members,
              ownerId: variant === "viewer" ? "li" : s.meId,
              defaultModel: s.defaultModel,
              routines: {
                data: routines.filter((routine) => routine.botId === botId),
                onRetry: () => {},
              },
            },
            onRetry: () => {},
          }}
          onBot={setBotId}
          onGrant={onGrant}
        />
      }
      onUpdate={onUpdate}
      onRevoke={async (id) =>
        setDevices({
          grants: demo.grants.map((grant) =>
            grant.id === id ? { ...grant, active: false } : grant,
          ),
        })
      }
      onUnpair={async () => {
        close();
        setDevices({ devices: demo.devices.filter((item) => item.id !== device.id) });
        invalidateGrantsAndRequests(device.id);
      }}
    />
  );
}

/** 设备页设计稿可以生成配对码并模拟终端确认，无需真实设备。 */
export function DesignDevices() {
  const devices = useVisibleDevices();
  const variant = useDesignDeviceVariant();
  const s = useDesign();
  const [devError, setDevError] = useState(false);
  const [params] = useSearchParams();
  const showError = params.has("error") && !devError;
  const prefix = `paired-${variant}-`;
  return (
    <DevicesView
      key={variant}
      source={{
        data: devices,
        error: showError ? "连接断开，设备列表没有取到。" : undefined,
        onRetry: () => setDevError(true),
      }}
      onPair={async () => ({
        code: "demo-pair-4Twkf8PHk34vsJ3dgfKNs2tx",
        expiresAt: Date.now() + 5 * 60 * 1000,
        serverUrl: s.serverUrl,
      })}
      renderPairingExtra={(finish, policy) => (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => {
            setDevices({
              devices: [
                ...demo.devices,
                {
                  ...laptop,
                  id: prefix + crypto.randomUUID(),
                  name: "新接入的 Mac",
                  owner: {
                    root: laptop.owner.root,
                    version: 1,
                    ...policy,
                    enabled: policy.capabilities,
                  },
                },
              ],
            });
            finish();
          }}
        >
          模拟在终端确认
        </Button>
      )}
      renderManagement={(device, close) => <DesignManagement device={device} close={close} />}
    />
  );
}
