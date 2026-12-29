/**
 * 对话里的消息：消息由哪几种段落组成、作者是谁、Bot 的回复对应的那次任务，以及分页取消息、发消息的请求和响应。
 * 查询参数和请求体写成 zod schema：server 收到时用它校验，报的就是这里写的中文原因。
 */
import { z } from "zod";
import { ATTACHMENTS_MAX } from "#common/files.ts";
import { taskDeviceTargetsSchema } from "#common/device-selection.ts";
import type { ContextSample } from "#common/context.ts";
import type { JobStatus } from "#common/job-status.ts";
import type { BuiltinTool } from "#common/tool-metadata.ts";
import { limitParam, modelRef, textField } from "./fields.ts";
import type { FileRef } from "./files.ts";
import type { Owner } from "./skills.ts";

/**
 * 一次任务的状态。`lost` 是「失联」：机器断线期间，执行中的任务显示成它，重连后以机器上报的为准。
 * `lost` 只出现在接口里，数据库里存的仍然是 `running`。
 */
export type RunStatus = "running" | JobStatus | "lost";

/** 一次任务。`endedAt` 在任务结束后才有。 */
export type Run = {
  id: string;
  /** 独立协作有自己的会话，普通消息不能给它插话。 */
  independent?: boolean;
  /** 最终回复未确认保存。旧片段无法证明所有操作，须核对记录，不能直接重试。 */
  resultUnsaved?: true;
  status: RunStatus;
  startedAt: number;
  /** Pi 自动重试的预计时间（Unix 毫秒），恢复输出或任务结束时清除。 */
  retryAt?: number;
  /** 最近一次正文模型请求的窗口占用，不含未使用的回复预留。 */
  context?: ContextSample;
  /** 本次任务接收的补充消息，可回到原消息核对。 */
  inputs?: { messageId: string; state: "pending" | "accepted" | "applied" }[];
  endedAt?: number | undefined;
};

/** 对话里可出现的内置工具名，与 Runner、Server 共用。 */
export type { BuiltinTool } from "#common/tool-metadata.ts";

/**
 * 工具调用里的工具名：内置工具、机器上的 Pi 扩展（`pi__` 前缀）或某条连接（MCP）提供的工具。连接工具的名字由 server 按 `mcpToolName` 的规则生成
 * （`mcp__<连接名>__<工具名>`，见 `@minibot/protocol` 的 `MCP_TOOL_PREFIX`），界面上不解析这个名字，
 * 看工具调用里的 `mcp` 字段才知道是哪条连接的哪个工具。
 */
export type ToolName = BuiltinTool | `mcp__${string}` | `pi__${string}`;

/**
 * 凭证卡片（D5）的状态。`waiting` 是等成员填；`filled` 是已经有人填了（这一张填的，或者同一条连接的同名凭证在别的卡片里填过）；
 * `void` 是不再需要：连接被删掉了，或者它已经不再引用这条凭证。
 */
export type SecretCardState = "waiting" | "filled" | "void";

/** 消息里的一段。Bot 的一条回复由文字和工具调用交替组成；成员的消息只有一段文字。 */
export type Part =
  /** 重试在原消息里的位置。自动重试只知道预计时间，手动重试保留上一次公开的失败提示。 */
  | { kind: "retry"; mode: "auto"; retryAt: number }
  | { kind: "retry"; mode: "manual"; reason?: string }
  | { kind: "text"; text: string }
  | {
      kind: "tool";
      /** 这次工具调用的 id，同一条消息里不重复。 */
      id: string;
      tool: ToolName;
      /**
       * 显示在工具名后面的那段：bash 是命令；read、write、edit、deliver 是文件路径；routine 是例行任务的名称；
       * skill、mcp 是动作和技能或连接的名称（如 `install log-check`），读内置参考文件时是 `reference` 和文件路径；team_memory 是动作；
       * 联网工具是搜索词、网址、结果编号或要核查的说法；MCP 工具是参数的 JSON，连接信息看 `mcp`。这两类最多 2000 个字符。
       * `office` 是允许共享的固定动作名；`browser`、`computer` 和 `device` 是空字符串。
       */
      target: string;
      /** `device` 和 `computer` 共用的审批编号与状态。审批详情只由有权查看的成员另行获取。 */
      device?: { id: string; status: import("./devices.ts").DeviceStatus };
      /** 由 server 记录草稿编号，成员从原卡片读取最新正文和回执。 */
      imDraft?: { id: string };
      /** 分派成功后才有。由 server 根据实际承接方和同一对话里新建的回复填写。 */
      delegation?: { botId: string; name: string; task: string; messageId: string };
      /**
       * 只有连接（MCP）提供的工具才有：哪条连接（id 和调用时的名称）的哪个工具（MCP 服务给的原名）。
       * 由 server 在工具调用开始时按这次任务下发的工具清单填上；连接之后被删了也还留着当时的名称。
       */
      mcp?: { connectionId: string; connection: string; tool: string };
      /** `running` 是还没有结果；任务被停止时，还在 `running` 的工具调用改成 `error`。 */
      state: "running" | "ok" | "error";
      /** 只有允许公开内容的工具才带输出。 */
      output?: string;
      /** 旧版工作记录只存下了部分输出。 */
      truncated?: boolean;
      /**
       * 只有 `routine` 工具成功创建、修改、删除了一条例行任务时才有，由 server 在工具调用结束时填上：
       * 做了什么，和这条例行任务操作之后的名称（删除的是删除前的名称）。查看列表、失败、还在执行的没有；
       * 加这个字段之前存下的消息也没有，这时只能看 `target`。
       */
      routine?: { action: "create" | "update" | "delete"; name: string };
      /**
       * 只有 `skill` 工具成功改动了一条技能时才有（D4），由 server 在工具调用结束时填上，界面据此把这一行显示成事件行：
       * `install` 是新装，`update` 是覆盖了同名同归属的，`move` 是改了归属，`remove` 是删除。`owner` 是操作之后的归属（删除的是删除前的），
       * `name` 是技能的名称。`list`、`use`、失败、还在执行的没有。
       */
      /** 只有发起任务的成员可以确认，草案正文从成员接口读取。 */
      draft?: { id: string; name: string; memberId: string };
      skill?: { action: "install" | "update" | "move" | "remove"; name: string; owner: Owner };
      /**
       * 只有 `mcp` 工具成功改动了一条连接时才有（D5），由 server 在工具调用结束时填上，界面据此把这一行显示成事件行。
       * `owner` 是操作之后的归属（删除的是删除前的），`name` 是操作之后的名称。`list`、`reconnect`、`request_secret`、失败、还在执行的没有。
       */
      connection?: {
        action: "add" | "update" | "enable" | "disable" | "remove";
        name: string;
        owner: Owner;
      };
    }
  /** 不是 Bot 说的话，是 server 替它说的，例如机器离线时（PRD C-7、R-6）。 */
  | { kind: "notice"; text: string }
  /** 未指定序号时打开在线文档，正式报告始终打开发布位置。 */
  | { kind: "doc"; docId: string; title: string; summary: string; seq?: number }
  /**
   * D2：Bot 这次交付的一份成果，显示成卡片。由 server 在收到 runner 上传的文件时加在回复的末尾（那时 `deliver` 工具调用还在执行，
   * 一般就紧跟在它后面），
   * runner 不发对应的事件。`file` 和 `note` 是交付时的样子；成果被删除后 server 把 `removed` 改成 `true` 并发 `part` 事件，
   * 卡片显示「已删除」，不能再下载。`toolCallId` 是交付它的那次 `deliver` 工具调用的 id：界面在这次调用成功后只显示卡片，
   * 不再显示那一行工具调用。
   */
  | {
      kind: "deliverable";
      deliverableId: string;
      toolCallId: string;
      file: FileRef;
      note?: string;
      removed?: true;
    }
  /**
   * D5：凭证卡片。由 server 在处理 `mcp` 工具的 `add`、`update`、`request_secret` 时加进回复（新引用了还没填的 `${secret:NAME}` 时，每条一张），
   * runner 不发对应的事件。`name` 是凭证的名称（如 `GITHUB_TOKEN`），`hint` 是 Bot 写的一句去哪里拿。
   * 状态变化时 server 改这一段并发 `part` 事件；`filledBy` 是填的成员，`filledAt` 是填的时间，只在 `filled` 时有。
   * 填凭证用 `PUT /api/connections/:id/secrets/:name`，值不进这一段、不进对话记录。
   */
  | {
      kind: "secret";
      connectionId: string;
      connection: string;
      name: string;
      hint?: string;
      state: SecretCardState;
      filledBy?: string;
      filledAt?: number;
    }
  /**
   * D5：成员填了凭证之后，对话里以这个 Bot 的名义出现的那一行（「张三填写了 GITHUB_TOKEN，连接 github 已连上，提供 12 个工具」）。
   * 它是 server 替 Bot 发的一条新消息里唯一的一段，发在卡片所在的对话里；Bot 下次被唤醒时作为背景读到它。
   * `memberId` 是填的成员；`result` 是 server 随即去连的结果：连上了带工具数，连不上带原因（一句中文）。
   */
  | {
      kind: "secret-filled";
      memberId: string;
      connectionId: string;
      connection: string;
      name: string;
      result: { ok: true; tools: number } | { ok: false; error: string };
    }
  /**
   * D1：成员给 Bot 换了机器或者取消了它的机器之后，这个 Bot 自己的对话里出现的那一行（「小王把它换到了 backup-01」「小王取消了它的机器」）。
   * 它是 server 替 Bot 发的一条新消息里唯一的一段，不唤醒 Bot；Bot 下次被唤醒时作为背景读到它，知道自己换了地方。
   * `memberId` 是操作的成员；`machine` 是换到的机器当时的名称，没有这个字段就是取消了机器。新建 Bot 时选机器不发这一行。
   */
  | { kind: "machine-changed"; memberId: string; machine?: string };

/**
 * 消息的作者。例行任务触发时发出的那条指令，作者是例行任务：`id` 是例行任务的 id，`botId` 是它所属的 Bot，
 * `name` 是触发时的名称（例行任务之后可能被删，一次性的触发完就删）。
 * 成员或 Bot 被删除后，它们的消息还在，`id` 在成员列表或 Bot 列表里查不到。
 */
export type Author =
  | { kind: "member"; id: string }
  | { kind: "bot"; id: string }
  | {
      kind: "routine";
      id: string;
      botId: string;
      name: string;
      via: "schedule" | "webhook" | "manual";
    };

/** 成员引用的原文或触发 Bot 的请求。只保留当时的文字和文件名，不能借引用再使用附件。 */
export type MessageReference = {
  id: string;
  author: Author;
  text: string;
  hasAttachments?: true;
};

/** 复制、引用和摘要允许使用的内容，不收集工作记录、凭证卡片或机器事件。 */
export function messageText(message: Pick<Message, "parts" | "attachments">): string {
  return [
    ...message.parts.map((part) => {
      if (part.kind === "text" || part.kind === "notice") return part.text;
      if (part.kind === "doc") return "文档「" + part.title + "」";
      if (part.kind === "deliverable" && !part.removed) return "成果「" + part.file.name + "」";
      return "";
    }),
    ...(message.attachments ?? []).map((file) => "附件「" + file.name + "」"),
  ]
    .filter((piece) => piece.trim() !== "")
    .join("\n")
    .trim();
}

/** 引用只取第一层，最多保留 1000 个字符。较长的原文可按 id 跳回查看。 */
export function messageReference(message: Message): MessageReference {
  const text = messageText(message);
  return {
    id: message.id,
    author: message.author,
    text: text.length > 1000 ? text.slice(0, 1000).replace(/[\uD800-\uDBFF]$/, "") + "…" : text,
    ...(message.attachments?.length && { hasAttachments: true }),
  };
}

/**
 * 对话里的一条消息。对话是一条按时间排列的消息流，没有线程（PRD C-1）。
 * Bot 的回复在任务开始时就建好（`parts` 为空、`run.status` 是 `running`），执行中由 `/ws` 的事件往里追加；
 * 这时从接口取到的 `parts` 是到当时为止的内容。
 */
export type Message = {
  /** 外部输入的来源，由 server 从已验证的接入账号生成。 */
  source?: import("./im.ts").ImSource;
  id: string;
  chatId: string;
  /** 例行任务的触发标记：同一次触发发出的指令和各个 Bot 的回复带同一个值（PRD R-5）。成员触发的没有。 */
  fireId?: string | undefined;
  author: Author;
  createdAt: number;
  parts: Part[];
  /** 成员消息是主动引用的原文，Bot 消息是触发它的请求。旧消息没有。 */
  reference?: MessageReference;
  /** 群里发送时识别的提及，展示和提醒都用这里的编号。没有提及或是旧消息时省略。 */
  mentions?: GroupMention[];
  /** D7：成员发消息时附上的文件，按附上的顺序；没有附件时没有这个字段。Bot 的回复没有附件（它交付的文件是 `deliverable` 段）。 */
  attachments?: FileRef[];
  /** Bot 的回复才有：这条回复对应的那次任务。机器离线时的回复没有任务，只有一段 `notice`。 */
  run?: Run | undefined;
};

const messageKey = (label: string) =>
  textField(label, { max: 100 }).refine((id) => !id.includes("\0"), label + "包含无效字符");

/** 重试只指定原回复和看到的任务。没有派发过的提示用 null，临时模型只对这次重试生效。 */
export const retryMessageBodySchema = z.strictObject({
  runId: messageKey("任务编号").nullable(),
  model: modelRef.optional(),
});

/** `POST /api/messages/:id/retry` 的请求体。 */
export type RetryMessageBody = z.infer<typeof retryMessageBodySchema>;

/**
 * 只有原请求的发送者能重试。只读步骤可以保留后重试，其他工具即使报错也可能已经生效，先查看记录。
 * 旧回复没有关联请求、例行任务、独立协作和执行中的任务都不能直接重试。
 */
export function retryMode(message: Message, memberId: string): "retry" | "review" | undefined {
  const author = message.reference?.author;
  if (
    message.author.kind !== "bot" ||
    message.fireId ||
    message.run?.independent ||
    author?.kind !== "member" ||
    author.id !== memberId
  )
    return undefined;
  if (!message.run)
    return message.parts.length === 1 && message.parts[0]?.kind === "notice" ? "retry" : undefined;
  if (
    message.run.status !== "failed" &&
    message.run.status !== "partial" &&
    message.run.status !== "cancelled"
  )
    return undefined;
  if (message.run.resultUnsaved) return "review";
  return message.parts.every(
    (part) =>
      part.kind === "retry" ||
      part.kind === "text" ||
      part.kind === "notice" ||
      (part.kind === "tool" &&
        part.state !== "running" &&
        [
          "read",
          "web_search",
          "fetch_content",
          "get_search_content",
          "source_check",
          "source_read",
          "team_brief",
          "tool_search",
          "read_result",
          "memory_search",
          "session_search",
        ].includes(part.tool)),
  )
    ? "retry"
    : "review";
}

/** 按正文检索已保存的消息，默认检索全部对话，指定 chatId 时只查该对话。 */
export const searchMessagesQuerySchema = z.object({
  q: textField("搜索内容", { max: 100 }).refine((q) => !q.includes("\0"), "搜索内容包含无效字符"),
  chatId: messageKey("对话编号").optional(),
  before: messageKey("消息编号").optional(),
});

/** 向前翻页使用上一页最后一条命中的消息 id。 */
export type SearchMessagesQuery = z.infer<typeof searchMessagesQuerySchema>;

/** 一页搜索结果，从新到旧，只返回命中片段和定位所需的字段。 */
export type MessageSearchPage = {
  items: { id: string; chatId: string; text: string; createdAt: number }[];
  hasMore: boolean;
};

/**
 * `GET /api/chats/:id/messages` 的查询参数。不写 `before` 取最新的一页；往上翻时把手里最早一条消息的 id 作为 `before`。
 * `limit` 默认 50，最大 200。`before` 是不是这个对话里的消息由 server 查库判断。
 */
export const messagesQuerySchema = z.object({
  before: z.string().optional(),
  limit: limitParam(200).optional(),
});

/** `GET /api/chats/:id/messages` 的查询参数，见 `messagesQuerySchema`。 */
export type MessagesQuery = z.infer<typeof messagesQuerySchema>;

/** 一页消息，按时间从早到晚排。`hasMore` 为真表示更早的还有。 */
export type MessagePage = { messages: Message[]; hasMore: boolean };

const ATTACHMENTS_ERROR = "附件要是文件 id 的列表";

// 一个附件的文件 id：最多 100 个字符的字符串。
const attachmentId = z
  .string({ error: ATTACHMENTS_ERROR })
  .refine((id) => id.length <= 100, ATTACHMENTS_ERROR);

/** 群聊提及，位置是正文去掉首尾空白后的 UTF-16 下标，包含 @，不含结束位置。 */
export const groupMentionSchema = z
  .strictObject(
    {
      kind: z.enum(["member", "bot"], { error: "请选择成员或 Bot" }),
      id: messageKey("提及的成员或 Bot 编号"),
      start: z.int({ error: "提及的起点无效" }).min(0, "提及的起点无效"),
      end: z.int({ error: "提及的终点无效" }).max(20_000, "提及的终点无效"),
    },
    { error: "提及格式不正确" },
  )
  .refine(({ start, end }) => end >= start + 2, "提及要包含 @ 和名称");

/** 群聊正文中的一次提及，见 `groupMentionSchema`。 */
export type GroupMention = z.infer<typeof groupMentionSchema>;

/**
 * `POST /api/chats/:id/messages` 的请求体。群聊里的提及按正文顺序逐一填写，旧请求未提供时由服务端识别。
 * `attachments`（D7）是先用 `POST /api/uploads` 上传得到的文件 id，按显示的顺序，最多 10 个，不能重复；每个只能用在一条消息里。
 * 带附件时 `text` 可以是空字符串（0～20000 个字符），不带时 1～20000 个；去掉首尾空白后再数。
 * 附件先检查、文字后检查，报第一个不合格的原因。文件存不存在、是不是自己上传的、用过没有，由 server 查库判断。
 */
export const sendMessageBodySchema = z
  .object({
    clientMessageId: z.uuid().optional(),
    deviceTargets: taskDeviceTargetsSchema.optional(),
    replyTo: messageKey("引用的消息编号").optional(),
    attachments: z
      .array(attachmentId, { error: ATTACHMENTS_ERROR })
      .refine((ids) => ids.length <= ATTACHMENTS_MAX, `一条消息最多带 ${ATTACHMENTS_MAX} 个附件`)
      .refine((ids) => new Set(ids).size === ids.length, "附件里有重复的文件")
      .optional(),
    text: z
      .string({ error: "请填写消息" })
      .trim()
      .refine((text) => text.length <= 20_000, "消息不能超过 20000 个字符"),
    mentions: z.array(groupMentionSchema, { error: "提及要填写列表" }).optional(),
  })
  .refine((body) => body.text !== "" || (body.attachments ?? []).length > 0, {
    message: "请填写消息",
    path: ["text"],
  })
  .refine(
    ({ text, mentions }) =>
      mentions?.every(
        ({ start, end }, i) =>
          start >= (mentions[i - 1]?.end ?? 0) && text[start] === "@" && end <= text.length,
      ) ?? true,
    { message: "提及位置与消息正文不符", path: ["mentions"] },
  );

/** `POST /api/chats/:id/messages` 的请求体，见 `sendMessageBodySchema`。 */
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;

const NAME_CHAR = /[A-Za-z0-9_-]/;
const BEFORE_AT = /[A-Za-z0-9._-]/;

type Named = { id: string; name: string };

function matchesName(text: string, start: number, name: string) {
  if (!name || text.slice(start, start + name.length).toLowerCase() !== name.toLowerCase())
    return false;
  const next = text[start + name.length];
  return !(next && NAME_CHAR.test(name.at(-1)!) && NAME_CHAR.test(next));
}

/**
 * 给输入框插入可直接识别的称呼（含 @）。和 Bot 撞名时给人名加括号，同名的成员用可区分的编号前缀。
 * @param bots 团队全部 Bot，包括群外的 Bot
 * @param users 当前群聊里参与的人
 */
export function memberMentionText(
  user: Named,
  bots: readonly Named[],
  users: readonly Named[],
): string {
  // 人名可以含 @，不能让一个人名在正文里盖住另一处点名。
  const name = user.name.replaceAll("@", "＠");
  const collides = (label: string) => bots.some((bot) => matchesName(label, 0, bot.name));
  const others = users.filter(
    (other) =>
      other.id !== user.id && other.name.replaceAll("@", "＠").toLowerCase() === name.toLowerCase(),
  );
  if (!others.length) {
    if (!name.includes("「") && !collides(name)) return "@" + name;
    if (!name.includes("·") && !collides(`「${name}」`)) return `@「${name}」`;
  }
  let length = 4;
  while (
    length < user.id.length &&
    others.some((other) => other.id.slice(0, length) === user.id.slice(0, length))
  )
    length++;
  let label = `「${name}·${user.id.slice(0, length)}」`;
  // Bot 名也可以只含一个左括号。连续的下划线不会匹配更短的英文名称。
  while (collides(label)) label = "_" + label;
  return "@" + label;
}

/**
 * 解析每次点名的编号和位置。调用方先去掉正文首尾空白，传入团队全部 Bot 和群内人员。
 * 旧请求同一位置优先匹配最长 Bot 名。只有完整匹配某个人名时才用显式选择区分同名人。
 * 选项已失效时按现有名单重新识别，发送时需核对结果与所选编号一致。
 */
export function resolveMentions(
  text: string,
  bots: readonly Named[],
  users: readonly Named[],
  selected?: readonly GroupMention[],
): GroupMention[] {
  if (!text.includes("@")) return [];
  const byLength = (a: Named, b: Named) => b.name.length - a.name.length;
  const botNames = bots.toSorted(byLength);
  const memberNames = users
    .map((user) => ({
      id: user.id,
      name: memberMentionText(user, bots, users).slice(1),
    }))
    .toSorted(byLength);
  const choices = new Map(selected?.map((item) => [item.start, item]));
  const found: GroupMention[] = [];
  for (let at = text.indexOf("@"); at !== -1; at = text.indexOf("@", at + 1)) {
    if (at > 0 && BEFORE_AT.test(text[at - 1]!)) continue;
    const start = at + 1;
    const bot = botNames.find(({ name }) => matchesName(text, start, name));
    let hit = bot ?? memberNames.find(({ name }) => matchesName(text, start, name));
    const choice = choices.get(at);
    if (!hit && choice?.kind === "member") {
      hit = users.find(
        ({ id, name }) =>
          id === choice.id &&
          !name.includes("@") &&
          choice.end === start + name.length &&
          matchesName(text, start, name),
      );
    }
    if (!hit) continue;
    found.push({
      kind: bot ? "bot" : "member",
      id: hit.id,
      start: at,
      end: start + hit.name.length,
    });
    at += hit.name.length;
  }
  return found;
}

/**
 * 找出一段文字里用 `@Bot名` 提到的 Bot。按现有的 Bot 名匹配，不区分大小写，名称里可以有空格和中文；
 * 一个名称是另一个的开头时取长的那个。名称后面可以紧跟中英文标点或中文，不用留空格。
 * 两种情况不算：`@` 前面紧挨着字母、数字（邮箱地址）；名称以字母、数字结尾，后面又紧跟字母、数字、`-`、`_`
 * （如只有 `db` 时写 `@db-02`，那是另一个名字）。`@` 后面不是任何 Bot 名的（比如 @ 一个成员）不算。
 * @returns 被提到的 Bot 的 id，按第一次出现的先后，同一个 Bot 只出现一次
 */
export function findMentions(
  text: string,
  bots: readonly { id: string; name: string }[],
): string[] {
  return [...new Set(resolveMentions(text, bots, []).map((hit) => hit.id))];
}
