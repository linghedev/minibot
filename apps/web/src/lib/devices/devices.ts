/** 设备操作的界面用词、配对命令和审批可见性规则。此处不取数据，也不保存私有详情。 */
import { browserSitesSchema, computerAppsSchema } from "@minibot/protocol";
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

/** 只拿本机选中的操作与规范化后的应用、站点，供核对配对命令与模拟接入使用。 */
export type PairingPolicy = Pick<
  NonNullable<Device["owner"]>,
  "capabilities" | "computerApps" | "browserSites"
>;

/** 操作单独授权，新增和修改文件分别显示。 */
export const DEVICE_ACTION: Record<Capability, string> = {
  read: "读取文件",
  create: "新建文件",
  update: "修改文件",
  delete: "删除文件",
  disk: "检查磁盘",
  command: "运行受限命令",
  computer: "操作电脑",
  browser: "读取网页",
  git: "查看 Git 仓库",
  office: "提取 Office 文本",
};

/** 读取和登录都受站点限制，脚本限制只针对读取。 */
export const DEVICE_BROWSER_LIMITS =
  "每次仅访问授权的 HTTPS 站点，域名和端口都须一致。读取时禁用脚本，跨站单点登录和依赖脚本的页面可能无法使用。";

/** 设备页、对话审批与持续授权共用同一套说明。网站授权只能免去网页审批，回传内容始终由本机确认。 */
export function deviceReadNotice(action: "read" | "browser" | "disk", basis: "once" | "grant") {
  if (action === "browser") {
    const approval =
      basis === "grant"
        ? "有效期内可跳过 minibot 网页上的逐次审批。读取时禁用脚本。"
        : "批准后，专用浏览器会禁用脚本并读取此页，可能包含登录后可见的内容。";
    return (
      approval +
      "每次都要在接入的 Mac 上核对并确认网页摘录，才会将摘录发给所列 Bot 和模型。团队可能看到回复和交付内容。"
    );
  }
  const approval = basis === "grant" ? "有效期内，符合条件的请求会自动执行。" : "";
  return (
    approval +
    (action === "read"
      ? "文件副本会保留在 Bot 的工作区，所列模型可处理文件内容。本次读取的共享记录会隐藏文件名和正文，团队仍可能从 Bot 的回复、交付文件或后续操作的输出中看到这些内容。"
      : "仅将可用容量和总容量送到团队工作环境。回复对团队可见。")
  );
}

type ComputerStep = Extract<DeviceRequest["operation"], { action: "computer" }>["step"];

/** 电脑审批的标题对应眼前的一步。 */
export const COMPUTER_STEP: Record<ComputerStep["kind"], string> = {
  observe: "核对窗口",
  screenshot: "截取窗口",
  click: "单击",
  scroll: "滚动",
  input: "替换文本控件的内容",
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

function lines(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 只为本次勾选的能力生成参数。收到团队地址后才返回命令，配对码由终端另行读取。 */
export function pairingCommand(
  serverUrl: string | undefined,
  scope: readonly Capability[] = ["read", "disk"],
  bundleIds = "",
  sites = "",
):
  | { command: string; policy: PairingPolicy; field?: never; error?: never }
  | { command?: never; policy?: never; field?: never; error?: never }
  | { command?: never; policy?: never; field: "scope" | "apps" | "sites"; error: string } {
  if (!scope.length) return { field: "scope", error: "请至少选择一项操作。" };
  const policy: PairingPolicy = { capabilities: [...scope] };
  let flags = "";
  if (scope.includes("computer")) {
    const result = computerAppsSchema.safeParse(lines(bundleIds));
    if (!result.success)
      return { field: "apps", error: "请输入 1 至 5 个不同且有效的 Bundle ID，每行一个。" };
    policy.computerApps = result.data;
    // 以连字符开头的合法标识必须紧跟等号，避免被命令行解析器当成选项。
    flags += result.data
      .map((id) => ` --computer-app${id.startsWith("-") ? "=" : " "}${shellArgument(id)}`)
      .join("");
  }
  if (scope.includes("browser")) {
    const result = browserSitesSchema.safeParse(lines(sites));
    if (!result.success)
      return { field: "sites", error: result.error.issues[0]?.message ?? "请核对网站。" };
    policy.browserSites = result.data;
    flags += result.data.map((site) => ` --browser-site ${shellArgument(site)}`).join("");
  }
  if (!serverUrl) return {};
  return {
    policy,
    command: `minibot runner device --server ${shellArgument(serverUrl)} --root /专用绝对目录 --allow ${scope.join(",")}${flags} --name 我的Mac`,
  };
}

/** 登录和清除只管理一个站点的本机配置，不能附带设备权限或登录凭证。 */
export function deviceBrowserCommand(
  serverUrl: string,
  root: string,
  site: string,
  action: "login" | "clear",
) {
  return `minibot runner device --server ${shellArgument(serverUrl)} --root ${shellArgument(root)} --browser-site ${shellArgument(site)} --browser-${action} ${shellArgument(site)}`;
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
