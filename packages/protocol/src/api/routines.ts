/**
 * 例行任务（PRD 4.6）：网页上只能查看、启用停用、删除、立即触发，创建和修改由 Bot 用 `routine` 工具做。
 * 启用停用的请求体写成 zod schema：server 收到时用它校验，报的就是这里写的中文原因。
 */
import { z } from "zod";
import type { RunStatus } from "./messages.ts";

/**
 * 例行任务（PRD 4.6）。`schedule` 和 `webhook` 至少有一个。只能由 Bot 创建和修改，网页只能查看、启用停用、删除、立即触发。
 */
export type Routine = {
  /** 更新任务定义后旧授权失效。 */
  revision?: number;
  /** 网页核对授权时显示任务实际维护的文档。绑定和解绑都会改变定义版本。 */
  document?: { id?: string; title: string; paused: boolean };
  /** 只展示公开设备名称，个人设备仅显示是否缺少授权。 */
  devices?: {
    name?: string;
    status: "authorized" | "offline" | "missing" | "unknown";
    via: "schedule" | "manual" | "webhook";
  }[];
  id: string;
  botId: string;
  name: string;
  instruction: string;
  /** `timezone` 总是有值：创建时没写的，这里是团队默认时区。`text` 是 cron 的中文说法，如「工作日 09:00」。 */
  schedule?:
    | { kind: "cron"; cron: string; text: string; timezone: string }
    | { kind: "once"; at: number; timezone: string };
  /** 完整的 webhook 地址：`<server 地址>/hook/<随机串>`。 */
  webhook?: string;
  /** 触发时把指令发到哪个对话。 */
  chatId: string;
  enabled: boolean;
  /** 下次定时触发的时间；停用、或只有 webhook 时没有。 */
  nextAt?: number;
  lastAt?: number;
  /** 上一次触发的结果：被唤醒的 Bot 都做完之前是 `running`，有一个失败（含机器离线）就是 `failed`。 */
  lastStatus?: RunStatus;
  /** 累计触发次数。 */
  count: number;
};

/** `PATCH /api/routines/:id` 的请求体：`enabled` 是启用（`true`）或停用（`false`），不是布尔值时 400。没列出的字段去掉。 */
export const updateRoutineBodySchema = z.object({
  enabled: z.boolean({ error: "enabled 要是 true 或 false" }),
});

/** `PATCH /api/routines/:id` 的请求体，见 `updateRoutineBodySchema`。 */
export type UpdateRoutineBody = z.infer<typeof updateRoutineBodySchema>;

/** `POST /api/routines/:id/trigger` 的响应：这次触发的触发标记，对话里这一组消息的 `fireId` 等于它。 */
export type TriggerResult = { fireId: string };
