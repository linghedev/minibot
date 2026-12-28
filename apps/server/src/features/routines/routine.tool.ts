/**
 * `routine` 工具在 server 这边的处理函数（PRD 4.6）：`create`、`update`、`list`、`delete` 交给 `routines.service.ts`，
 * 结果写成给模型看的文字。只操作发起调用的 Bot（`source.botId`）名下的例行任务；创建、修改、删除的结果里带上那条例行任务的
 * id 和名称（hub 记下它，对话里那条工具调用才能写明是哪一条）。
 */
import type { RoutineArgs } from "@minibot/protocol";
import type { RunStatus } from "@minibot/protocol/api";
import type { CallReply, CallSource } from "#core/hub/hub.ts";
import type { BotRoutine, RoutineEdit, RoutinesService } from "./routines.service.ts";
import { formatTime } from "./schedule.ts";

const STATUS_TEXT: Record<RunStatus, string> = {
  running: "执行中",
  lost: "失联",
  succeeded: "完成",
  partial: "部分完成",
  failed: "失败",
  cancelled: "已停止",
};

const EDIT_TEXT: Record<RoutineEdit, string> = {
  name: "名称",
  instruction: "指令",
  "schedule-removed": "去掉了定时触发",
  schedule: "定时",
  watch: "监控条件",
  "watch-off": "取消了监控",
  "webhook-on": "开了 webhook",
  "webhook-off": "关掉了 webhook（原来的链接已经失效）",
};

// 例行任务发到的对话，从它所属的 Bot 的角度说。
function chatLabel(chat: BotRoutine["chat"], botId: string): string {
  if (!chat) return "（对话已不存在）";
  if (chat.botId === null) return `群聊「${chat.name ?? ""}」`;
  if (chat.botId === botId) return "你自己的对话";
  return `Bot ${chat.owner ?? ""} 的对话`;
}

// 一条例行任务给模型看的样子。`full` 时多写上次触发和累计次数，指令不截断。
function describe(
  { routine, timezone: zone, defaultTimezone, chat }: BotRoutine,
  full: boolean,
): string {
  const zoneNote = defaultTimezone ? `${zone}，团队默认时区` : zone;
  const { schedule } = routine;
  const lines = [
    `- id：${routine.id}`,
    `  名称：${routine.name}`,
    `  状态：${routine.enabled ? "启用" : "已停用（成员在网页上停用的，到点不触发，webhook 也不接受）"}`,
  ];
  if (schedule?.kind === "cron")
    lines.push(`  定时：cron \`${schedule.cron}\`（${schedule.text}），时区 ${zoneNote}`);
  else if (schedule?.kind === "once")
    lines.push(`  定时：一次性，${formatTime(schedule.at, zone)}（${zoneNote}），触发后自动删除`);
  else lines.push("  定时：没有");
  if (routine.watch) {
    lines.push(
      `  监控：${routine.enabled ? "正在监控" : "已停用"}，规则 ${JSON.stringify(routine.watch)}`,
    );
    if (routine.enabled) {
      const baseline = routine.watchState?.baselineAt;
      lines.push(
        baseline === undefined
          ? "  基准：等待首次成功检查"
          : `  基准：${formatTime(baseline, zone)}（${zone}）`,
      );
      if (routine.watchState?.failed) lines.push("  上次检查失败，未推进基准");
    }
  }
  lines.push(
    routine.webhook
      ? `  webhook：${routine.webhook}（GET 或 POST 都会触发一次）`
      : "  webhook：没有",
  );
  lines.push(
    `  下次触发：${routine.nextAt !== undefined ? `${formatTime(routine.nextAt, zone)}（${zone}）` : schedule ? "无（已停用或时间已过）" : "无（只由 webhook 触发）"}`,
  );
  lines.push(`  发到：${chatLabel(chat, routine.botId)}`);
  if (full) {
    lines.push(
      `  上次触发：${routine.lastAt !== undefined ? `${formatTime(routine.lastAt, zone)}，结果 ${STATUS_TEXT[routine.lastStatus ?? "running"]}` : "还没有触发过"}`,
    );
    lines.push(`  累计触发：${routine.count} 次`);
  }
  lines.push(
    `  指令：${routine.instruction.length > 300 && !full ? `${routine.instruction.slice(0, 300)}…` : routine.instruction}`,
  );
  return lines.join("\n");
}

/**
 * 建 `routine` 的处理函数，在 `tools.ts` 里登记。新建的发到 `source.jobId` 这次任务所在的对话（PRD R-2）。
 * @returns 处理函数：返回给模型看的内容，创建、修改、删除的带上那条例行任务的 id 和名称；参数不对（cron、at、时区、id、
 *   名称重复、改完没有触发方式）时抛 `AppError`，原因交给模型，写明了怎么改
 */
export function routineTool(routines: RoutinesService) {
  return async (source: CallSource, args: RoutineArgs): Promise<string | CallReply> => {
    if (args.action === "create") {
      const created = await routines.create(source, args);
      const { routine } = created;
      const tell = [
        ...(routine.nextAt !== undefined ? ["下次触发时间"] : []),
        // 前面挨着的是「把」或「和」：中文和英文之间留一个空格，和网页拼句子的规则一样（DESIGN.md「Voice & Content Strategy」）。
        ...(routine.webhook ? [" webhook 链接"] : []),
      ].join("和");
      return {
        content: `已创建例行任务：\n${describe(created, false)}\n\n把${tell}告诉成员。`,
        routine: { id: routine.id, name: routine.name },
      };
    }
    if (args.action === "update") {
      const { routine, edits } = await routines.update(source, args);
      const what =
        edits.length > 0
          ? `这次改了：${edits.map((edit) => EDIT_TEXT[edit]).join("、")}。`
          : "没有需要改的地方。";
      return {
        content: `已修改例行任务。${what}现在是：\n${describe(routine, false)}`,
        routine: { id: routine.routine.id, name: routine.routine.name },
      };
    }
    if (args.action === "delete") {
      const removed = await routines.removeForBot(source, args.id);
      return {
        content: `已删除例行任务「${removed.name}」（id ${removed.id}）${removed.webhook ? "，它的 webhook 链接已经失效" : ""}。`,
        routine: { id: removed.id, name: removed.name },
      };
    }
    const list = await routines.listForBot(source.botId);
    if (list.length === 0) return "你名下还没有例行任务。";
    return `你名下有 ${list.length} 条例行任务：\n${list.map((item) => describe(item, true)).join("\n")}`;
  };
}
