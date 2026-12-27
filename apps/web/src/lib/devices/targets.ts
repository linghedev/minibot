/** 对话选机只需要设备编号、公开名称、在线状态和可请求的操作。目录、应用标识和授权站点留在管理页。 */
import type { DeviceCapability } from "@minibot/protocol";
import { MAX_TASK_DEVICES, type Device, type TaskDeviceTarget } from "@minibot/protocol/api";

/** 只有当前账号可见的设备才会出现在本次选择中。 */
export type DeviceChoice = Pick<Device, "id" | "name" | "online" | "paused"> & {
  mine: boolean;
  available: DeviceCapability[];
};

/** 设备列表刷新失败或连接断开时不继续显示旧账号的选项。普通消息仍可发送。 */
export type DeviceChoices = {
  data: readonly DeviceChoice[] | undefined;
  error?: string | undefined;
  onRetry?: (() => void) | undefined;
};

/** 先去掉其他成员不能请求的能力，再将最小列表交给输入框。 */
export function deviceChoices(devices: readonly Device[]): DeviceChoice[] {
  return devices.flatMap(({ id, name, online, shared, paused, owner, available }) => {
    if (!owner && !shared) return [];
    const actions = available ?? owner?.enabled ?? [];
    return [
      {
        id,
        name,
        online,
        paused,
        mine: Boolean(owner),
        available: owner ? actions : groupActions(actions),
      },
    ];
  });
}

function groupActions(actions: readonly DeviceCapability[]) {
  return actions.filter((action) => action !== "computer" && action !== "browser");
}

/** 同名设备同时展示编号，避免用户按名称猜测。 */
export function taskDevices(choices: readonly DeviceChoice[], direct: boolean) {
  const names = new Set<string>();
  const duplicate = new Set<string>();
  for (const { name } of choices) {
    if (names.has(name)) duplicate.add(name);
    names.add(name);
  }
  return choices.map((device) => {
    const available = direct ? device.available : groupActions(device.available);
    const reason = device.paused
      ? "已暂停"
      : !device.online
        ? "离线"
        : !available.length
          ? !direct && device.available.length
            ? "仅限单聊"
            : "暂无可用操作"
          : undefined;
    return {
      id: device.id,
      mine: device.mine,
      label: duplicate.has(device.name) ? `${device.name} · ${device.id}` : device.name,
      reason,
      available,
    };
  });
}

type TaskDevice = ReturnType<typeof taskDevices>[number];

/** 首次勾选只带入当前对话可用的操作。取消最后一台后仍限定为仅工作环境。 */
export function toggleDevice(selected: TaskDeviceTarget[] | undefined, device: TaskDevice) {
  if (selected?.some((item) => item.deviceId === device.id))
    return selected.filter((item) => item.deviceId !== device.id);
  if (device.reason || (selected?.length ?? 0) >= MAX_TASK_DEVICES) return selected;
  return [...(selected ?? []), { deviceId: device.id, capabilities: [...device.available] }];
}

/** 缩小操作范围时保留其他设备的选择。已收回的操作只能取消，最后一项取消时移除这台设备。 */
export function toggleTaskAction(
  selected: TaskDeviceTarget[],
  device: TaskDevice,
  action: DeviceCapability,
) {
  return selected.flatMap((item) => {
    if (item.deviceId !== device.id) return [item];
    const checked = item.capabilities.includes(action);
    if (!checked && (device.reason || !device.available.includes(action))) return [item];
    const capabilities = checked
      ? item.capabilities.filter((value) => value !== action)
      : [...item.capabilities, action];
    return capabilities.length ? [{ ...item, capabilities }] : [];
  });
}

/** 明确选机后，不能因离线、插话或群内未指定 Bot 而把本次消息改成自动选机。 */
export function taskDeviceProblem(
  selected: TaskDeviceTarget[] | undefined,
  devices: ReturnType<typeof taskDevices> | undefined,
  hasBot: boolean,
  steering: boolean,
) {
  if (!selected) return;
  if (steering) return "补充消息沿用当前任务的设备范围，请先取消本次选择。";
  if (!hasBot) return "请在消息中 @ 要使用设备的 Bot，或取消本次选择。";
  if (!selected.length) return;
  if (!devices) return "设备列表暂不可用，请打开「使用设备」核对。";
  for (const { deviceId, capabilities } of selected) {
    const item = devices.find((device) => device.id === deviceId);
    if (!item) return "所选设备已不可用，请重新选择。";
    if (item.reason) return `「${item.label}」${item.reason}，请重新选择。`;
    if (!capabilities.length || capabilities.some((action) => !item.available.includes(action)))
      return `「${item.label}」的可用操作有变化，请核对操作范围。`;
  }
}
