/**
 * 连接（MCP，D5）的业务规则：Bot 用 `mcp` 工具添加、修改、删除、启用停用、重连、要凭证、列出；调用连接提供的工具（`mcp_tool`）；
 * 成员在网页上填凭证；任务下发时这个 Bot 能用的工具清单；删 Bot 之后断开它的连接。和 MCP 服务的连接本身在 `pool.service.ts`。
 * 改动之后往网页发 `changed: connections`。
 *
 * 几个不明显的选择：
 * - 凭证卡片是消息里的一段（`Part` 的 `secret`）。任务还在执行时卡片在 hub 的内存里，改它用 `hub.replacePart`；
 *   任务结束后在 `messages` 表里，按 jsonb 包含查出来改，并发 `part` 事件。改已入库的卡片之前先等执行完的任务把回复存进库（`settled`），
 *   免得被刚结束的任务的最终内容盖掉。
 * - 同名时 Bot 自己的优先：`mcp` 不写归属时先找它自己的，任务的工具清单里同名的团队连接不交给它。
 */
import { createHash } from "node:crypto";
import {
  connectionQueue,
  readResultPage,
  resultPreview,
  RESULT_QUOTA,
  type ReadResultArgs,
} from "@minibot/protocol";
import type { JobMcpTool, McpArgs, McpToolArgs, OwnerArg } from "@minibot/protocol";
import type { Connection, ConnectionTransport, Owner, Part } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource, Hub } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import type { MessagesService } from "#features/chats/messages.service.ts";
import {
  connectionOrigin,
  presentConnection,
  presentJobMcpTools,
  presentOwner,
  presentTransport,
} from "./connections.presenter.ts";
import {
  getMcpResult,
  saveMcpResult,
  type CardMessage,
  type ConnectionRow,
  deleteConnection,
  findConnection,
  findLatestCardMessage,
  findUsableConnections,
  insertConnection,
  listAllConnections,
  listCardMessages,
  listConnectionIds,
  listRunMessages,
  listSecretStates,
  listUsableConnections,
  listWaitingCardMessages,
  setConnectionEnabled,
  setMessageParts,
  updateConnection,
  upsertSecret,
} from "./connections.repository.ts";
import type { McpCallResult, McpToolInfo } from "./mcp-client.ts";
import type { ConnectionState, Outcome, Pool } from "./pool.service.ts";
import {
  checkHints,
  checkName,
  checkTransport,
  HINT_MAX,
  sameTransport,
  secretRefs,
} from "./rules.ts";

type SecretPart = Extract<Part, { kind: "secret" }>;

// 一张凭证卡片在哪：哪个对话的哪条消息，那条消息是哪个 Bot 的、什么时候的。
type Card = { chatId: string; messageId: string; botId: string; createdAt: Date };

const cardOf = (row: CardMessage): Card => ({
  chatId: row.chatId,
  messageId: row.id,
  botId: row.authorId,
  createdAt: row.createdAt,
});

/**
 * `mcp` 改动了一条连接之后的结果：改动后的这条连接（删除的是删除前的）、这次去连的结果（没有去连时是现在的状态，删除时没有），
 * 和这个 Bot 现在能用的全部连接工具（runner 随结果换上）。
 */
export type ConnectionChange = {
  id: string;
  name: string;
  owner: Owner;
  outcome?: Outcome | undefined;
  mcpTools: JobMcpTool[];
};

/** Bot 能用的一条连接，`mcp` 的 `list` 用：设置（值不展开）、引用的凭证、现在的状态、最近一次连上时的工具。 */
export type UsableConnection = {
  name: string;
  owner: Owner;
  /** 是团队共享的，而且这个 Bot 自己有一条同名的（用的是它自己的那条）。 */
  shadowed: boolean;
  transport: ConnectionTransport;
  secrets: string[];
  state: ConnectionState;
  tools: string[];
};

/** 连接这一层要用的东西。`settled` 是对话那边的 `runs.settled`（`features/chats/runs.service.ts`），由 `app.ts` 交进来。 */
export type ConnectionsServiceDeps = {
  db: Db;
  /** 往执行中的回复里加、改凭证卡片，查这次任务的工具清单。 */
  hub: Hub;
  /** 发 `changed: connections` 和卡片的 `part` 事件。 */
  events: Events;
  /** 替 Bot 发填了凭证之后去连的结果。 */
  messages: MessagesService;
  /** 进程里的连接。 */
  pool: Pool;
  /** 等执行完的任务把回复存进库（`runs.settled`）。不给就不等。 */
  settled?: (() => Promise<void>) | undefined;
};

/** 连接这一层，见 `createConnectionsService`。 */
export type ConnectionsService = ReturnType<typeof createConnectionsService>;

/** 创建连接这一层。一个 server 进程只建一个（`app.ts`）。 */
export function createConnectionsService(deps: ConnectionsServiceDeps) {
  const { db, hub, events, messages: notes, pool } = deps;
  // 任务工具清单经 WebSocket 发送。连接的完整设置只在 Server 进程里留一份关联。
  const schedule = connectionQueue();
  const toolTransports = new WeakMap<JobMcpTool, ConnectionTransport & { accessVersion: string }>();
  // 重新启用同一地址或换过凭证，不能沿用旧任务发放的工具。
  function stillIssued(row: ConnectionRow, tool: JobMcpTool) {
    const issued = toolTransports.get(tool);
    return issued && issued.accessVersion === row.accessVersion && sameTransport(row, issued);
  }

  const changed = () => events.publish({ type: "changed", resource: "connections" });

  // ---- 凭证卡片 ----

  /**
   * 改一条连接的凭证卡片：`match` 选中的那些换成 `change` 的结果，执行中的回复经 hub 改，入库的直接改库并发 `part` 事件。
   * @returns 改过的卡片在哪（按消息的先后）
   */
  async function updateCards(
    connectionId: string,
    match: (part: SecretPart) => boolean,
    change: (part: SecretPart) => SecretPart,
  ): Promise<Card[]> {
    const touched: Card[] = [];
    const running = hub.running().map((job) => job.id);
    const runningRows = running.length ? await listRunMessages(db, running) : [];
    for (const row of runningRows) {
      const job = row.runId ? hub.job(row.runId) : undefined;
      if (!job) continue;
      job.parts.forEach((part, index) => {
        if (part.kind !== "secret" || part.connectionId !== connectionId || !match(part)) return;
        hub.replacePart(job.id, index, change(part));
        touched.push(cardOf(row));
      });
    }
    await deps.settled?.();
    const stillRunning = new Set(hub.running().map((job) => job.id));
    for (const row of await listCardMessages(db, connectionId)) {
      if (row.runId && stillRunning.has(row.runId)) continue;
      const updates: { index: number; part: Part }[] = [];
      const parts = row.parts.map((part, index) => {
        if (part.kind !== "secret" || part.connectionId !== connectionId || !match(part))
          return part;
        const next = change(part);
        updates.push({ index, part: next });
        return next;
      });
      if (updates.length === 0) continue;
      await setMessageParts(db, row.id, parts);
      for (const { index, part } of updates) {
        events.publish({ type: "part", chatId: row.chatId, messageId: row.id, index, part });
        touched.push(cardOf(row));
      }
    }
    return touched.toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  // 把这条连接还在等的卡片改成「不再需要」。`names` 不给时是全部。
  const voidCards = (connectionId: string, names?: string[]) =>
    updateCards(
      connectionId,
      (part) => part.state === "waiting" && (!names || names.includes(part.name)),
      ({ filledBy: _by, filledAt: _at, ...part }) => ({ ...part, state: "void" }),
    );

  function addCard(source: CallSource, row: ConnectionRow, name: string, hint?: string) {
    const part: SecretPart = {
      kind: "secret",
      connectionId: row.id,
      connection: row.name,
      name,
      hint: `凭证将发送到 ${connectionOrigin(row.url)}。${hint?.trim() ? ` ${hint.trim()}` : ""}`.slice(
        0,
        HINT_MAX,
      ),
      state: "waiting",
    };
    hub.appendPart(source.jobId, part);
  }

  // 每条连接最近那张还在等的卡片：执行中的回复优先（它们最新），再看库里的。
  async function waitingCards(): Promise<Map<string, { chatId: string; messageId: string }>> {
    const found = new Map<string, { chatId: string; messageId: string }>();
    const running = hub.running().map((job) => job.id);
    if (running.length)
      for (const row of await listRunMessages(db, running))
        for (const part of (row.runId && hub.job(row.runId)?.parts) || [])
          if (part.kind === "secret" && part.state === "waiting" && !found.has(part.connectionId))
            found.set(part.connectionId, { chatId: row.chatId, messageId: row.id });
    for (const row of await listWaitingCardMessages(db, 200))
      for (const part of row.parts.toReversed())
        if (part.kind === "secret" && part.state === "waiting" && !found.has(part.connectionId))
          found.set(part.connectionId, { chatId: row.chatId, messageId: row.id });
    return found;
  }

  // 最近一张这条凭证的卡片（不管状态），填凭证时没有还在等的卡片就发到它所在的对话里。
  async function latestCard(connectionId: string, name: string): Promise<Card | undefined> {
    const row = await findLatestCardMessage(db, connectionId, name);
    return row && cardOf(row);
  }

  // ---- `mcp` 工具 ----

  // 这个 Bot 能操作的、叫这个名字的连接：`owner` 不写时先找它自己的，再找团队的。
  async function find(botId: string, rawName: string, owner?: OwnerArg): Promise<ConnectionRow> {
    const name = rawName.trim();
    const rows = await findUsableConnections(db, botId, name);
    const own = rows.find((r) => r.ownerBotId === botId);
    const team = rows.find((r) => r.ownerBotId === null);
    const row = owner === "bot" ? own : owner === "team" ? team : (own ?? team);
    if (!row)
      throw new AppError(
        "not-found",
        `没有${owner === "team" ? "团队共享的" : owner === "bot" ? "你自己的" : ""}连接 ${name}，用 list 看你能用的连接`,
      );
    return row;
  }

  async function connectionsForJob(botId: string): Promise<ConnectionRow[]> {
    const rows = await listUsableConnections(db, botId, true);
    const own = new Set(rows.filter((r) => r.ownerBotId !== null).map((r) => r.name));
    return rows.filter((r) => r.ownerBotId !== null || !own.has(r.name));
  }

  async function jobTools(botId: string): Promise<JobMcpTool[]> {
    const entries: { row: ConnectionRow; tool: McpToolInfo }[] = [];
    for (const row of await connectionsForJob(botId))
      for (const tool of pool.tools(row) ?? []) entries.push({ row, tool });
    const tools = presentJobMcpTools(entries);
    for (const [index, tool] of tools.entries()) {
      const row = entries[index]!.row;
      toolTransports.set(tool, {
        url: row.url,
        headers: row.headers,
        accessVersion: row.accessVersion,
      });
    }
    return tools;
  }

  // 改动成功之后的结果：改动后的连接、去连的结果，加上这次任务现在能用的工具清单。
  async function changeOf(
    source: CallSource,
    row: ConnectionRow,
    outcome: Outcome | undefined,
  ): Promise<ConnectionChange> {
    return {
      id: row.id,
      name: row.name,
      owner: presentOwner(row.ownerBotId),
      outcome,
      mcpTools: await jobTools(source.botId),
    };
  }

  // 去连一条刚改过、还在库里的连接，等到有结果。
  const connectNow = async (id: string): Promise<Outcome> => (await pool.connect(id))!;

  return {
    /**
     * 添加一条连接（`owner` 不写是 Bot 自己的），设置里引用的每个凭证在回复里放一张卡片，然后去连并等到有结果。发 `changed: connections`。
     * @throws 名称、设置、`secretHints` 不合规时 `invalid`；同一归属下重名时 `conflict`
     */
    async add(
      source: CallSource,
      args: Extract<McpArgs, { action: "add" }>,
    ): Promise<ConnectionChange> {
      const name = checkName(args.name);
      const transport = checkTransport(args.transport);
      const refs = secretRefs(transport.headers);
      checkHints(args.secretHints, refs);
      const row = await insertConnection(db, {
        ownerBotId: args.owner === "team" ? null : source.botId,
        name,
        transport,
        updatedBy: source.botId,
      });
      changed();
      for (const secret of refs) addCard(source, row, secret, args.secretHints?.[secret]);
      return changeOf(source, row, await connectNow(row.id));
    },

    /**
     * 改一条连接的名称或设置。已请求过凭证的连接固定使用原地址和请求头，以免已有凭证或旧卡片改投别处。
     * 发 `changed: connections`。
     * @returns 改动后的连接；`before` 是改之前的名称
     * @throws 找不到时 `not-found`；两项都没写、名称或设置不合规时 `invalid`；重名时 `conflict`
     */
    async update(
      source: CallSource,
      args: Extract<McpArgs, { action: "update" }>,
    ): Promise<ConnectionChange & { before: string }> {
      const row = await find(source.botId, args.name, args.owner);
      if (!args.transport && !args.rename)
        throw new AppError("invalid", "update 至少要改 transport 或 rename 中的一项");
      const name = args.rename ? checkName(args.rename) : row.name;
      const checked = args.transport ? checkTransport(args.transport) : undefined;
      const transport = checked && !sameTransport(checked, row) ? checked : undefined;
      const before = secretRefs(row.headers);
      if (transport && before.length)
        throw new AppError(
          "conflict",
          "这条连接已引用凭证，地址和请求头已固定。要更换设置，请新建连接并重新填写凭证",
        );
      const after = transport ? secretRefs(transport.headers) : before;
      checkHints(args.secretHints, after);
      const updated = await updateConnection(db, row, { name, transport, updatedBy: source.botId });
      if (!updated) throw new AppError("conflict", "连接已修改或删除，请重新查看连接");
      for (const secret of after.filter((n) => !before.includes(n)))
        addCard(source, updated, secret, args.secretHints?.[secret]);
      changed();
      const outcome = transport ? await connectNow(row.id) : pool.outcome(row.id);
      return { ...(await changeOf(source, updated, outcome)), before: row.name };
    },

    /**
     * 删一条连接和它的凭证，断开进程里的连接，还在等的卡片作废。发 `changed: connections`。
     * @returns 删除前的连接（没有 `outcome`）
     * @throws 找不到时 `not-found`
     */
    async remove(source: CallSource, rawName: string, owner?: OwnerArg): Promise<ConnectionChange> {
      const row = await find(source.botId, rawName, owner);
      await deleteConnection(db, row.id);
      pool.forget(row.id);
      await voidCards(row.id);
      changed();
      return changeOf(source, row, undefined);
    },

    /**
     * 启用或停用一条连接，然后按新的设置去连（停用的断开）。
     * @throws 找不到时 `not-found`
     */
    async setEnabled(
      source: CallSource,
      rawName: string,
      owner: OwnerArg | undefined,
      enabled: boolean,
    ): Promise<ConnectionChange> {
      const row = await find(source.botId, rawName, owner);
      const updated = await setConnectionEnabled(db, row.id, { enabled, updatedBy: source.botId });
      const outcome = await connectNow(row.id);
      return changeOf(source, updated!, outcome);
    },

    /**
     * 按现在的设置重新去连一条连接，等到有结果。
     * @returns 去连的结果和这个 Bot 现在能用的全部连接工具
     * @throws 找不到时 `not-found`；已停用时 `conflict`
     */
    async reconnect(
      source: CallSource,
      rawName: string,
      owner?: OwnerArg,
    ): Promise<{ name: string; outcome: Outcome; mcpTools: JobMcpTool[] }> {
      const row = await find(source.botId, rawName, owner);
      if (!row.enabled) throw new AppError("conflict", `连接 ${row.name} 已停用，先用 enable 启用`);
      const outcome = await connectNow(row.id);
      return { name: row.name, outcome, mcpTools: await jobTools(source.botId) };
    },

    /**
     * 在这次任务的回复里再放一张凭证卡片，成员填好后新值替换旧值。
     * @returns 连接的名称和凭证的名称
     * @throws 找不到时 `not-found`；设置里没有引用这个凭证、`hint` 太长时 `invalid`
     */
    async requestSecret(
      source: CallSource,
      args: Extract<McpArgs, { action: "request_secret" }>,
    ): Promise<{ connection: string; secret: string }> {
      const row = await find(source.botId, args.name, args.owner);
      const secret = args.secret.trim();
      if (!secretRefs(row.headers).includes(secret))
        throw new AppError(
          "invalid",
          `连接 ${row.name} 的设置里没有引用 \${secret:${secret}}，先用 update 把它写进请求头`,
        );
      if ((args.hint?.length ?? 0) > HINT_MAX)
        throw new AppError("invalid", `hint 最多 ${HINT_MAX} 个字符`);
      checkTransport({ url: row.url, headers: row.headers });
      addCard(source, row, secret, args.hint);
      return { connection: row.name, secret };
    },

    /** 这个 Bot 能用的全部连接（团队共享的加它自己的，同名的两条都在），按名称排，`mcp` 的 `list` 用。 */
    async usable(botId: string): Promise<UsableConnection[]> {
      const rows = await listUsableConnections(db, botId);
      if (rows.length === 0) return [];
      const filled = await listSecretStates(
        db,
        rows.map((r) => r.id),
      );
      const ownNames = new Set(rows.filter((r) => r.ownerBotId !== null).map((r) => r.name));
      return rows.map((row) => ({
        name: row.name,
        owner: presentOwner(row.ownerBotId),
        shadowed: row.ownerBotId === null && ownNames.has(row.name),
        transport: presentTransport(row),
        secrets: secretRefs(row.headers),
        state: pool.stateOf(
          row,
          filled.filter((f) => f.connectionId === row.id).map((f) => f.name),
        ),
        tools: pool.listedTools(row).map((t) => t.name),
      }));
    },

    /**
     * 调用连接提供的一个工具（`mcp_tool`）：按这次任务的工具清单找到是哪条连接的哪个工具，由 server 去调。
     * @returns MCP 服务的结果，和要从结果里抹掉的凭证
     * @throws 这次任务没有这个工具时 `not-found`；连接没连上、超时、调用失败时 `conflict`，原因给模型看（凭证已抹掉）
     */
    async callTool(
      source: CallSource,
      args: McpToolArgs,
    ): Promise<{
      result: McpCallResult;
      hidden: ReadonlySet<string>;
      store: (content: string) => Promise<string>;
    }> {
      const job = hub.job(source.jobId);
      const tool = job?.mcpTools.get(args.name);
      if (!job || !tool || job.botId !== source.botId)
        throw new AppError("not-found", `这次任务里没有工具 ${args.name}`);
      return schedule(tool.connectionId, tool.readOnly === true, async () => {
        const row = (await connectionsForJob(job.botId)).find(
          (entry) => entry.id === tool.connectionId,
        );
        if (
          !row ||
          !stillIssued(row, tool) ||
          (tool.readOnly && !pool.tools(row)?.find((t) => t.name === tool.tool)?.readOnly) ||
          hub.job(source.jobId)?.mcpTools.get(args.name) !== tool
        )
          throw new AppError("conflict", "连接或任务的工具清单已变更，请重新发起任务");
        checkTransport({ url: row.url, headers: row.headers });
        const called = await pool.call(row, tool.tool, args.arguments);
        return {
          ...called,
          async store(content: string) {
            if (Buffer.byteLength(content) > RESULT_QUOTA)
              throw new AppError("conflict", "结果超过可保存的 64 MB，请缩小查询范围。");
            if (hub.job(source.jobId) !== job) throw new AppError("conflict", "任务已结束");
            const id = await saveMcpResult(db, {
              botId: job.botId,
              sessionId: job.sessionId,
              connectionId: row.id,
              accessVersion: row.accessVersion,
              tool: tool.tool,
              content,
            });
            // 同样长度的结果可能只在摘录之外有变化，供工作环境判断是否需要提醒。
            const fingerprint = createHash("sha256").update(content).digest("hex").slice(0, 24);
            return resultPreview(`mcp_${id}`, content, undefined, fingerprint);
          },
        };
      });
    },

    /** 搜索前刷新本任务的可见工具。只保留原来授权且当前依旧可用的工具，不让同名的新连接顶替。 */
    async discover(source: CallSource) {
      const job = hub.job(source.jobId);
      if (!job || job.botId !== source.botId || job.sessionId !== source.sessionId)
        throw new AppError("not-found", "任务已结束");
      const rows = await connectionsForJob(job.botId);
      const mcpTools = [...job.mcpTools.values()].filter((tool) => {
        const row = rows.find((r) => r.id === tool.connectionId);
        return row && stillIssued(row, tool) && pool.tools(row)?.some((t) => t.name === tool.tool);
      });
      return { content: "", mcpTools };
    },

    /** 只允许用当前任务仍有权调用的连接和工具回读。编号不会授予权限。 */
    async readResult(source: CallSource, args: ReadResultArgs) {
      const job = hub.job(source.jobId);
      if (
        !job ||
        job.botId !== source.botId ||
        job.sessionId !== source.sessionId ||
        !args.id.startsWith("mcp_")
      )
        throw resultUnavailable();
      const result = await getMcpResult(db, args.id.slice(4), job.botId, job.sessionId);
      if (!result) throw resultUnavailable();
      const row = (await connectionsForJob(job.botId)).find((r) => r.id === result.connectionId);
      const tool = [...job.mcpTools.values()].find(
        (t) => t.connectionId === result.connectionId && t.tool === result.tool,
      );
      if (
        !row ||
        !tool ||
        !stillIssued(row, tool) ||
        row.accessVersion !== result.accessVersion ||
        !pool.tools(row)?.some((t) => t.name === result.tool) ||
        hub.job(job.id) !== job
      )
        throw resultUnavailable();
      return readResultPage(result.content, args);
    },

    /**
     * 这个 Bot 这次任务能用的连接工具，放进 `job.mcpTools`：团队共享的加它自己的、已连上的连接提供的工具，同名的连接只留它自己的。
     * 工具名按 `@minibot/protocol` 的 `mcpToolName` 生成，重名时加短哈希。
     * @param botId 被唤醒的 Bot
     */
    jobTools,

    /** 全部连接，给 `GET /api/connections`：先团队共享的，再按 Bot 新建的先后，同一归属内按名称排。不读凭证的值。 */
    async list(): Promise<Connection[]> {
      const rows = await listAllConnections(db);
      const secrets = await listSecretStates(db);
      const cards = await waitingCards();
      return rows.map((row) => {
        const mine = secrets.filter((s) => s.connectionId === row.id);
        const status = pool.stateOf(
          row,
          mine.map((s) => s.name),
        );
        const card = status.status === "waiting" ? cards.get(row.id) : undefined;
        return presentConnection(row, {
          status,
          secrets: mine,
          card,
          tools: pool.listedTools(row),
        });
      });
    },

    /**
     * 成员填一条凭证：存下（已经填过的换成新的），把同一条凭证还在等的卡片都改成已填写，然后在后台去连，
     * 连的结果以 Bot 的名义发在最近那张卡片所在的对话里（`secret-filled`），不唤醒 Bot。
     * @param memberId 填的成员
     * @throws 没有这条连接、它的设置里没有引用这个名称时 `not-found`
     */
    async fillSecret(
      connectionId: string,
      name: string,
      value: string,
      memberId: string,
    ): Promise<void> {
      const row = await findConnection(db, connectionId);
      if (!row) throw new AppError("not-found", "没有这条连接，可能已经被删了");
      if (!secretRefs(row.headers).includes(name))
        throw new AppError("not-found", "这条连接已经不需要这个凭证了");
      checkTransport({ url: row.url, headers: row.headers });
      const filledAt = new Date();
      await db.transaction((tx) =>
        upsertSecret(tx, { connectionId, name, value, filledBy: memberId, filledAt }),
      );
      const touched = await updateCards(
        connectionId,
        (part) => part.name === name && part.state === "waiting",
        (part) => ({ ...part, state: "filled", filledBy: memberId, filledAt: filledAt.getTime() }),
      );
      changed();
      const where = touched.at(-1) ?? (await latestCard(connectionId, name));
      void pool
        .connect(connectionId)
        .then(async (outcome) => {
          if (!where || !outcome) return;
          const result: Extract<Part, { kind: "secret-filled" }>["result"] =
            outcome.status === "connected"
              ? { ok: true, tools: outcome.tools }
              : {
                  ok: false,
                  error:
                    outcome.status === "waiting"
                      ? `还缺凭证 ${outcome.missing.join("、")}`
                      : outcome.status === "disabled"
                        ? "连接已停用"
                        : (outcome.error ?? "原因不明"),
                };
          await notes.say({
            chatId: where.chatId,
            botId: where.botId,
            part: {
              kind: "secret-filled",
              memberId,
              connectionId,
              connection: row.name,
              name,
              result,
            },
          });
        })
        .catch((error: unknown) => console.error("填写凭证后去连出错：", error));
    },

    /** 删除 Bot 之后调用：断开已经不在库里的连接（被级联删掉的），把它们还在等的卡片改成不再需要。 */
    async prune(): Promise<void> {
      const ids = new Set(await listConnectionIds(db));
      let any = false;
      for (const id of pool.ids()) {
        if (ids.has(id)) continue;
        any = true;
        pool.forget(id);
        await voidCards(id);
      }
      if (any) changed();
    },

    /** server 启动时调用一次：去连库里全部启用的连接，不等结果。 */
    start: (): Promise<void> => pool.start(),

    /** 断开全部连接，之后不再重连。进程退出前、测试结束时调用。 */
    close: (): Promise<void> => pool.close(),
  };
}

function resultUnavailable() {
  return new AppError(
    "not-found",
    "当前会话没有可读取的结果，可能已过期、已清理或连接授权已变更。",
  );
}
