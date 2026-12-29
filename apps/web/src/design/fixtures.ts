/**
 * 设计稿的假数据：一个六台机器、六个 Bot 的小团队，包括通用助手和有指定职责的 Bot。
 * 时间都相对于打开页面的时刻生成，所以「今天」「昨天」总是对的。
 */
import { DEFAULT_BOT_THINKING } from "@minibot/protocol";
import { messageReference, resolveMentions } from "@minibot/protocol/api";
import type {
  Bot,
  Chat,
  Machine,
  Member,
  Message,
  Part,
  Provider,
  Routine,
  RunStatus,
} from "@minibot/protocol/api";
import { zh } from "#lib/text/spacing.ts";
import type { ResetLink } from "#views/settings/account.tsx";
import type { InviteLink } from "#views/settings/settings.tsx";

/**
 * 设计稿的全部数据，每一项的结构和 server 接口给的一样。Bot 的 `running`、机器的 `running` 和 `lastRun`、
 * 对话的 `lastMessageAt` 这里只给初始值，假后端（`store.ts`）会按消息把它们算对。
 */
export type DesignState = {
  meId: string;
  members: Member[];
  machines: Machine[];
  bots: Bot[];
  chats: Chat[];
  messages: Message[];
  routines: Routine[];
  providers: Provider[];
  defaultModel: string | undefined;
  timezone: string;
  serverUrl: string;
  memory: string;
  invite: InviteLink | undefined;
  /** 在设置页上给别的成员生成过的重置链接，每人只留最新的一条。 */
  resets: ResetLink[];
};

/** 设计稿的当前成员。消息、成员头像和示例文件共用同一个显示名。 */
export const DESIGN_MEMBER: Member = { id: "wang", name: "Linghe", email: "linghe@example.com" };

const MIN = 60_000;
const HOUR = 60 * MIN;

/** 今天某个时刻（本地时区），用来生成「今天 09:00」这样的时间。 */
function today(hour: number, minute = 0, second = 0) {
  const d = new Date();
  d.setHours(hour, minute, second, 0);
  return d.getTime();
}

const text = (t: string): Part => ({ kind: "text", text: t });
const tool = (
  id: string,
  kind: "bash" | "read" | "write" | "edit" | "routine",
  target: string,
  output = "",
  routine?: Extract<Part, { kind: "tool" }>["routine"],
): Part => ({
  kind: "tool",
  id,
  tool: kind,
  target,
  state: "ok",
  output,
  ...(routine && { routine }),
});

let seq = 0;
const mid = () => `m${++seq}`;

const bot = (id: string, name: string, machineId: string, prompt: string, model?: string): Bot => ({
  id,
  name,
  machineId,
  workspace: { id, status: machineId === "web" ? "offline" : "ready" },
  prompt,
  model,
  thinking: DEFAULT_BOT_THINKING,
  chatId: `c-${id}`,
  memory: "",
  running: false,
});

// 例行任务的一次触发：指令和各个 Bot 的回复带同一个触发标记（PRD R-5）。
const fired = (fireId: string, ...items: Message[]): Message[] =>
  items.map((m) => ({ ...m, fireId }));

function said(chatId: string, memberId: string, at: number, body: string): Message {
  return {
    id: mid(),
    chatId,
    author: { kind: "member", id: memberId },
    createdAt: at,
    parts: [text(body)],
  };
}

function replied(
  chatId: string,
  botId: string,
  at: number,
  seconds: number,
  parts: Part[],
  status: RunStatus = "succeeded",
): Message {
  const id = mid();
  return {
    id,
    chatId,
    author: { kind: "bot", id: botId },
    createdAt: at,
    parts,
    run: {
      id: `run-${id}`,
      status,
      startedAt: at,
      endedAt: status === "running" ? undefined : at + seconds * 1000,
    },
  };
}

function delegatedReply(source: Message, assignee: Bot, task: string, reply: Message) {
  const part: Part = {
    kind: "tool",
    id: `delegate-${reply.id}`,
    tool: "delegate_task",
    target: assignee.name,
    state:
      reply.run?.status === "running" ? "running" : reply.run?.status === "failed" ? "error" : "ok",
    delegation: { botId: assignee.id, name: assignee.name, task, messageId: reply.id },
  };
  const child: Message = {
    ...reply,
    ...(reply.run && { run: { ...reply.run, independent: true } }),
    reference: { id: source.id, author: source.author, text: task },
  };
  return { part, child };
}

const BOT_MEMORY = zh`# 备份
- 备份脚本是 \`/opt/backup/run.sh\`，日志按天写在 \`/opt/backup/logs\`。
- 目标是 nas-01 的 \`/backup/share\`，走 rsync；NAS 每周日 03:00 自检，这段时间传得慢是正常的。
- \`/srv/share/video\` 很大，小李说过可以改成每周备份一次，还没有改。

# 约定
- 备份失败先重跑一次，再失败才在对话里提醒${DESIGN_MEMBER.name}。
`;

const MEMORY = zh`# 团队约定

- 日期写明年份和月份，时间用 24 小时制。
- 对外发布的活动通知由${DESIGN_MEMBER.name}确认。

# 联系人

- 活动安排：${DESIGN_MEMBER.name}
- 财务报销：小李（只在工作日处理）
`;

/** 生成一份新的假数据。 */
export function seed(): DesignState {
  const now = Date.now();
  const yesterday = (hour: number, minute = 0) => today(hour, minute) - 24 * HOUR;

  const members: Member[] = [
    { ...DESIGN_MEMBER },
    { id: "li", name: "小李", email: "li@example.com" },
    { id: "zhao", name: "老赵", email: "zhao@example.com" },
  ];
  const pi = {
    extensions: [],
    skills: [
      { name: "find-skills", description: "查找已安装的技能，按需求推荐外部技能", builtin: true },
      {
        name: "minibot-doc",
        description: "用可交互文档交付数据看板、团队进度和表单",
        builtin: true,
      },
      { name: "grill-me", description: "分轮追问，逐步澄清需求并完善方案", builtin: true },
    ],
  };
  const machines: Machine[] = [
    {
      id: "host",
      name: "主机",
      workspace: true,
      isHost: true,
      online: true,
      pi,
      os: "Ubuntu 24.04",
      arch: "x64",
      runnerVersion: "0.1.0",
      lastSeenAt: now,
      running: 0,
    },
    {
      id: "fs",
      name: "file-server",
      workspace: true,
      isHost: false,
      online: true,
      pi,
      os: "Ubuntu 24.04",
      arch: "x64",
      runnerVersion: "0.1.0",
      lastSeenAt: now,
      running: 0,
    },
    {
      id: "db",
      name: "db-01",
      workspace: true,
      isHost: false,
      online: true,
      pi,
      os: "Debian 12",
      arch: "x64",
      runnerVersion: "0.1.0",
      lastSeenAt: now,
      running: 0,
    },
    {
      id: "web",
      name: "web-01",
      workspace: true,
      isHost: false,
      online: false,
      os: "Ubuntu 22.04",
      arch: "arm64",
      runnerVersion: "0.1.0",
      lastSeenAt: yesterday(23, 47),
      running: 0,
    },
    {
      id: "nas",
      name: "nas-01",
      isHost: false,
      online: true,
      pi,
      os: "Debian 12",
      arch: "x64",
      runnerVersion: "0.1.0",
      lastSeenAt: now,
      running: 0,
    },
    {
      id: "fin",
      name: "财务电脑",
      workspace: true,
      isHost: false,
      online: true,
      pi,
      os: "Ubuntu 22.04",
      arch: "x64",
      runnerVersion: "0.1.0",
      lastSeenAt: now,
      running: 0,
    },
  ];
  const bots: Bot[] = [
    {
      ...bot("bot-host-35", "团队助手", "host", ""),
      memory: zh`- ${DESIGN_MEMBER.name}希望会议纪要先写决定，再按负责人列出待办。\n- 周会安排在周一上午，通常开半小时。`,
      memoryUpdatedAt: yesterday(17, 40),
    },
    bot("bot-fs-26", "file-server", "fs", "负责文件服务器的日常维护和故障排查。"),
    {
      ...bot(
        "bot-backup-23",
        "备份助手",
        "fs",
        "负责 /opt/backup 下的备份脚本和每晚的备份任务，出问题时排查并修复。",
        "deepseek/deepseek-v4-flash",
      ),
      thinking: "medium",
      memory: BOT_MEMORY,
      memoryUpdatedAt: today(7, 31),
    },
    bot("bot-db-4", "活动策划", "db", "筹备读书会，跟进报名进度和场地。"),
    bot("bot-web-10", "编辑", "web", "起草通知，校对活动文案。"),
    bot("bot-fin-30", "财务助手", "fin", "整理费用和报销记录，汇总活动预算。"),
  ];
  const delegationChat = "g-delegation";
  const spring = "g-spring";
  const lead = bots[0]!;
  const planner = bots[3]!;
  const editor = bots[4]!;
  const finance = bots[5]!;
  const chats: Chat[] = [
    ...bots.map((b): Chat => ({ id: b.chatId, kind: "bot", botId: b.id, unread: false })),
    { id: "g-patrol", kind: "group", name: "每日进度", unread: false },
    { id: "g-ops", kind: "group", name: "读书会", unread: false },
    {
      id: spring,
      kind: "group",
      name: "春季市集",
      memberBotIds: [planner.id, finance.id],
      autoReply: true,
      unread: false,
    },
    {
      id: "g-people",
      kind: "group",
      name: "周五午餐",
      memberUserIds: ["li", "zhao"],
      memberBotIds: [],
      unread: false,
    },
    {
      id: delegationChat,
      kind: "group",
      name: "读书会分工",
      memberBotIds: [lead.id, planner.id, finance.id, editor.id],
      leadBotId: lead.id,
      unread: false,
    },
  ];

  const routines: Routine[] = [
    {
      id: "r-patrol",
      botId: "bot-host-35",
      name: "进度提醒",
      instruction: "@团队助手 @活动策划 @编辑 @财务助手 请各自汇总读书会筹备进度，列出今天的待办。",
      schedule: {
        kind: "cron",
        cron: "0 9 * * 1-5",
        text: "工作日 09:00",
        timezone: "Asia/Shanghai",
      },
      chatId: "g-patrol",
      enabled: true,
      nextAt: today(9) + 24 * HOUR,
      lastAt: today(9),
      lastStatus: "succeeded",
      count: 12,
    },
    {
      id: "r-signup",
      botId: "bot-db-4",
      name: "报名统计",
      instruction: "根据报名系统发来的数据，汇总报名人数和剩余名额。",
      webhook: "http://192.168.1.10:3000/hook/9pLc2vRtXw7Bq4mZ",
      chatId: "c-bot-db-4",
      enabled: true,
      lastAt: today(3, 12),
      lastStatus: "succeeded",
      count: 3,
    },
    {
      id: "r-backup",
      botId: "bot-backup-23",
      name: "检查昨晚的备份",
      instruction: zh`看 /opt/backup/logs 里昨晚的备份日志，失败了就重跑一次，再失败就在对话里提醒${DESIGN_MEMBER.name}。`,
      schedule: { kind: "cron", cron: "30 7 * * *", text: "每天 07:30", timezone: "Asia/Shanghai" },
      chatId: "c-bot-backup-23",
      enabled: true,
      nextAt: today(7, 30) + 24 * HOUR,
      lastAt: today(7, 30),
      lastStatus: "succeeded",
      count: 26,
    },
    {
      id: "r-reminder",
      botId: "bot-host-35",
      name: "提醒确认场地",
      instruction: zh`提醒${DESIGN_MEMBER.name}确认下一期读书会的场地。`,
      schedule: { kind: "once", at: today(18) + 5 * 24 * HOUR, timezone: "Asia/Shanghai" },
      chatId: "c-bot-host-35",
      enabled: false,
      count: 0,
    },
  ];

  const routineSaid = (
    routineId: string,
    chatId: string,
    at: number,
    via: "schedule" | "webhook",
    body: string,
  ): Message => {
    const routine = routines.find((r) => r.id === routineId)!;
    return {
      id: mid(),
      chatId,
      author: { kind: "routine", id: routineId, botId: routine.botId, name: routine.name, via },
      createdAt: at,
      parts: [text(body)],
    };
  };

  const daily = routines[0]!.instruction;
  const followUp = said("c-bot-host-35", "wang", today(9, 30), "帮我起草一份读书会通知。");
  const briefAt = now - 25 * MIN;
  const brief = said(
    delegationChat,
    "wang",
    briefAt,
    "@团队助手 汇总周六读书会的报名和预算，看看通知能否发出。",
  );
  const summary = replied(delegationChat, lead.id, briefAt + 1000, 44, []);
  const signup = delegatedReply(
    summary,
    planner,
    "核对报名表，报一下已确认人数和剩余名额。",
    replied(delegationChat, planner.id, briefAt + 5000, 14, [
      tool("signup-count", "read", "读书会报名表.csv"),
      text("已确认 42 人，场地可容纳 50 人，还剩 **8 个名额**。"),
    ]),
  );
  const budget = delegatedReply(
    summary,
    finance,
    "核对场地和茶点的报价，给出预算合计。",
    replied(
      delegationChat,
      finance.id,
      briefAt + 6000,
      30,
      [{ kind: "notice", text: "任务失败：报价表没有读取权限。" }],
      "failed",
    ),
  );
  summary.reference = messageReference(brief);
  summary.parts = [
    signup.part,
    budget.part,
    {
      kind: "tool",
      id: "delegate-notice",
      tool: "delegate_task",
      target: editor.name,
      state: "error",
      output: "编辑的工作环境离线。",
    },
    text(
      "报名已确认 42 人，还剩 **8 个名额**。预算等拿到报价表后再补。通知里可以先公布场地和时间，茶点安排稍后确认。",
    ),
  ];

  const waitlist = said(
    delegationChat,
    "wang",
    now - 24_000,
    "@团队助手 后来又有几个人问能不能参加，帮我看一下候补名单。",
  );
  const pending = replied(
    delegationChat,
    lead.id,
    now - 22_000,
    0,
    [text("我先核对候补人数，再估算需要加订多少份茶点。")],
    "running",
  );
  const count = delegatedReply(
    pending,
    planner,
    "把候补名单和当天新增的报名去重，回报还没确认的人数。",
    replied(
      delegationChat,
      planner.id,
      now - 17_000,
      0,
      [
        {
          kind: "tool",
          id: "read-waitlist",
          tool: "read",
          target: "读书会候补名单.csv",
          state: "running",
        },
      ],
      "running",
    ),
  );
  pending.reference = messageReference(waitlist);
  pending.parts.push(count.part, {
    kind: "tool",
    id: "delegate-refreshments",
    tool: "delegate_task",
    target: finance.name,
    state: "running",
  });
  const budgetQuestion = said(spring, "zhao", now - 9 * MIN, "市集再加 4 个摊位，预算够吗？");
  const checkCost = replied(spring, planner.id, now - 9 * MIN + 1_000, 5, []);
  checkCost.reference = messageReference(budgetQuestion);
  const task = "再租 4 张桌子共 240 元，场地预算还够吗？";
  const requestText = `@${finance.name} ${task}`;
  const request: Message = {
    id: mid(),
    chatId: spring,
    author: checkCost.author,
    createdAt: now - 9 * MIN + 4_000,
    parts: [text(requestText)],
    reference: messageReference(budgetQuestion),
    mentions: resolveMentions(requestText, bots, members),
  };
  checkCost.parts = [
    text("场地还放得下 4 个摊位。我请财务助手核一下余款。"),
    {
      kind: "tool",
      id: "ask-finance",
      tool: "message_bot",
      state: "ok",
      target: finance.name,
      delegation: { botId: finance.id, name: finance.name, task, messageId: request.id },
    },
  ];
  const available = replied(spring, finance.id, now - 9 * MIN + 5_000, 5, [
    text("够。预算还剩 600 元，租完桌子后还剩 360 元。"),
  ]);
  available.reference = messageReference(request);
  available.run = { ...available.run!, independent: true };
  const confirmed = replied(spring, planner.id, now - 8 * MIN, 4, [
    text("可以加。建议把新摊位排在北侧，避开入口的排队区。"),
  ]);
  confirmed.reference = messageReference(available);
  confirmed.run = { ...confirmed.run!, independent: true };
  const invite = "@老赵 那我去联系摊主，麻烦你确认一下桌子的尺寸。";
  const signupRequest = said(
    "c-bot-host-35",
    "wang",
    yesterday(17, 42),
    "帮我查一下读书会还剩几个名额，再写段群通知。下周六下午两点，我们一起读《乡土中国》。",
  );
  const messages: Message[] = [
    // 默认 Bot 直接用成员提供的材料整理纪要。
    said(
      "c-bot-host-35",
      "wang",
      yesterday(17, 38),
      "整理一下周会纪要。下周办读书会，小李周三前订场地，我周五发通知。",
    ),
    replied("c-bot-host-35", "bot-host-35", yesterday(17, 38) + 4000, 4, [
      text(
        `**决定**　下周举办读书会。\n\n| 负责人 | 待办 | 时间 |\n|---|---|---|\n| 小李 | 预订场地 | 周三前 |\n| ${DESIGN_MEMBER.name} | 发布通知 | 周五 |`,
      ),
    ]),

    signupRequest,
    {
      ...replied("c-bot-host-35", "bot-host-35", yesterday(17, 42) + 1000, 13, [
        {
          kind: "tool",
          tool: "skill",
          target: "use 活动通知",
          id: "notice-skill",
          state: "ok",
          output: "先核对报名人数，再写明活动时间和剩余名额。",
        },
        {
          kind: "tool",
          tool: "read",
          target: "读书会报名表.csv",
          id: "signup-first",
          state: "error",
          output: "报名表同步中，暂时无法读取。",
        },
        { kind: "retry", mode: "auto", retryAt: yesterday(17, 42) + 6000 },
        tool("signup", "read", "读书会报名表.csv", "场地限额 50 人，已确认报名 42 人。"),
        text("报名表里有 42 人，最多能坐 50 人，还剩 **8 个名额**。可以这样发到群里。"),
        text(
          "下周六 **14:00**，我们一起读《乡土中国》。这次从「差序格局」聊起，欢迎带一个身边的例子来分享，没读完也可以来。\n\n还剩 8 个名额，想参加的同事请在周五中午前填好报名表。",
        ),
      ]),
      reference: messageReference(signupRequest),
    },

    followUp,
    {
      ...replied(
        "c-bot-host-35",
        "bot-host-35",
        today(9, 30, 1),
        5,
        [{ kind: "notice", text: "任务失败：模型响应超时。等待 5 秒后连接已关闭。" }],
        "failed",
      ),
      reference: messageReference(followUp),
    },

    // 指定负责文件服务器的 Bot 可以使用本地工具排查问题
    said("c-bot-fs-26", "wang", today(10, 2), "磁盘为什么满了"),
    replied("c-bot-fs-26", "bot-fs-26", today(10, 2, 5), 48, [
      tool(
        "f1",
        "bash",
        "df -h",
        "Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda2       200G  192G  8.0G  96% /",
      ),
      tool(
        "f2",
        "bash",
        "du -sh /var/* | sort -h | tail -5",
        "1.2G\t/var/cache\n2.8G\t/var/lib\n3.1G\t/var/backups\n5.4G\t/var/www\n41G\t/var/log",
      ),
      tool(
        "f3",
        "bash",
        "ls -lhS /var/log/nginx | head -3",
        "-rw-r----- 1 www-data adm  38G Dec 14 10:01 access.log\n-rw-r----- 1 www-data adm 1.9G Dec 14 10:01 error.log",
      ),
      text("根分区用了 96%。**/var/log/nginx 占 41G**，`access.log` 没有做轮转，单个文件 38G。"),
      text("建议清掉 30 天前的日志，并加上每周清理。要我现在做吗？"),
    ]),
    said("c-bot-fs-26", "wang", today(10, 5), "把 30 天前的日志清掉，再加个每周清理"),
    replied("c-bot-fs-26", "bot-fs-26", today(10, 5, 3), 64, [
      tool("f4", "bash", "find /var/log/nginx -name '*.log*' -mtime +30 -delete", ""),
      tool("f5", "bash", "truncate -s 0 /var/log/nginx/access.log && systemctl reload nginx", ""),
      tool(
        "f6",
        "write",
        "/etc/cron.weekly/clean-nginx-logs",
        "#!/bin/sh\nfind /var/log/nginx -name '*.log*' -mtime +30 -delete",
      ),
      text("已清理 36G，根分区降到 61%。"),
      text("每周清理加在 `/etc/cron.weekly/clean-nginx-logs`，每周一凌晨执行。"),
    ]),

    // 备份助手：正在执行（设计稿打开后几秒内完成）
    said("c-bot-backup-23", "li", now - 20_000, "昨晚的备份怎么比平时慢了一个小时？"),
    replied(
      "c-bot-backup-23",
      "bot-backup-23",
      now - 18_000,
      0,
      [
        tool(
          "b1",
          "bash",
          "tail -n 20 /opt/backup/logs/2026-12-14.log",
          "02:00:01 start\n02:00:03 rsync /srv/share -> nas:/backup/share\n03:41:55 done, 182G transferred",
        ),
        text("看了昨晚的日志，rsync 这一步从 02:00 跑到 03:41，传了 182G，平时只传"),
      ],
      "running",
    ),

    // 报名系统调用 webhook 后，Bot 在自己的对话里汇总人数。
    said("c-bot-db-4", "wang", yesterday(16, 20), "给我一个链接，报名表有更新时发来统计。"),
    replied("c-bot-db-4", "bot-db-4", yesterday(16, 20) + 3000, 9, [
      tool("d1", "routine", "报名统计", "", { action: "create", name: "报名统计" }),
      text(
        `把下面的链接填到表单系统的 webhook 设置里，收到报名数据后我会在这里汇总。\n\n${routines[1]!.webhook}`,
      ),
    ]),
    ...fired(
      "fire-d1",
      routineSaid(
        "r-signup",
        "c-bot-db-4",
        today(3, 12),
        "webhook",
        `${routines[1]!.instruction}\n\n表单数据\n\n\`\`\`json\n{"registered":42,"capacity":50}\n\`\`\``,
      ),
      replied("c-bot-db-4", "bot-db-4", today(3, 12, 2), 5, [
        text("读书会已报名 42 人，剩余 8 个名额。"),
      ]),
    ),

    // web-01：离线（PRD C-7）
    said("c-bot-web-10", "zhao", today(8, 40), "帮我校对一下昨天的邀请短信"),
    {
      id: mid(),
      chatId: "c-bot-web-10",
      author: { kind: "bot", id: "bot-web-10" },
      createdAt: today(8, 40) + 1000,
      parts: [{ kind: "notice", text: "工作环境离线，未执行。最后在线：昨天 23:47。" }],
    },

    // 进度提醒触发后，被 @ 的 Bot 各自在群聊里回报（PRD 场景 4）
    ...fired(
      "fire-p0",
      routineSaid("r-patrol", "g-patrol", yesterday(9), "schedule", daily),
      replied("g-patrol", "bot-host-35", yesterday(9) + 30_000, 41, [
        text(zh`小李今天确认场地，${DESIGN_MEMBER.name}周五发布通知。`),
      ]),
      replied("g-patrol", "bot-db-4", yesterday(9) + 35_000, 50, [
        text("已有 36 人报名，待确认场地容量。"),
      ]),
      replied("g-patrol", "bot-fin-30", yesterday(9) + 38_000, 33, [
        text("场地和茶点的预算共 800 元。"),
      ]),
    ),

    ...fired(
      "fire-p1",
      routineSaid("r-patrol", "g-patrol", today(9), "schedule", daily),
      replied("g-patrol", "bot-host-35", today(9, 0, 30), 38, [
        text("场地已定，今天需要确认预算和邀请名单。"),
      ]),
      replied("g-patrol", "bot-db-4", today(9, 0, 35), 52, [
        text("**还剩 8 个名额**，今天需要确认是否开启候补。"),
      ]),
      replied(
        "g-patrol",
        "bot-fin-30",
        today(9, 0, 40),
        64,
        [
          {
            kind: "tool",
            id: "p1",
            tool: "bash",
            target: "ls /shared/quotes",
            state: "error",
            output: "ls: cannot open directory '/shared/quotes': Permission denied",
          },
          text("还没核对场地费用。"),
          { kind: "notice", text: "任务失败：没有权限读取报价单目录 /shared/quotes。" },
        ],
        "failed",
      ),
      {
        id: mid(),
        chatId: "g-patrol",
        author: { kind: "bot", id: "bot-web-10" },
        createdAt: today(9, 0, 1),
        parts: [{ kind: "notice", text: "工作环境离线，未执行。最后在线：昨天 23:47。" }],
      },
    ),
    said("g-patrol", "li", today(9, 12), "@老赵 能把场地报价单发过来吗？"),
    said("g-patrol", "wang", today(9, 15), "@活动策划 和昨天比增加了多少人？"),
    replied("g-patrol", "bot-db-4", today(9, 15, 3), 8, [
      text("昨天报名 36 人，今天 42 人，新增 **6 人**。"),
    ]),

    // 群聊里的 Bot 通过回复共享信息。
    said("g-ops", "li", yesterday(15, 27), "@活动策划 场地和时间都确认了吗？"),
    replied("g-ops", "bot-db-4", yesterday(15, 27) + 2000, 3, [
      text("确认了，周六下午两点，一楼书吧。"),
    ]),
    said("g-ops", "zhao", yesterday(15, 30), "@编辑 按刚才确认的信息起草一条邀请短信。"),
    replied("g-ops", "bot-web-10", yesterday(15, 30) + 4000, 5, [
      text(
        "各位书友，本周六下午两点，我们在一楼书吧举办读书会。欢迎带一本最近喜欢的书，和大家分享。",
      ),
    ]),

    brief,
    summary,
    signup.child,
    budget.child,
    waitlist,
    pending,
    count.child,
    budgetQuestion,
    checkCost,
    request,
    available,
    confirmed,
    {
      ...said(spring, "li", now - 5 * MIN, invite),
      mentions: resolveMentions(invite, bots, members),
      reference: messageReference(confirmed),
    },
    said("g-people", "li", now - 15 * MIN, "周五中午去吃楼下那家面吧。"),
    said("g-people", "zhao", now - 12 * MIN, "好，我十一点半下楼排队。"),
  ];

  const providers: Provider[] = [
    {
      id: "deepseek",
      name: "DeepSeek",
      connected: true,
      source: "apiKey",
      auth: ["apiKey"],
      // deepseek-chat 不支持思考：在设计稿里选它可以看到思考强度的禁用态。
      models: ["deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-flash", "deepseek/deepseek-chat"],
      thinkingModels: ["deepseek/deepseek-v4-pro", "deepseek/deepseek-v4-flash"],
    },
    {
      id: "opencode-go",
      name: "OpenCode Go",
      connected: true,
      source: "apiKey",
      auth: ["apiKey"],
      models: [
        "deepseek-v4.1-flash",
        "claude-haiku-5-5",
        "glm-5.4",
        "minimax-m3",
        "minimax-m4",
        "qwen3.7-plus",
        "qwen3.8-flash",
        "qwen3.8-max",
        "qwen4-max",
      ].map((m) => `opencode-go/${m}`),
      thinkingModels: [
        "opencode-go/deepseek-v4.1-flash",
        "opencode-go/glm-5.4",
        "opencode-go/qwen4-max",
      ],
    },
    {
      id: "opencode",
      name: "OpenCode Zen",
      connected: false,
      auth: ["apiKey"],
      models: ["opencode/claude-sonnet-4-5", "opencode/gpt-5", "opencode/deepseek-v4.1-flash"],
      thinkingModels: ["opencode/gpt-5", "opencode/deepseek-v4.1-flash"],
    },
    {
      id: "anthropic",
      name: "Anthropic",
      connected: false,
      auth: ["oauth", "apiKey"],
      models: ["anthropic/claude-sonnet-4-5", "anthropic/claude-haiku-4-5"],
      thinkingModels: ["anthropic/claude-sonnet-4-5", "anthropic/claude-haiku-4-5"],
    },
    {
      id: "openai",
      name: "OpenAI",
      connected: false,
      auth: ["oauth", "apiKey"],
      models: ["openai/gpt-5", "openai/gpt-5-mini"],
      thinkingModels: ["openai/gpt-5", "openai/gpt-5-mini"],
    },
    {
      id: "github-copilot",
      name: "GitHub Copilot",
      connected: false,
      auth: ["oauth"],
      models: ["github-copilot/gpt-5-mini", "github-copilot/claude-sonnet-4-5"],
      thinkingModels: ["github-copilot/gpt-5-mini", "github-copilot/claude-sonnet-4-5"],
    },
    {
      id: "google",
      name: "Google Gemini",
      connected: false,
      auth: ["apiKey"],
      models: ["google/gemini-2.5-pro", "google/gemini-2.5-flash"],
      thinkingModels: ["google/gemini-2.5-pro", "google/gemini-2.5-flash"],
    },
    {
      id: "openrouter",
      name: "OpenRouter",
      connected: false,
      auth: ["apiKey"],
      models: ["openrouter/auto"],
      thinkingModels: ["openrouter/auto"],
    },
    {
      id: "amazon-bedrock",
      name: "Amazon Bedrock",
      connected: false,
      auth: [],
      models: ["amazon-bedrock/claude-sonnet-4-5"],
      thinkingModels: [],
    },
  ];

  return {
    meId: DESIGN_MEMBER.id,
    members,
    machines,
    bots,
    chats,
    messages: messages.toSorted((a, b) => a.createdAt - b.createdAt),
    routines,
    providers,
    defaultModel: "deepseek/deepseek-v4-pro",
    timezone: "Asia/Shanghai",
    serverUrl: "http://192.168.1.10:3000",
    memory: MEMORY,
    invite: undefined,
    resets: [],
  };
}
