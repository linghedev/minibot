/**
 * 连接（D5）在网页上的文字和分组，不依赖 React：团队设置「连接」、Bot 详情「自己的连接」、对话里的事件行和凭证卡片共用，测试也用。
 * 状态只用 DESIGN.md 用词表里的五个词：已连上、正在连接、等待凭证、已停用、出错。
 */
import type { Bot, Chat, Connection, ConnectionStatus, Part } from "@minibot/protocol/api";
import { zh } from "#lib/text/spacing.ts";

/** 连接状态对应的词。 */
export const CONNECTION_STATUS_TEXT: Record<ConnectionStatus, string> = {
  connected: "已连上",
  connecting: "正在连接",
  waiting: "等待凭证",
  disabled: "已停用",
  error: "出错",
};

/** 连接状态标签的颜色（`Badge` 的 `variant`）：已连上绿、正在连接蓝、等待凭证琥珀、出错红、已停用灰。 */
export const CONNECTION_STATUS_VARIANT = {
  connected: "success",
  connecting: "brand",
  waiting: "attention",
  disabled: "default",
  error: "destructive",
} as const satisfies Record<ConnectionStatus, string>;

/** 第三行：请求头的名称（不带值）；没有时返回 `undefined`。 */
export function namesLine(connection: Pick<Connection, "transport">): string | undefined {
  const names = Object.keys(connection.transport.headers);
  return names.length === 0 ? undefined : `请求头：${names.join("、")}`;
}

/** 还没填的凭证的名称，等待凭证那一行用。 */
export function missingSecrets(connection: Pick<Connection, "secrets">): string[] {
  return connection.secrets.filter((s) => !s.filled).map((s) => s.name);
}

/** 团队设置上的一组：团队共享的，或者某个 Bot 自己的。 */
export type ConnectionGroup =
  | { kind: "team"; connections: Connection[] }
  | { kind: "bot"; botId: string; bot?: Bot | undefined; connections: Connection[] };

/**
 * 按归属分组：先团队共享的（没有也有这一组，显示空状态），再按 server 给的顺序每个有连接的 Bot 一组。
 * @param bots Bot 列表，用来写组头；查不到的 Bot（刚被删）组头只有 id
 */
export function groupConnections(
  connections: readonly Connection[],
  bots: readonly Bot[],
): ConnectionGroup[] {
  const team = connections.filter((c) => c.owner.kind === "team");
  const groups: ConnectionGroup[] = [{ kind: "team", connections: team }];
  for (const connection of connections) {
    const { owner } = connection;
    if (owner.kind !== "bot") continue;
    let group = groups.find((g) => g.kind === "bot" && g.botId === owner.botId);
    if (!group) {
      group = {
        kind: "bot",
        botId: owner.botId,
        bot: bots.find((b) => b.id === owner.botId),
        connections: [],
      };
      groups.push(group);
    }
    group.connections.push(connection);
  }
  return groups;
}

/** 凭证卡片在页面上的锚点：团队设置「到对话里填写」跳过去时地址带着它，卡片据此滚到自己并聚焦输入框。 */
export function secretAnchor(connectionId: string): string {
  return `secret-${connectionId}`;
}

/**
 * 等待凭证的那张卡片在哪个页面：Bot 自己的对话是 Bot 页，群聊是群聊页；对话列表里找不到时返回 `undefined`（不显示跳转）。
 * 地址带着卡片所在的消息（对话页据此一页页往前取，直到这条消息出来），再带上卡片的锚点（卡片据此滚到自己并聚焦输入框）。
 * @param pathOf 拼地址的两个函数（`usePaths()` 的 `botMessage` 和 `chatMessage`）
 */
export function cardHref(
  connection: Pick<Connection, "id" | "card">,
  chats: readonly Chat[],
  pathOf: CardPaths,
): string | undefined {
  const card = connection.card;
  const chat = card && chats.find((c) => c.id === card.chatId);
  if (!chat) return undefined;
  return cardPath(chat, card.messageId, connection.id, pathOf);
}

/** 拼凭证卡片地址要用的两个函数：打开 Bot 的对话或群聊，并滚到某条消息。 */
export type CardPaths = {
  botMessage: (botId: string, messageId: string) => string;
  chatMessage: (chatId: string, messageId: string) => string;
};

/**
 * 一张凭证卡片的地址：打开它所在的对话并滚到那条消息，再滚到卡片上。
 * @param chat 卡片所在的对话
 */
function cardPath(chat: Chat, messageId: string, connectionId: string, pathOf: CardPaths): string {
  const page =
    chat.kind === "bot"
      ? pathOf.botMessage(chat.botId, messageId)
      : pathOf.chatMessage(chat.id, messageId);
  return `${page}#${secretAnchor(connectionId)}`;
}

const ACTION_TEXT = {
  add: "已添加",
  update: "已修改",
  enable: "已启用",
  disable: "已停用",
  remove: "已删除",
} as const;

/**
 * `mcp` 工具改动了连接时对话里的事件行（DESIGN.md「居中的事件行」）：「已添加连接「github」（file-server 自己的）」「已停用连接「github」」。
 * 只有添加时写归属。
 * @param botName 归属是某个 Bot 时它的名称，查不到时写「Bot 自己的」
 * @returns 别的工具、失败、还在执行、`list` 这类没有 `connection` 字段的返回 `undefined`，照常显示成一行工具调用
 */
export function connectionEventText(
  part: Extract<Part, { kind: "tool" }>,
  botName?: string,
): string | undefined {
  const change = part.connection;
  if (part.tool !== "mcp" || part.state !== "ok" || !change) return undefined;
  const text = `${ACTION_TEXT[change.action]}连接「${change.name}」`;
  if (change.action !== "add") return text;
  return `${text}（${change.owner.kind === "team" ? "团队共享" : zh`${botName ?? "Bot"}自己的`}）`;
}

/** `mcp` 的 `request_secret` 成功时不显示那一行工具调用，只显示它加的凭证卡片（DESIGN.md 的工具表）。 */
export function hidesToolLine(part: Extract<Part, { kind: "tool" }>): boolean {
  return part.tool === "mcp" && part.state === "ok" && part.target.startsWith("request_secret");
}

/**
 * 成员填了凭证之后那一行：「小李填写了 GITHUB_TOKEN，连接 github 已连上，提供 12 个工具。」连不上时写原因。
 * @param memberName 填的成员，查不到（已被移除）时写「有人」
 */
export function secretFilledText(
  part: Extract<Part, { kind: "secret-filled" }>,
  memberName?: string,
): string {
  const who = `${memberName ?? "有人"}填写了 ${part.name}`;
  return part.result.ok
    ? `${who}，连接 ${part.connection} 已连上，提供 ${part.result.tools} 个工具。`
    : `${who}，连接 ${part.connection} 没连上：${part.result.error}。`;
}

/**
 * 连接工具那一行参数的预览：`target` 是参数的 JSON，收起时显示前 80 个字符，展开时格式化。
 * @returns `short` 收起时的文字，`full` 展开后的完整参数；没有参数时两个都是空字符串
 */
export function toolArgs(target: string): { short: string; full: string } {
  if (!target || target === "{}") return { short: "", full: "" };
  let full = target;
  try {
    full = JSON.stringify(JSON.parse(target), null, 2);
  } catch {
    // 截断过的 JSON 解析不了，原样显示
  }
  return { short: target.length > 80 ? `${target.slice(0, 80)}…` : target, full };
}
