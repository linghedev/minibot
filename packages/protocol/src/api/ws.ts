/**
 * `/ws` 上的消息：server 推给网页的事件，和网页发给 server 的消息。一条 WebSocket 消息是一个 JSON。
 */
import type { ReadState } from "./chats.ts";
import type { Message, Part, Run, ReactionBody } from "./messages.ts";
import type { LoginStep } from "./providers.ts";

/**
 * `changed` 事件里的资源，每一种对应网页上的一类列表：`bots` 含 Bot 记忆和 `running`；`machines` 含机器信息和任务状态；
 * `chats` 是对话列表（含未读状态，D3）；`memory` 是团队记忆；`providers` 是模型的接入状态；
 * `deliverables` 是成果（全团队的和每个 Bot 的都重新取，D2）；`skills`（D4）、`connections`（D5，含状态和工具清单）。
 */
export type ChangedResource =
  | "oncall"
  | "time-logs"
  | "kanbanTodos"
  | "devices"
  | "sprints"
  | "retros"
  | "machines"
  | "bots"
  | "projects"
  | "chats"
  | "roles"
  | "roleHandoffs"
  | "approvals"
  | "blockers"
  | "standups"
  | "nudges"
  | "members"
  | "todos"
  | "settings"
  | "knowledge"
  | "bookmarks"
  | "announcements"
  | "goals"
  | "tables"
  | "incidents"
  | "milestones"
  | "requests"
  | "agendas"
  | "canned-replies"
  | "memory"
  | "bugs"
  | "snippets"
  | "providers"
  | "tags"
  | "deliverables"
  | "skills"
  | "connections";

/**
 * server 经 `/ws` 推给网页的一条事件（一条 WebSocket 消息是一个 JSON）。连接用登录的 cookie 鉴权，没登录时握手被拒绝。
 * 除 `login`、`read` 以外的事件发给所有在线的网页。事件只管连上之后发生的事：断线重连后，网页要把手里的数据重新取一遍。
 *
 * - `message`：对话里多了一条消息。成员发的、例行任务触发的指令、Bot 的回复（任务开始时，这时 `parts` 为空）、
 *   机器离线时的提示都是它。发消息的人自己也会收到，按 `id` 去重。
 * - `part.delta`：给消息的第 `index` 段追加文字；这一段还不存在时，先建一段空的文字再追加。只用于实时显示。
 * - `part`：消息的第 `index` 段现在是 `part`，这一段已经存在就整段换掉。一段文字写完、工具调用开始
 *   （`state` 是 `running`）、工具调用结束（带结果）时各发一次。任务结束之后也可能有：成果被删（D2）、凭证卡片状态变了（D5），
 *   这时改的是已经入库的消息。
 * - `run`：任务状态变了：结束、失联、失联后恢复。`messageId` 是它对应的那条回复，`botId` 用来更新侧栏里的「执行中」标记。
 * - `machine`：机器上线或下线。机器被移除时发 `changed: machines`，上面有 Bot 的还发 `changed: bots`（它们变成「没有机器」，D1）。
 * - `changed`：某一类数据变了，网页重新取对应的列表（见 `ChangedResource`）。`routines` 带 `botId`，只需要重新取这个 Bot 的。
 * - `login`：接入模型的下一步，只发给发起这次接入的那个登录会话的连接。网页只处理自己发起的 `loginId`。
 * - `read`（D3）：当前成员把某条对话读到了 `readAt`，只发给这个成员的全部连接（包括别的浏览器），网页据此改 `Chat` 的未读状态。
 *   标记已读的那个浏览器自己也会收到。
 */
export type ServerEvent =
  | { type: "device.request"; id: string; status: import("./devices.ts").DeviceStatus }
  | { type: "doc.changed"; docId: string; seq: number; allVersions?: boolean }
  | ({ type: "reaction"; chatId: string; messageId: string; memberId: string } & ReactionBody)
  | { type: "message"; message: Message }
  | { type: "message.revised"; message: Message }
  | { type: "message.updated"; message: Message }
  | { type: "part.delta"; chatId: string; messageId: string; index: number; text: string }
  | { type: "part"; chatId: string; messageId: string; index: number; part: Part }
  | {
      type: "run";
      chatId: string;
      messageId: string;
      botId: string;
      run: Run;
      /** 只在原地开始重试时带上。替换旧任务和正文，保留只读步骤。 */
      retry?: { previousRunId: string | null; parts: Part[] };
    }
  | { type: "machine"; machineId: string; online: boolean; lastSeenAt: number }
  | { type: "changed"; resource: ChangedResource }
  | { type: "changed"; resource: "pins"; chatId: string }
  | { type: "changed"; resource: "routines"; botId: string }
  /** 通知团队重新取人数。事件不含读者身份，名单只在作者查询时返回。 */
  | { type: "receipts"; chatId: string }
  | ({ type: "read"; chatId: string; readAt: number } & ReadState)
  | { type: "login"; loginId: string; providerId: string; step: LoginStep };

/** 网页对接入模型某一步的回答：`choose` 答接入方式的 `id`，`prompt` 答填的内容，`select` 答选中的那一项，`open-url` 答粘贴回来的地址。 */
export type LoginAnswer = { type: "login.answer"; loginId: string; value: string };

/** 取消一次还没结束的接入（用户关了弹窗）。已经结束的忽略。 */
export type LoginCancel = { type: "login.cancel"; loginId: string };

/** 网页经 `/ws` 发给 server 的消息。发消息、停止任务这些操作走 HTTP，不走这里。 */
export type ClientMessage = LoginAnswer | LoginCancel;
