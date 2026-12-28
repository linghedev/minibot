/**
 * 设计稿里成果（D2）的假数据：几份不同时间、不同类型的成果（含已删除的群聊和 Bot 留下的成果），和一段带文件卡片的假对话。
 * 报告、值班记录和脚本按文字预览时显示 `designFileText` 给的假内容；别的文件取不到内容（设计稿没有 server），
 * 取不到缩略图时资料库使用文件图标，正文里的图片显示「图片取不到」。
 */
import type { Deliverable, FileRef, Message } from "@minibot/protocol/api";
import { DESIGN_MEMBER } from "./fixtures.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const file = (id: string, name: string, size: number, mime: string, preview?: FileRef["preview"]) =>
  ({ id, name, size, mime, ...(preview && { preview }) }) satisfies FileRef;

const REPORT = file("f-report", "disk-report-2026-12-18.md", 4_812, "text/markdown", "markdown");
const CHART = file("f-chart", "内存曲线.png", 182_331, "image/png", "image");
const CPU = file("f-cpu", "cpu-24h.png", 96_512, "image/png", "image");
const DUMP = file(
  "f-dump",
  "slow-queries-一周导出（含明细与说明，给 DBA 看的版本）.csv",
  2_640_112,
  "text/csv",
);
const ARCHIVE = file("f-tar", "nginx-logs.tar.gz", 13_800_000, "application/gzip");
const SHIFTS = file("f-shifts", "值班记录.csv", 94, "text/csv", "text");
const SCRIPT = file("f-script", "cleanup.sh", 1_204, "text/plain", "text");

const TEXTS: Record<string, string> = {
  [SHIFTS.id]: `日期,值班人,交接说明\n周六,${DESIGN_MEMBER.name},已完成巡检\n周日,小李,已核对备份\n`,
  [REPORT.id]: `# 磁盘和内存检查报告

## 结论

- \`/var/log\` 占了 41 GB，主要是没有轮转的 \`nginx/access.log\`。
- 内存正常：近 24 小时峰值 71%，没有被 OOM 杀掉的进程。

## 建议

1. 给 nginx 的日志配上 logrotate，保留 14 天。
2. 清理 \`/tmp\` 里一个月没动过的文件，见 \`cleanup.sh\`。
`,
  [SCRIPT.id]: `#!/bin/sh
# 清理 /tmp 里 30 天没动过的文件
find /tmp -type f -mtime +30 -print -delete
`,
};

/**
 * 预览一个文件时的假内容。
 * @returns 只有报告、值班记录和脚本有；别的文件返回 `undefined`，预览里显示成没取到
 */
export function designFileText(fileId: string): string | undefined {
  return TEXTS[fileId];
}

/**
 * 全团队的假成果，最新的在前。
 * @param now 现在，假成果的时间按它往前推
 */
export function designDeliverables(now: number): Deliverable[] {
  return [
    {
      id: "d1",
      botId: "bot-fs-26",
      botName: "file-server",
      file: REPORT,
      note: "磁盘和内存检查报告",
      chatId: "c-bot-fs-26",
      messageId: "m-deliver-demo",
      createdAt: now - 20 * MIN,
    },
    {
      id: "d2",
      botId: "bot-fs-26",
      botName: "file-server",
      file: CHART,
      note: "近 24 小时内存",
      chatId: "c-bot-fs-26",
      messageId: "m-deliver-demo",
      createdAt: now - 21 * MIN,
    },
    {
      id: "d6",
      botId: "bot-fs-26",
      botName: "file-server",
      file: CPU,
      chatId: "c-bot-fs-26",
      messageId: "m-deliver-demo",
      createdAt: now - 21 * MIN,
    },
    {
      id: "d3",
      botId: "bot-db-4",
      botName: "活动策划",
      file: DUMP,
      chatId: "g-patrol",
      messageId: "x",
      createdAt: now - DAY,
    },
    {
      id: "d4",
      botId: "bot-backup-23",
      botName: "备份助手",
      file: ARCHIVE,
      note: "上周的访问日志",
      createdAt: now - 2 * DAY,
    },
    {
      id: "d7",
      botId: "bot-retired",
      botName: "值班助手",
      file: SHIFTS,
      note: "上周值班记录",
      createdAt: now - 8 * DAY,
    },
    {
      id: "d5",
      botId: "bot-fs-26",
      botName: "file-server",
      file: SCRIPT,
      note: "清理临时文件的脚本",
      chatId: "c-bot-fs-26",
      messageId: "x",
      createdAt: now - 12 * DAY,
    },
  ];
}

// 一次成功的 deliver 调用。
const ok = (id: string, target: string) =>
  ({ kind: "tool", id, tool: "deliver", target, state: "ok", output: "已交付" }) as const;

/**
 * 一条带文件卡片的假回复：报告和图片交付成功（只显示卡片），交付目录失败（显示那一行），还有一份后来被删了；
 * 最后交付的一张图写进了正文（显示在正文里，不出卡片）。
 * @param chatId 放在哪个对话
 * @param botId 哪个 Bot 的回复
 */
export function designDeliverMessage(chatId: string, botId: string, now: number): Message {
  return {
    id: "m-deliver-demo",
    chatId,
    author: { kind: "bot", id: botId },
    createdAt: now - 20 * MIN,
    parts: [
      {
        kind: "tool",
        id: "t0",
        tool: "bash",
        target: "df -h && free -m",
        state: "ok",
        output: "…",
      },
      ok("t1", "~/.minibot/bots/b/outputs/disk-report-2026-12-18.md"),
      ok("t2", "~/.minibot/bots/b/outputs/内存曲线.png"),
      {
        kind: "tool",
        id: "t3",
        tool: "deliver",
        target: "/var/log/nginx",
        state: "error",
        output: "/var/log/nginx 是一个目录，不能直接交付。先打包成一个文件，再交付打包后的文件",
      },
      ok("t4", "~/old.log"),
      ok("t5", "~/.minibot/bots/b/outputs/cpu-24h.png"),
      {
        kind: "text",
        text: "磁盘 /data 用了 87%，内存正常。详情见报告。日志轮转可参考 [logrotate 使用说明](https://github.com/logrotate/logrotate)。\n\n近 24 小时的 CPU：\n![近 24 小时 CPU](/api/files/f-cpu?inline=1)",
      },
      {
        kind: "deliverable",
        deliverableId: "d1",
        toolCallId: "t1",
        file: REPORT,
        note: "磁盘和内存检查报告",
      },
      {
        kind: "deliverable",
        deliverableId: "d2",
        toolCallId: "t2",
        file: CHART,
        note: "近 24 小时内存",
      },
      {
        kind: "deliverable",
        deliverableId: "d0",
        toolCallId: "t4",
        file: file("f-old", "old.log", 900, "text/plain", "text"),
        removed: true,
      },
      { kind: "deliverable", deliverableId: "d6", toolCallId: "t5", file: CPU },
    ],
    run: {
      id: "r-deliver-demo",
      status: "succeeded",
      startedAt: now - 21 * MIN,
      endedAt: now - 20 * MIN,
    },
  };
}
