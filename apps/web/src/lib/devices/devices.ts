/** 设备操作的界面用词、配对命令和审批可见性规则。此处不取数据，也不保存私有详情。 */
import type {
  Bot,
  Device,
  DeviceGrantBody,
  DeviceRequest,
  DeviceStatus,
  Routine,
} from "@minibot/protocol/api";

/** 授权时锁定界面上选中的接收方。刷新后即使 Bot 的名称和编号没有变，也须重新选择新环境或模型。 */
export function grantDestinationKey(bot: Bot, defaultModel: string | undefined) {
  return JSON.stringify([bot.id, bot.machineId, bot.model ?? defaultModel]);
}

/** 有方向控制符、隐藏字符或纯空白时，用转义形式展示，避免看起来内容不同的文件共用一种预览。 */
export function deviceTextPreview(text: string) {
  const invisible = /[\p{Cf}\p{Cc}\p{Zl}\p{Zp}]/gu;
  if (text.trim() && !invisible.test(text.replaceAll(/[\n\t]/g, ""))) return;
  return JSON.stringify(text).replaceAll(invisible, (char) =>
    Array.from(
      { length: char.length },
      (_, i) => "\\u" + char.charCodeAt(i).toString(16).padStart(4, "0"),
    ).join(""),
  );
}

type Capability = NonNullable<Device["owner"]>["capabilities"][number];

/** 操作单独授权，新增和修改文件分别显示。 */
export const DEVICE_ACTION: Record<Capability, string> = {
  read: "读取文件",
  create: "新建文件",
  update: "修改文件",
  delete: "删除文件",
  disk: "检查磁盘",
  command: "运行命令",
};

/** 对话、设备页和记录只用协议中的设备操作状态。 */
export const DEVICE_STATUS = {
  preparing: { text: "正在核对设备", variant: "brand" },
  waiting: { text: "等待设备授权", variant: "attention" },
  executing: { text: "正在操作设备", variant: "brand" },
  succeeded: { text: "设备操作已完成", variant: "success" },
  denied: { text: "设备授权已拒绝", variant: "default" },
  expired: { text: "设备授权已过期", variant: "default" },
  cancelled: { text: "设备操作已取消", variant: "default" },
  failed: { text: "设备操作失败", variant: "destructive" },
  unknown: { text: "设备操作结果未知", variant: "attention" },
} as const satisfies Record<DeviceStatus, { text: string; variant: string }>;

/** 同一条例行任务的定时、手动和 webhook 授权各自生效。 */
export const DEVICE_TRIGGER: Record<Extract<DeviceGrantBody, { kind: "routine" }>["via"], string> =
  {
    schedule: "定时",
    manual: "手动",
    webhook: "webhook",
  };

/** 拥有者从私有列表取当前对话里仍待确认的请求，公开消息里只有关联 id。 */
export function requestForPart(
  requests: readonly DeviceRequest[] | undefined,
  device: { id: string; status: DeviceStatus } | undefined,
  chatId: string,
): DeviceRequest | undefined {
  if (device?.status !== "waiting") return undefined;
  return requests?.find((request) => request.id === device.id && request.chatId === chatId);
}

function shellArgument(value: string) {
  if (/^[\w/:.\u4e00-\u9fff-]+$/u.test(value)) return value;
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

/** 命令可作为示例复制，配对码始终由终端另行读取。 */
export function pairingCommand(serverUrl: string): string {
  return `minibot runner device --server ${shellArgument(serverUrl)} --root /专用绝对目录 --allow read,disk --name 我的Mac`;
}

/** 只允许给现有触发方式授权。手动触发与计划是否启用无关。 */
export function routineDeviceTriggers(routine: Routine): (keyof typeof DEVICE_TRIGGER)[] {
  const triggers: (keyof typeof DEVICE_TRIGGER)[] = ["manual"];
  if (routine.schedule) triggers.unshift("schedule");
  if (routine.webhook) triggers.push("webhook");
  return triggers;
}

/** 持续授权从提交时间起最多 30 天。 */
export const MAX_GRANT_DAYS = 30;
