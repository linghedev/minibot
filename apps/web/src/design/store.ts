/**
 * 设计稿的假后端：数据放在内存里，操作直接改它，并模拟 server 和 runner 的行为——
 * Bot 收到消息后一步步执行命令、流式输出文字；插话、工作环境离线、例行任务、在网页里接入模型。
 * 页面通过 `useDesign()` 读数据、调 `actions` 改数据，刷新页面后恢复成 `fixtures.ts` 的初始数据。
 * 接口里由 server 算好的字段（Bot 是否在执行、机器上的任务数和最近一次任务、对话最后一条消息的时间），
 * 这里在每次改动后按消息重新算一遍（`derive`）。
 * 正式页面不用它：那边的数据来自 server。
 */
import {
  messageReference,
  messageText,
  findMentions,
  type GroupMention,
  retryMode,
  type RetryMessageBody,
} from "@minibot/protocol/api";
import { DEFAULT_BOT_THINKING, type Thinking } from "@minibot/protocol";
import { useSyncExternalStore } from "react";
import { type DesignState, seed } from "./fixtures.ts";
import { withMachineFixtures } from "./machine-fixtures.ts";
import { canMoveWorkspace, workspaceProblem, workspaceStatus } from "#lib/bots/workspace.ts";
import { ApiFailure } from "#lib/errors.ts";
import { groupRoster, participates } from "#lib/chats/groups.ts";
import { composerRecipients } from "#components/chat/composer.logic.ts";

import type {
  AuthMethod,
  Author,
  BotAvatarLook,
  Chat,
  ChatImpact,
  CreateChatBody,
  FileRef,
  LoginStep,
  Message,
  Part,
  Routine,
  RunStatus,
  UpdateChatBody,
} from "@minibot/protocol/api";

/** 接入模型的弹窗当前在接入哪个 provider、走到哪一步。 */
type LoginState = { providerId: string; step: LoginStep; via?: AuthMethod | undefined };

type State = DesignState & {
  login: LoginState | undefined;
  removedDeliverables: ReadonlySet<string>;
};

/** 按消息算出接口里由 server 给的那几个字段。 */
function derive(s: State): State {
  const machineOf = new Map(s.bots.map((b) => [b.id, b.machineId]));
  const runningBots = new Set<string>();
  const runningOn = new Map<string, number>();
  const lastRun = new Map<string, { status: RunStatus; at: number }>();
  const last = new Map<string, Message>();
  for (const m of s.messages) {
    last.set(m.chatId, m);
    if (m.author.kind !== "bot" || !m.run) continue;
    const machineId = machineOf.get(m.author.id);
    if (!machineId) continue;
    lastRun.set(machineId, { status: m.run.status, at: m.run.startedAt });
    if (m.run.status !== "running") continue;
    runningBots.add(m.author.id);
    runningOn.set(machineId, (runningOn.get(machineId) ?? 0) + 1);
  }
  return {
    ...s,
    bots: s.bots.map((b) => ({ ...b, running: runningBots.has(b.id) })),
    machines: s.machines.map((m) => ({
      ...m,
      running: runningOn.get(m.id) ?? 0,
      lastRun: lastRun.get(m.id),
    })),
    chats: s.chats.map((c) => {
      const message = last.get(c.id);
      return {
        ...c,
        lastMessageAt: message?.createdAt,
        preview:
          message?.run?.status === "running"
            ? "正在处理"
            : message && messageText(message).slice(0, 100),
        waiting: message?.parts.some((p) => p.kind === "secret" && p.state === "waiting"),
      };
    }),
  };
}

const fixtures = withMachineFixtures(seed());
let state: State = derive({
  ...fixtures,
  chats: fixtures.chats.map((chat) =>
    chat.kind === "group" && chat.id === "g-ops"
      ? { ...chat, memberBotIds: ["bot-db-4", "bot-web-10"], leadBotId: "bot-db-4" }
      : chat,
  ),
  login: undefined,
  removedDeliverables: new Set(),
});
const listeners = new Set<() => void>();
const set = (patch: (s: State) => Partial<State>) => {
  state = derive({ ...state, ...patch(state) });
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** 设计稿的全部数据。任何一处改动后，用它的组件都会重新渲染。 */
export function useDesign() {
  return useSyncExternalStore(subscribe, () => state);
}

let counter = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const patchMessage = (id: string, fn: (m: Message) => Message) =>
  set((s) => ({ messages: s.messages.map((m) => (m.id === id ? fn(m) : m)) }));

// ---- 模拟一次任务 ----

type Step =
  | {
      tool: Extract<Part, { kind: "tool" }>["tool"];
      target: string;
      output: string;
      fail?: boolean;
      /** `routine` 工具成功时 server 填上的动作和名称。 */
      routine?: Extract<Part, { kind: "tool" }>["routine"];
    }
  | { say: string };

const stopped = new Set<string>();

/** 按脚本一步步执行：工具调用先显示「执行中」再出结果，文字一小段一小段地追加。被停止后立刻退出。 */
async function play(
  messageId: string,
  runId: string,
  steps: Step[],
  onDone?: (status: RunStatus) => void,
) {
  for (const step of steps) {
    if (stopped.has(runId)) return;
    if ("say" in step) {
      patchMessage(messageId, (m) => ({ ...m, parts: [...m.parts, { kind: "text", text: "" }] }));
      for (let i = 0; i < step.say.length; i += 3) {
        if (stopped.has(runId)) return;
        const chunk = step.say.slice(i, i + 3);
        patchMessage(messageId, (m) => {
          const parts = [...m.parts];
          const last = parts.at(-1);
          if (last?.kind === "text") parts[parts.length - 1] = { ...last, text: last.text + chunk };
          return { ...m, parts };
        });
        await sleep(35);
      }
    } else {
      const partId = newId("tool");
      patchMessage(messageId, (m) => ({
        ...m,
        parts: [
          ...m.parts,
          { kind: "tool", id: partId, tool: step.tool, target: step.target, state: "running" },
        ],
      }));
      await sleep(900 + Math.random() * 900);
      if (stopped.has(runId)) return;
      patchMessage(messageId, (m) => ({
        ...m,
        parts: m.parts.map((p) =>
          p.kind === "tool" && p.id === partId
            ? {
                ...p,
                state: step.fail ? "error" : "ok",
                output: step.output,
                ...(!step.fail && step.routine && { routine: step.routine }),
              }
            : p,
        ),
      }));
    }
    await sleep(300);
  }
  const failed = steps.some((s) => "fail" in s && s.fail);
  const status: RunStatus = failed ? "failed" : "succeeded";
  patchMessage(messageId, (m) =>
    m.run ? { ...m, run: { ...m.run, status, endedAt: Date.now() } } : m,
  );
  onDone?.(status);
}

/** 根据收到的话挑一段脚本。设计稿里 Bot 只会这几种回答。 */
function scriptFor(text: string, botId: string, chatId: string): Step[] {
  if (/每(个工作日|天|周)|定时/.test(text)) {
    const routine: Routine = {
      id: newId("r"),
      botId,
      name: "工作日待办提醒",
      instruction: "提醒我整理今天的待办。",
      schedule: {
        kind: "cron",
        cron: "0 9 * * 1-5",
        text: "工作日 09:00",
        timezone: state.timezone,
      },
      chatId,
      enabled: true,
      nextAt: Date.now() + 18 * 3600_000,
      count: 0,
    };
    // 模拟 Bot 调用 routine 工具：脚本开始时就把例行任务存进去。
    set((s) => ({ routines: [...s.routines, routine] }));
    return [
      {
        tool: "routine",
        target: routine.name,
        output: "",
        routine: { action: "create", name: routine.name },
      },
      {
        say: `建好了：每个工作日 09:00（${state.timezone}）在这里提醒你整理待办。下次触发是明天 09:00。可以在「例行任务」里停用或立即触发一次。`,
      },
    ];
  }
  if (/磁盘/.test(text))
    return [
      {
        tool: "bash",
        target: "df -h",
        output:
          "Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda2       200G  122G   78G  61% /",
      },
      {
        tool: "bash",
        target: "du -sh /var/* | sort -h | tail -3",
        output: "3.1G\t/var/backups\n5.4G\t/var/www\n5.9G\t/var/log",
      },
      {
        say: "根分区用了 61%，剩 78G，暂时不用处理。最大的是 `/var/log`（5.9G），每周清理在正常运行。",
      },
    ];
  if (text.includes("周会议程"))
    return [
      {
        say: "## 周会议程（30 分钟）\n\n- 5 分钟：回顾上周决定和进度\n- 15 分钟：讨论本周需要决定的问题\n- 10 分钟：确认分工、截止时间和下次检查时间",
      },
    ];
  return [
    { say: "我可以帮你起草通知、整理会议纪要、分析表格，或定期提醒你跟进待办。你想先做哪件事？" },
  ];
}

/**
 * 让一个 Bot 在某个对话里开始一次任务；它已经在这个对话里执行时，这条消息算插话，不另开任务（PRD C-4）。
 * @param fire 由例行任务触发时带上。`fresh` 为真表示这个 Bot 是例行任务的主人：它用全新的会话，
 *   所以不算插话，和它在这个对话里正在执行的任务并发（PRD R-5）
 */
function wake(
  botId: string,
  chatId: string,
  text: string,
  fire?: { id: string; fresh: boolean },
  onDone?: (status: RunStatus) => void,
  request?: Message,
) {
  const bot = state.bots.find((b) => b.id === botId);
  if (!bot) return onDone?.("failed");
  const busy = state.messages.some(
    (m) =>
      !fire?.fresh &&
      !m.run?.independent &&
      !m.fireId &&
      m.chatId === chatId &&
      m.author.kind === "bot" &&
      m.author.id === botId &&
      m.run?.status === "running",
  );
  if (busy) return onDone?.("succeeded");
  const message: Message = {
    id: newId("m"),
    chatId,
    fireId: fire?.id,
    ...(request && { reference: messageReference(request) }),
    author: { kind: "bot", id: botId },
    createdAt: Date.now(),
    parts: [],
  };
  const blocked = workspaceProblem(bot);
  if (blocked) {
    message.parts = [{ kind: "notice", text: blocked }];
    set((s) => ({ messages: [...s.messages, message] }));
    onDone?.("failed");
    return;
  }
  const runId = newId("run");
  message.run = { id: runId, status: "running", startedAt: Date.now() };
  set((s) => ({ messages: [...s.messages, message] }));
  void play(message.id, runId, scriptFor(text, botId, chatId), onDone);
}

/** 例行任务的指令按正文里点名的 Bot 执行。 */
function targets(chatId: string, text: string) {
  const chat = state.chats.find((c) => c.id === chatId);
  if (chat?.kind === "bot") return [chat.botId];
  return findMentions(text, state.bots);
}

function memberTargets(chatId: string, text: string, replyTo?: string, mentions?: GroupMention[]) {
  const chat = state.chats.find((candidate) => candidate.id === chatId);
  if (chat?.kind !== "group") return targets(chatId, text);
  const quoted = state.messages.find(
    (message) => message.chatId === chatId && message.id === replyTo,
  )?.author;
  const { bots } = groupRoster(chat, state.members, state.bots);
  const {
    targets: ids,
    outside,
    issue,
  } = composerRecipients(text, state.bots, {
    botId: undefined,
    leadBotId: chat.leadBotId,
    quotedBotId: quoted?.kind === "bot" ? quoted.id : undefined,
    quotedNonBot: !!quoted && quoted.kind !== "bot",
    mentions,
    members: new Set(bots.map((bot) => bot.id)),
  });
  if (outside) {
    const name = state.bots.find((bot) => bot.id === outside)?.name;
    throw new Error(`Bot「${name}」不在这个群聊里`);
  }
  if (ids.length || issue || mentions?.length || replyTo || !chat.autoReply) return ids;
  // 设计稿不会调用模型。用几条常见的委托演示自动接话和纯聊天。
  const first = bots.find((bot) => workspaceStatus(bot) === "ready");
  return first && /请|帮忙|帮我|查一下|统计|整理|写一/.test(text) ? [first.id] : [];
}

function groupSettings(body: UpdateChatBody, before?: Extract<Chat, { kind: "group" }>) {
  const memberBotIds =
    body.botScope === "all"
      ? undefined
      : body.botScope === "selected"
        ? (body.memberBotIds ?? [])
        : before?.memberBotIds;
  const memberUserIds =
    body.memberUserIds === null ? undefined : (body.memberUserIds ?? before?.memberUserIds);
  const excludedUserIds = body.memberUserIds === undefined ? before?.excludedUserIds : undefined;
  const autoReply = body.autoReply ?? before?.autoReply;
  const leadBotId =
    body.leadBotId === undefined ? before?.leadBotId : (body.leadBotId ?? undefined);
  const existing = new Set(state.bots.map((bot) => bot.id));
  if (memberBotIds?.some((id) => !existing.has(id))) throw new Error("群成员中有不存在的 Bot");
  if (leadBotId && !existing.has(leadBotId)) throw new Error("负责人 Bot 不存在");
  if (leadBotId && memberBotIds && !memberBotIds.includes(leadBotId))
    throw new Error("负责人必须是群成员");
  return { memberBotIds, leadBotId, autoReply, memberUserIds, excludedUserIds };
}

function post(
  chatId: string,
  author: Author,
  text: string,
  fireId?: string,
  replyTo?: string,
  mentions?: GroupMention[],
  files?: FileRef[],
) {
  const original = replyTo && state.messages.find((m) => m.id === replyTo && m.chatId === chatId);
  const message: Message = {
    id: newId("m"),
    chatId,
    fireId,
    author,
    ...(original && { reference: messageReference(original) }),
    ...(mentions && { mentions }),
    ...(files?.length && { attachments: files }),
    createdAt: Date.now(),
    parts: [{ kind: "text", text }],
  };
  set((s) => ({ messages: [...s.messages, message] }));
  return message;
}

// 打开设计稿时「备份助手」正在执行，几秒后接着把话说完。
void (() => {
  const running = state.messages.find((m) => m.run?.status === "running");
  if (running?.run)
    void play(running.id, running.run.id, [
      { say: " 40G 左右。多出来的是 `/srv/share/video` 新增的 140G 视频文件。" },
      { tool: "bash", target: "du -sh /srv/share/video", output: "140G\t/srv/share/video" },
      { say: "要不要把 `video` 目录从每晚备份里排除，改成每周备份一次？" },
    ]);
})();

// ---- 接入模型 ----

function loginSteps(providerId: string, via: AuthMethod): LoginStep {
  const p = state.providers.find((x) => x.id === providerId)!;
  if (via === "apiKey")
    return { kind: "prompt", message: `${p.name} 的 API key`, secret: true, placeholder: "sk-…" };
  if (providerId === "github-copilot")
    return { kind: "device-code", url: "https://github.com/login/device", code: "7F3K-Q2MD" };
  return {
    kind: "open-url",
    message: `在浏览器里打开下面的地址，用你的 ${p.name} 账号授权。`,
    url: `https://auth.example.com/${providerId}/authorize?client_id=pi&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fcallback`,
    pasteBack: providerId === "anthropic",
  };
}

// 设备码和不需要粘贴地址的授权：server 自己等到授权完成，这里用定时器模拟。没等到就关了弹窗则什么都不做。
function autoFinish(providerId: string, step: LoginStep) {
  if (step.kind !== "device-code" && !(step.kind === "open-url" && !step.pasteBack)) return;
  setTimeout(() => {
    if (state.login?.step === step) void finishLogin(providerId);
  }, 4000);
}

async function finishLogin(providerId: string) {
  const pending: LoginState = { ...state.login!, step: { kind: "waiting", message: "正在接入…" } };
  set(() => ({ login: pending }));
  await sleep(1200);
  if (state.login !== pending) return;
  const p = state.providers.find((x) => x.id === providerId)!;
  set((s) => ({
    providers: s.providers.map((x) =>
      x.id === providerId ? { ...x, connected: true, source: pending.via! } : x,
    ),
    login: {
      providerId,
      step: { kind: "done", message: `已接入 ${p.name}，可以选用它的 ${p.models.length} 个模型。` },
    },
  }));
}

// 假的加入密钥的一段：4 个大写字母或数字。

/** 设计稿里能做的全部操作，和将来调 server 接口一一对应。 */
export const actions = {
  /** 在对话里发一条消息，并唤醒该回答的 Bot。 */
  send(
    chatId: string,
    text: string,
    replyTo?: string,
    mentions?: GroupMention[],
    memberId = state.meId,
    files?: FileRef[],
  ) {
    const chat = state.chats.find((candidate) => candidate.id === chatId);
    if (!chat || !participates(chat, memberId)) throw new Error("请先加入群聊");
    const recipients = memberTargets(chatId, text, replyTo, mentions);
    const blocked = state.bots.find(
      (bot) => recipients.includes(bot.id) && workspaceStatus(bot) !== "ready",
    );
    if (chat.kind === "bot" && blocked)
      throw new ApiFailure(409, workspaceProblem(blocked) ?? "工作环境暂不可用");
    const request = post(
      chatId,
      { kind: "member", id: memberId },
      text,
      undefined,
      replyTo,
      mentions,
      files,
    );
    for (const botId of recipients) wake(botId, chatId, text, undefined, undefined, request);
  },
  stopRun(id: string) {
    const message = state.messages.find((item) => item.run?.id === id);
    if (!message?.run || (message.run.status !== "running" && message.run.status !== "lost"))
      return;
    stopped.add(id);
    const run = { ...message.run, status: "cancelled" as const, endedAt: Date.now() };
    patchMessage(message.id, (m) => ({ ...m, run }));
  },
  async retry({ id, body }: { id: string; body: RetryMessageBody }) {
    await sleep(400);
    const reply = state.messages.find((m) => m.id === id);
    if (
      !reply ||
      reply.author.kind !== "bot" ||
      (reply.run?.id ?? null) !== body.runId ||
      retryMode(reply, state.meId) !== "retry"
    )
      throw new Error("这条回复不能重试");
    const original = state.messages.find((m) => m.id === reply.reference?.id);
    if (!original) throw new Error("找不到原请求");
    const runId = newId("run");
    patchMessage(id, (m) => ({
      ...m,
      run: { id: runId, status: "running", startedAt: Date.now() },
      parts: m.parts.filter((p) => p.kind === "tool"),
    }));
    const text = messageText(original);
    const steps = text.includes("读书会通知")
      ? [
          {
            say: "下周我们将举办读书会，欢迎大家带一本喜欢的书来，和同事们聊聊最打动你的段落。时间和地点周五公布。",
          },
        ]
      : scriptFor(text, reply.author.id, reply.chatId);
    void play(id, runId, steps);
  },
  /** 离线样例会在成员检查状态时恢复，保留草稿等成员发送。 */
  async refreshWorkspace(botIds: readonly string[]) {
    await sleep(300);
    const affected = state.bots.filter(
      (b) => botIds.includes(b.id) && workspaceStatus(b) === "offline",
    );
    const ids = new Set(affected.map((b) => b.machineId));
    if (!ids.size) return;
    set((s) => ({
      machines: s.machines.map((m) =>
        ids.has(m.id) ? { ...m, online: true, lastSeenAt: Date.now() } : m,
      ),
      bots: s.bots.map((b) =>
        ids.has(b.machineId) && workspaceStatus(b) === "offline"
          ? { ...b, workspace: { id: b.workspace?.id ?? b.id, status: "ready" } }
          : b,
      ),
    }));
  },
  createBot(draft: {
    name: string;
    prompt: string;
    model: string | undefined;
    avatar: BotAvatarLook;
  }) {
    const id = newId("bot");
    const chatId = `c-${id}`;
    const host = state.machines.find((m) => m.isHost && m.workspace === true);
    set((s) => ({
      bots: [
        ...s.bots,
        {
          id,
          chatId,
          thinking: DEFAULT_BOT_THINKING,
          memory: "",
          running: false,
          ...draft,
          machineId: host?.id,
          workspace: { id, status: host?.online ? "ready" : host ? "offline" : "unavailable" },
        },
      ],
      chats: [...s.chats, { id: chatId, kind: "bot", botId: id, unread: false }],
    }));
    return id;
  },
  updateBot(
    botId: string,
    draft: { name: string; prompt: string; model: string | undefined; thinking: Thinking },
  ) {
    set((s) => ({ bots: s.bots.map((b) => (b.id === botId ? { ...b, ...draft } : b)) }));
  },
  // 启用或更换工作环境在对话里留一行事件。
  moveBot(botId: string, machineId: string) {
    set((s) => {
      const bot = s.bots.find((b) => b.id === botId);
      const machine = s.machines.find((m) => m.id === machineId);
      if (!bot || !canMoveWorkspace(bot, machine)) {
        throw new ApiFailure(409, "当前不能更换工作环境");
      }
      const line: Message = {
        id: newId("m"),
        chatId: bot.chatId,
        author: { kind: "bot", id: botId },
        createdAt: Date.now(),
        parts: [{ kind: "machine-changed", memberId: s.meId, machine: machine.name }],
      };
      return {
        bots: s.bots.map((b) =>
          b.id === botId
            ? { ...b, machineId, workspace: { id: b.workspace?.id ?? b.id, status: "ready" } }
            : b,
        ),
        messages: [...s.messages, line],
      };
    });
  },
  deleteDeliverable(id: string) {
    set((s) => ({ removedDeliverables: new Set([...s.removedDeliverables, id]) }));
  },
  deleteBot(botId: string) {
    set((s) => ({
      bots: s.bots.filter((b) => b.id !== botId),
      chats: s.chats.flatMap<Chat>((chat) =>
        chat.kind === "bot"
          ? chat.botId === botId
            ? []
            : [chat]
          : [
              {
                ...chat,
                memberBotIds: chat.memberBotIds?.filter((id) => id !== botId),
                leadBotId: chat.leadBotId === botId ? undefined : chat.leadBotId,
              },
            ],
      ),
      routines: s.routines.filter((r) => r.botId !== botId),
    }));
  },
  renameMachine(machineId: string, name: string) {
    set((s) => ({ machines: s.machines.map((m) => (m.id === machineId ? { ...m, name } : m)) }));
  },
  // 原环境移除后保留 Bot，由成员确认新的工作环境。
  removeMachine(machineId: string) {
    set((s) => ({
      machines: s.machines.filter((m) => m.id !== machineId),
      bots: s.bots.map((b) => {
        if (b.machineId !== machineId) return b;
        const { machineId: _gone, ...rest } = b;
        return { ...rest, workspace: { id: b.workspace?.id ?? b.id, status: "confirm" } };
      }),
    }));
  },
  async createChat(body: CreateChatBody) {
    await sleep(250);
    const id = newId("g");
    const settings = groupSettings(body);
    set((s) => ({
      chats: [...s.chats, { id, kind: "group", name: body.name, unread: false, ...settings }],
    }));
    return id;
  },
  async updateChat(chatId: string, body: UpdateChatBody) {
    await sleep(250);
    const chat = state.chats.find((candidate) => candidate.id === chatId);
    if (chat?.kind !== "group") throw new Error("没有这个群聊");
    const settings = groupSettings(body, chat);
    const next = { ...chat, name: body.name ?? chat.name, ...settings };
    for (const message of state.messages) {
      if (
        message.chatId === chatId &&
        message.author.kind === "bot" &&
        message.run &&
        next.memberBotIds &&
        !next.memberBotIds.includes(message.author.id)
      )
        actions.stopRun(message.run.id);
    }
    set((s) => ({
      chats: s.chats.map((candidate) => (candidate.id === chatId ? next : candidate)),
    }));
  },
  async membership(chatId: string, meId: string, joined: boolean) {
    await sleep(150);
    set((s) => ({
      chats: s.chats.map((chat) => {
        if (chat.kind !== "group" || chat.id !== chatId || participates(chat, meId) === joined)
          return chat;
        if (chat.memberUserIds)
          return {
            ...chat,
            unread: false,
            memberUserIds: joined
              ? [...chat.memberUserIds, meId]
              : chat.memberUserIds.filter((id) => id !== meId),
          };
        const excluded = chat.excludedUserIds ?? [];
        return {
          ...chat,
          unread: false,
          excludedUserIds: joined ? excluded.filter((id) => id !== meId) : [...excluded, meId],
        };
      }),
    }));
  },
  setRoutineEnabled(routineId: string, enabled: boolean) {
    set((s) => ({ routines: s.routines.map((r) => (r.id === routineId ? { ...r, enabled } : r)) }));
  },
  deleteRoutine(routineId: string) {
    set((s) => ({ routines: s.routines.filter((r) => r.id !== routineId) }));
  },
  /** 立即触发一次：在目标对话里发出指令，唤醒这个 Bot（以及指令里 @ 到的 Bot）。 */
  triggerRoutine(routineId: string) {
    const r = state.routines.find((x) => x.id === routineId);
    if (!r) return;
    const bot = state.bots.find((b) => b.id === r.botId);
    const problem = bot && workspaceProblem(bot);
    if (problem) throw new ApiFailure(409, problem);
    const fireId = newId("fire");
    post(
      r.chatId,
      { kind: "routine", id: r.id, botId: r.botId, name: r.name, via: "manual" },
      r.instruction,
      fireId,
    );
    set((s) => ({
      routines: s.routines.map((x) =>
        x.id === routineId
          ? { ...x, lastAt: Date.now(), lastStatus: "running", count: x.count + 1 }
          : x,
      ),
    }));
    // 发到群聊时，指令里 @ 到的 Bot 来回复；没有 @ 任何 Bot 时由例行任务的主人回复。
    const mentioned = targets(r.chatId, r.instruction);
    const ids = mentioned.length ? mentioned : [r.botId];
    // 所有被唤醒的 Bot 都做完后才写「上次的结果」，有一个失败就算失败。
    let left = ids.length;
    let result: RunStatus = "succeeded";
    const done = (status: RunStatus) => {
      if (status === "failed") result = "failed";
      if (--left > 0) return;
      set((s) => ({
        routines: s.routines.map((x) => (x.id === routineId ? { ...x, lastStatus: result } : x)),
      }));
    };
    for (const botId of ids)
      wake(botId, r.chatId, r.instruction, { id: fireId, fresh: botId === r.botId }, done);
  },
  setDefaultModel(defaultModel: string) {
    set(() => ({ defaultModel }));
  },
  setTimezone(timezone: string) {
    set(() => ({ timezone }));
  },
  /** 改自己的密码。现在的密码填 wrongpass 时模拟 server 拒绝。 */
  async changePassword(body: { current: string; password: string }) {
    await sleep(400);
    if (body.current === "wrongpass") throw new Error("现在的密码不对，请重新输入");
  },
  /** 给别的成员生成一条重置链接，之前给这个成员生成的不再显示（server 上已作废）。 */
  async createReset(memberId: string) {
    await sleep(300);
    const link = `${state.serverUrl}/reset/${Math.random().toString(36).slice(2, 12)}`;
    set((s) => ({
      resets: [
        ...s.resets.filter((r) => r.memberId !== memberId),
        { memberId, link, expiresAt: Date.now() + 24 * 3600_000 },
      ],
    }));
  },
  /** 移除一个成员：他说过的话留着，按查不到的成员显示成「已离开的成员」。 */
  async removeMember(memberId: string) {
    await sleep(400);
    set((s) => ({
      members: s.members.filter((m) => m.id !== memberId),
      resets: s.resets.filter((r) => r.memberId !== memberId),
    }));
  },
  /** 删除一个群聊会一起删掉什么，和 server 的 `GET /api/chats/:id/impact` 一样。 */
  chatImpact(chatId: string): ChatImpact {
    return {
      messages: state.messages.filter((m) => m.chatId === chatId).length,
      routines: state.routines
        .filter((r) => r.chatId === chatId)
        .map((r) => ({ id: r.id, name: r.name, botId: r.botId })),
    };
  },
  /** 删除一个群聊，连同消息和发到这里的例行任务；正在执行的任务先停止。 */
  async deleteChat(chatId: string) {
    await sleep(500);
    for (const m of state.messages)
      if (m.chatId === chatId && m.run?.status === "running") stopped.add(m.run.id);
    set((s) => ({
      chats: s.chats.filter((c) => c.id !== chatId),
      messages: s.messages.filter((m) => m.chatId !== chatId),
      routines: s.routines.filter((r) => r.chatId !== chatId),
    }));
  },
  createInvite() {
    set((s) => ({
      invite: {
        link: `${s.serverUrl}/invite/${Math.random().toString(36).slice(2, 12)}`,
        expiresAt: Date.now() + 7 * 24 * 3600_000,
      },
    }));
  },
  disconnect(providerId: string) {
    set((s) => {
      const providers = s.providers.map((p) => {
        if (p.id !== providerId) return p;
        const { source: _source, ...rest } = p;
        return { ...rest, connected: false };
      });
      return {
        providers,
        defaultModel: s.defaultModel?.startsWith(`${providerId}/`) ? undefined : s.defaultModel,
      };
    });
  },
  /** 打开接入弹窗。只有一种接入方式时直接进入那种方式的第一步。 */
  connect(providerId: string) {
    const p = state.providers.find((x) => x.id === providerId)!;
    const step: LoginStep =
      p.auth.length > 1
        ? {
            kind: "choose",
            options: [
              {
                id: "oauth",
                label: "用账号登录",
                hint: `用 ${p.name} 的订阅账号授权，不需要 API key`,
              },
              { id: "apiKey", label: "填 API key", hint: "按用量付费的 key" },
            ],
          }
        : loginSteps(providerId, p.auth[0]!);
    set(() => ({ login: { providerId, step, via: p.auth.length > 1 ? undefined : p.auth[0] } }));
    autoFinish(providerId, step);
  },
  /** 回答接入弹窗当前这一步。API key 填 `wrong` 可以看到出错的样子。 */
  answer(value: string) {
    const login = state.login;
    if (!login) return;
    const { providerId, step } = login;
    if (step.kind === "choose") {
      const via = value as AuthMethod;
      const next = loginSteps(providerId, via);
      set(() => ({ login: { providerId, via, step: next } }));
      autoFinish(providerId, next);
      return;
    }
    if (step.kind === "prompt" && value === "wrong") {
      set(() => ({
        login: {
          ...login,
          step: {
            kind: "error",
            message: "API key 不对：provider 返回 401（未授权）。检查后重试。",
          },
        },
      }));
      return;
    }
    void finishLogin(providerId);
  },
  /** 出错后重试：用上一次的接入方式重新发起；还没选过方式的回到第一步。 */
  retryLogin() {
    const login = state.login;
    if (!login) return;
    if (!login.via) return actions.connect(login.providerId);
    const next = loginSteps(login.providerId, login.via);
    set(() => ({ login: { ...login, step: next } }));
    autoFinish(login.providerId, next);
  },
  closeLogin() {
    set(() => ({ login: undefined }));
  },
};
