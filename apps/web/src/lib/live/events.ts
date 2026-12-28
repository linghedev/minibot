/**
 * `/ws` 上收到的事件怎么改请求缓存。这里只有纯函数，缓存键取自各领域的 `queries.ts`：连接和重连在 `socket.ts`，
 * 把两者接到 TanStack Query 上在 `live.ts`。每种事件的含义见 `@minibot/protocol/api` 里 `ServerEvent` 的注释。
 *
 * 两种改法：事件里带了完整的新值就直接改缓存（机器上下线、对话里的消息）；只说「某类数据变了」的就作废对应的缓存，
 * 正在显示它的页面会重新取一遍。
 *
 * 对话里的消息只改已经取过的对话：没取过的不凭空造一份不完整的列表，打开时自然会取。
 * 手里的消息缺了中间的事件（例如断线期间）时，作废这个对话的消息，整份重新取。
 *
 * 未读（D3）的三处改法（`read`、新消息、任务结束）在 `lib/chats/reads.ts`。
 */
import { messageText } from "@minibot/protocol/api";
import type {
  Bot,
  ChangedResource,
  Chat,
  DeviceRequest,
  Machine,
  Message,
  ServerEvent,
} from "@minibot/protocol/api";
import { announcementQueries } from "#lib/announcements/queries.ts";
import { approvalQueries } from "#lib/approvals/queries.ts";
import { oncallQueries } from "#lib/oncall/queries.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { roleQueries } from "#lib/roles/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { connectionQueries } from "#lib/connections/queries.ts";
import { deviceQueries } from "#lib/devices/queries.ts";
import { fileQueries } from "#lib/files/queries.ts";
import { retroQueries } from "#lib/retros/queries.ts";
import { standupQueries } from "#lib/standups/queries.ts";
import { machineQueries } from "#lib/machines/queries.ts";
import { sprintQueries } from "#lib/sprints/queries.ts";
import { kanbanTodoQueries } from "#lib/kanbanTodos/queries.ts";
import { routineQueries } from "#lib/routines/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { blockerQueries } from "#lib/blockers/queries.ts";
import { skillQueries } from "#lib/skills/queries.ts";
import { knowledgeQueries } from "#lib/knowledge/queries.ts";
import { bookmarkQueries } from "#lib/bookmarks/queries.ts";
import { goalQueries } from "#lib/goals/queries.ts";
import { tableQueries } from "#lib/tables/queries.ts";
import { tagLibrary } from "#lib/tags/queries.ts";
import { bugQueries } from "#lib/bugs/queries.ts";
import { incidentQueries } from "#lib/incidents/queries.ts";
import { milestoneQueries } from "#lib/milestones/queries.ts";
import { requestList } from "#lib/requests/queries.ts";
import { snippetQueries } from "#lib/snippets/queries.ts";
import { nudgeQueries } from "#lib/nudges/queries.ts";
import { agendaQueries } from "#lib/agendas/queries.ts";
import { timeLogQueries } from "#lib/time-logs/queries.ts";
import { cannedRepliesQuery } from "#lib/canned-replies/queries.ts";
import { todoQueries } from "#lib/todos/queries.ts";
import { teamMemoryQueries } from "#lib/team-memory/queries.ts";
import { applyRead, markRunEnded, markUnread } from "#lib/chats/reads.ts";
import {
  appendDelta,
  reviseMessage,
  insertMessage,
  type MessagePages,
  type PartsChange,
  replacePart,
  withReaction,
  updateMessage,
} from "#lib/chats/messages.ts";

/**
 * 改缓存要用到的两个操作，TanStack Query 的 `QueryClient` 满足它。单独写出来是为了测试时不用真的建一个。
 */
export type EventCache = {
  /** 改一个键下的数据；这个键还没有数据时 `update` 收到 `undefined`，返回 `undefined` 表示不改。 */
  setQueryData<T>(key: readonly unknown[], update: (old: T | undefined) => T | undefined): unknown;
  /**
   * 作废缓存：给了 `queryKey` 就只作废这个键，给了 `predicate` 就作废它返回真的那些。
   * `cancelRefetch` 为假时，正在取的不打断重来。
   */
  invalidateQueries(
    filters: {
      queryKey?: readonly unknown[];
      predicate?: (query: { state: { dataUpdatedAt: number } }) => boolean;
    },
    options?: { cancelRefetch?: boolean },
  ): unknown;
};

const EVENT_TYPES: ReadonlySet<string> = new Set<ServerEvent["type"]>([
  "message.updated",
  "reaction",
  "message",
  "message.revised",
  "device.request",
  "doc.changed",
  "part.delta",
  "part",
  "run",
  "machine",
  "changed",
  "login",
  "read",
  "receipts",
]);

/**
 * 把一条 WebSocket 消息解析成事件。
 * @returns 不是 JSON、或者 `type` 不是认识的事件时返回 `undefined`（server 比网页新时可能多出没见过的事件，忽略它）
 */
export function parseEvent(data: unknown): ServerEvent | undefined {
  if (typeof data !== "string") return undefined;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    // 不是 JSON 的消息不是 server 按约定发的，忽略。
    return undefined;
  }
  if (typeof value !== "object" || value === null || !("type" in value)) return undefined;
  return typeof value.type === "string" && EVENT_TYPES.has(value.type)
    ? (value as ServerEvent)
    : undefined;
}

// `changed` 事件里每种资源要作废的缓存。成果、技能作废的是前缀：每个 Bot 的成果、文件占用、技能的详情和文件跟着一起作废。
const CHANGED_KEYS: Record<ChangedResource, readonly unknown[]> = {
  oncall: oncallQueries.list().queryKey,
  kanbanTodos: kanbanTodoQueries.list().queryKey,
  devices: deviceQueries.all(),
  sprints: sprintQueries.list().queryKey,
  retros: retroQueries.list().queryKey,
  standups: standupQueries.all(),
  machines: machineQueries.list().queryKey,
  roles: roleQueries.list().queryKey,
  roleHandoffs: roleQueries.pending().queryKey,
  bots: botQueries.list().queryKey,
  projects: ["projects"],
  chats: chatQueries.list().queryKey,
  approvals: approvalQueries.all(),
  nudges: nudgeQueries.all(),
  members: accountQueries.members().queryKey,
  settings: settingsQueries.settings().queryKey,
  knowledge: knowledgeQueries.list().queryKey,
  bookmarks: bookmarkQueries.list().queryKey,
  announcements: announcementQueries.list().queryKey,
  goals: goalQueries.list().queryKey,
  tables: tableQueries.list().queryKey,
  tags: tagLibrary.queryKey,
  incidents: incidentQueries.list().queryKey,
  milestones: milestoneQueries.list().queryKey,
  requests: requestList.queryKey,
  snippets: snippetQueries.list().queryKey,
  agendas: agendaQueries.list().queryKey,
  "time-logs": timeLogQueries.list().queryKey,
  "canned-replies": cannedRepliesQuery.queryKey,
  todos: todoQueries.list().queryKey,
  memory: teamMemoryQueries.memory().queryKey,
  bugs: bugQueries.list().queryKey,
  providers: settingsQueries.providers().queryKey,
  deliverables: fileQueries.allDeliverables(),
  blockers: blockerQueries.list().queryKey,
  skills: skillQueries.all(),
  connections: connectionQueries.list().queryKey,
};

function changedKey(event: Extract<ServerEvent, { type: "changed" }>): readonly unknown[] {
  if (event.resource === "pins") return chatQueries.pins(event.chatId).queryKey;
  return event.resource === "routines"
    ? routineQueries.list(event.botId).queryKey
    : CHANGED_KEYS[event.resource];
}

/** 对话里的消息相关的事件（`message`、`part.delta`、`part`、`run`）属于哪个对话；别的事件返回 `undefined`。 */
export function chatOfEvent(event: ServerEvent): string | undefined {
  switch (event.type) {
    case "message.revised":
    case "message.updated":
    case "message":
      return event.message.chatId;
    case "reaction":
    case "part.delta":
    case "part":
    case "run":
      return event.chatId;
    default:
      return undefined;
  }
}

// 手里的消息跟不上事件了：重新取这个对话。增量一秒几十条，正在取的不打断，否则一直重来、永远取不完。
function resync(cache: EventCache, chatId: string) {
  cache.invalidateQueries(
    { queryKey: chatQueries.messages(chatId).queryKey },
    { cancelRefetch: false },
  );
}

function patchMessage(
  cache: EventCache,
  chatId: string,
  messageId: string,
  update: (message: Message) => Message,
) {
  let missing = false;
  cache.setQueryData<MessagePages>(chatQueries.messages(chatId).queryKey, (data) => {
    if (!data) return undefined;
    const next = updateMessage(data, messageId, update);
    missing = next === undefined;
    return next;
  });
  // 消息在任务开始时就建好并先发 `message`，手里没有它说明漏了那条事件。
  if (missing) resync(cache, chatId);
}

function patchParts(
  cache: EventCache,
  event: { chatId: string; messageId: string },
  change: (message: Message) => PartsChange,
) {
  let stale = false;
  patchMessage(cache, event.chatId, event.messageId, (m) => {
    const result = change(m);
    if (result.kind === "stale") stale = true;
    return result.kind === "ok" ? { ...m, parts: result.parts } : m;
  });
  if (stale) resync(cache, event.chatId);
}

function onMessage(cache: EventCache, message: Message) {
  let outsideList = false;
  cache.setQueryData<MessagePages>(
    chatQueries.messages(message.chatId).queryKey,
    (data) => data && insertMessage(data, message),
  );
  cache.setQueryData<Chat[]>(chatQueries.list().queryKey, (chats) => {
    outsideList = !!chats && !chats.some((chat) => chat.id === message.chatId);
    if (outsideList) return chats;
    return chats?.map((c) =>
      c.id === message.chatId && (c.lastMessageAt ?? 0) < message.createdAt
        ? {
            ...c,
            lastMessageAt: message.createdAt,
            preview:
              message.run?.status === "running" ? "正在处理" : messageText(message).slice(0, 100),
            waiting: message.parts.some((p) => p.kind === "secret" && p.state === "waiting"),
          }
        : c,
    );
  });
  if (outsideList) cache.invalidateQueries({ queryKey: ["chats", "branches"] });
  // Bot 的回复在任务开始时发出：这个 Bot 从现在起在执行。
  const author = message.author;
  if (author.kind === "bot" && message.run?.status === "running")
    cache.setQueryData<Bot[]>(botQueries.list().queryKey, (bots) =>
      bots?.map((b) => (b.id === author.id && !b.running ? { ...b, running: true } : b)),
    );
}

function setRun(m: Message, { run, retry }: Extract<ServerEvent, { type: "run" }>): Message {
  const old = m.run;
  // 翻页后会重放事件。只有还停留在上一次任务的缓存需要清掉旧正文，保留已经收到的新输出。
  if (retry)
    return (old?.id ?? null) === retry.previousRunId ? { ...m, run, parts: retry.parts } : m;
  if (old && old.id !== run.id) return m;
  return old?.status === run.status && old.endedAt === run.endedAt && old.retryAt === run.retryAt
    ? m
    : { ...m, run };
}

/** 发布报告已经冻结，只有归档、恢复、删除和停用组件时需要重新核对。 */
export function docKey(event: Extract<ServerEvent, { type: "doc.changed" }>) {
  if (event.docId === "*") return ["docs", "read"];
  return event.allVersions ? ["docs", "read", event.docId] : ["docs", "read", event.docId, "live"];
}

/**
 * 按一条事件改缓存。`login` 的每一步由接入模型的弹窗自己处理（`lib/settings/use-model-login.ts`），这里只管它完成后要重新取的数据。
 * @param replay 翻页后重放消息时只修复消息缓存，未读已在接收事件时计数。
 */
export function applyEvent(
  cache: EventCache,
  event: ServerEvent,
  memberId?: string,
  replay = false,
): void {
  switch (event.type) {
    case "reaction":
      cache.setQueryData<MessagePages>(
        chatQueries.messages(event.chatId).queryKey,
        (data) => data && updateMessage(data, event.messageId, (m) => withReaction(m, event)),
      );
      return;
    case "device.request": {
      if (!memberId) return;
      const queryKey = deviceQueries.requests(memberId).queryKey;
      if (event.status !== "waiting")
        cache.setQueryData<DeviceRequest[]>(queryKey, (requests) =>
          requests?.filter(({ id }) => id !== event.id),
        );
      cache.invalidateQueries({ queryKey });
      return;
    }
    case "doc.changed":
      cache.invalidateQueries({ queryKey: fileQueries.artifacts().queryKey });
      cache.invalidateQueries({
        queryKey: docKey(event),
      });
      return;
    case "machine": {
      let known = false;
      cache.setQueryData<Machine[]>(machineQueries.list().queryKey, (machines) =>
        machines?.map((m) => {
          if (m.id !== event.machineId) return m;
          known = true;
          return { ...m, online: event.online, lastSeenAt: event.lastSeenAt };
        }),
      );
      // 新加入或重连时重取，runner 可能换过版本、技能或扩展。
      if (!known || event.online)
        cache.invalidateQueries({ queryKey: machineQueries.list().queryKey });
      return;
    }
    case "receipts":
      cache.invalidateQueries({ queryKey: ["receipts", event.chatId] });
      return;
    case "changed": {
      if (memberId && ["chats", "bots", "members", "skills"].includes(event.resource))
        cache.invalidateQueries({ queryKey: chatQueries.inbox(memberId).queryKey });
      if (event.resource === "members") cache.invalidateQueries({ queryKey: ["receipts"] });
      const queryKey = changedKey(event);
      if (queryKey) cache.invalidateQueries({ queryKey });
      if (event.resource === "chats" || event.resource === "bots")
        cache.invalidateQueries({ queryKey: bookmarkQueries.list().queryKey });
      if (event.resource === "members")
        cache.invalidateQueries({ queryKey: announcementQueries.list().queryKey });
      if (event.resource === "members")
        cache.invalidateQueries({ queryKey: goalQueries.list().queryKey });
      if (event.resource === "members" || event.resource === "bots")
        cache.invalidateQueries({ queryKey: roleQueries.list().queryKey });
      if (event.resource === "members")
        cache.invalidateQueries({ queryKey: roleQueries.pending().queryKey });
      // 对话删除后，审批记录保留，原消息链接随之失效。
      if (event.resource === "chats") cache.invalidateQueries({ queryKey: approvalQueries.all() });
      // 删除对话或成员会清空阻塞上的来源或跟进人。
      if (event.resource === "chats" || event.resource === "members")
        cache.invalidateQueries({ queryKey: blockerQueries.list().queryKey });
      if (event.resource === "members" || event.resource === "chats")
        cache.invalidateQueries({ queryKey: bugQueries.list().queryKey });
      if (event.resource === "members")
        cache.invalidateQueries({ queryKey: milestoneQueries.list().queryKey });
      if (event.resource === "members" || event.resource === "settings")
        cache.invalidateQueries({ queryKey: oncallQueries.list().queryKey });
      // 删除对话会清除片段上的来源链接。
      if (event.resource === "chats")
        cache.invalidateQueries({ queryKey: snippetQueries.list().queryKey });
      if (event.resource === "settings")
        cache.invalidateQueries({ queryKey: standupQueries.all() });
      if (memberId && (event.resource === "members" || event.resource === "bots"))
        cache.invalidateQueries({ queryKey: nudgeQueries.list(memberId).queryKey });
      if (event.resource === "todos")
        cache.invalidateQueries({ queryKey: kanbanTodoQueries.list().queryKey });
      if (event.resource === "members" || event.resource === "kanbanTodos")
        cache.invalidateQueries({ queryKey: todoQueries.list().queryKey });
      if (event.resource === "devices") cache.invalidateQueries({ queryKey: routineQueries.all() });
      if (
        memberId &&
        ["members", "chats", "bots", "settings", "providers", "routines"].includes(event.resource)
      )
        cache.invalidateQueries({ queryKey: deviceQueries.scope(memberId) });
      return;
    }
    case "run":
      // 事件里只有这一次任务：恢复成执行中时这个 Bot 一定在执行，可以直接标上；结束时它可能还有别的任务在执行
      // （例行任务和对话并发，PRD R-5），所以重新取。机器的「正在执行」和「最近任务」也跟着任务变。
      if (event.run.status === "running")
        cache.setQueryData<Bot[]>(botQueries.list().queryKey, (bots) =>
          bots?.map((b) => (b.id === event.botId ? { ...b, running: true } : b)),
        );
      else cache.invalidateQueries({ queryKey: botQueries.list().queryKey });
      cache.invalidateQueries({ queryKey: machineQueries.list().queryKey });
      if (event.retry || event.run.endedAt !== undefined)
        cache.invalidateQueries({ queryKey: chatQueries.list().queryKey });
      if (memberId && event.run.endedAt !== undefined)
        cache.invalidateQueries({ queryKey: chatQueries.inbox(memberId).queryKey });
      if (!replay) markRunEnded(cache, event);
      patchMessage(cache, event.chatId, event.messageId, (m) => setRun(m, event));
      return;
    case "login":
      // 接入成功后可选的模型变了；默认模型由用户接着选，设置也可能被 server 改过。
      if (event.step.kind === "done") {
        cache.invalidateQueries({ queryKey: settingsQueries.providers().queryKey });
        cache.invalidateQueries({ queryKey: settingsQueries.settings().queryKey });
      }
      return;
    case "message.revised":
      cache.setQueryData<MessagePages>(
        chatQueries.messages(event.message.chatId).queryKey,
        (data) => data && reviseMessage(data, event.message),
      );
      cache.invalidateQueries({ queryKey: chatQueries.list().queryKey });
      cache.invalidateQueries({ queryKey: ["messageSearch"] });
      return;
    case "message":
      if (event.message.attachments?.length)
        cache.invalidateQueries({ queryKey: fileQueries.artifacts().queryKey });
      if (memberId && messageText(event.message).includes("@"))
        cache.invalidateQueries({ queryKey: chatQueries.inbox(memberId).queryKey });
      if (!replay) markUnread(cache, event.message);
      onMessage(cache, event.message);
      return;
    case "message.updated":
      cache.setQueryData<MessagePages>(
        chatQueries.messages(event.message.chatId).queryKey,
        (data) => data && reviseMessage(data, event.message),
      );
      cache.invalidateQueries({ queryKey: chatQueries.list().queryKey });
      cache.invalidateQueries({ queryKey: chatQueries.allSearches() });
      return;
    case "part.delta":
      patchParts(cache, event, (m) => appendDelta(m.parts, event.index, event.text));
      return;
    case "part":
      if (memberId && event.part.kind === "tool" && event.part.draft?.memberId === memberId)
        cache.invalidateQueries({ queryKey: chatQueries.inbox(memberId).queryKey });
      if (event.part.kind === "secret" && event.part.state !== "waiting")
        cache.invalidateQueries({ queryKey: chatQueries.list().queryKey });
      patchParts(cache, event, (m) => replacePart(m.parts, event.index, event.part));
      return;
    case "read":
      applyRead(cache, event);
      return;
  }
}

/**
 * 连上（含断线后重连）之后调用：事件只管连上之后发生的事，所以把手里已有的数据全部作废、重新取一遍。
 * 还在第一次请求途中的不用管，它们取回来的就是新的。
 */
export function refreshAfterConnect(cache: EventCache): void {
  cache.invalidateQueries({ predicate: (query) => query.state.dataUpdatedAt > 0 });
}
