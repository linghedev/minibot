/**
 * `mcp` 工具在 server 这边的处理函数（D5）：添加、修改、删除、启用停用、重连、要凭证、列出，交给 `connections.service.ts`，
 * 结果写成给模型看的文字。改动了一条连接时结果里带上 `connection`（hub 填进那次工具调用）和这个 Bot 现在能用的全部连接工具
 * （`mcpTools`，runner 随结果换上，同一次任务里加上的连接马上能用）。
 */
import type { McpArgs } from "@minibot/protocol";
import type { Owner, Part } from "@minibot/protocol/api";
import type { CallReply, CallSource } from "#core/hub/hub.ts";
import type {
  ConnectionChange,
  ConnectionsService,
  UsableConnection,
} from "./connections.service.ts";
import type { Outcome } from "./pool.service.ts";
import { statusText } from "./rules.ts";

type ChangeAction = NonNullable<Extract<Part, { kind: "tool" }>["connection"]>["action"];

const ownerWord = (owner: Owner) => (owner.kind === "team" ? "团队共享的" : "你自己的");

// 一次去连的结果给模型怎么说。
function describe(name: string, outcome: Outcome): string {
  if (outcome.status === "connected") return `连接 ${name} 已连上，提供 ${outcome.tools} 个工具。`;
  if (outcome.status === "waiting")
    return `连接 ${name} 在等待凭证：${outcome.missing.join("、")}。已经在你的回复里放了凭证卡片，成员填好后 server 会自动去连，填完的结果会出现在对话里；不要让成员把值发在对话里。`;
  if (outcome.status === "disabled") return `连接 ${name} 已停用。`;
  return `连接 ${name} 连不上：${outcome.error ?? "原因不明"}。用 mcp 的 list 查看当前状态。`;
}

// 改动成功之后的工具结果：去连的结果，加上这次任务里现在就能调用的它的工具。
function changedReply(change: ConnectionChange, action: ChangeAction, text: string): CallReply {
  const ours = change.mcpTools.filter((t) => t.connectionId === change.id).map((t) => t.name);
  const usable = ours.length ? `\n这次任务里现在就可以调用它的工具：${ours.join("、")}。` : "";
  return {
    content: text + usable,
    connection: { action, name: change.name, owner: change.owner },
    mcpTools: change.mcpTools,
  };
}

// `list` 给模型的内容：每条连接几行，值不显示。
function listText(rows: UsableConnection[]): string {
  if (rows.length === 0) return "你还没有能用的连接。";
  return rows
    .map((row) => {
      const lines = [`- ${row.name}（${ownerWord(row.owner)}）`];
      if (row.shadowed) lines.push("  你自己有一条同名的连接，用的是你自己的那条");
      if (row.transport.url) lines.push(`  地址：${row.transport.url}`);
      const names = Object.keys(row.transport.headers);
      if (names.length) lines.push(`  请求头：${names.join("、")}（值不显示）`);
      if (row.secrets.length) lines.push(`  凭证：${row.secrets.join("、")}`);
      lines.push(`  状态：${statusText(row.state)}`);
      if (row.tools.length) lines.push(`  工具：${row.tools.join("、")}`);
      return lines.join("\n");
    })
    .join("\n");
}

/**
 * 建 `mcp` 的处理函数，在 `tools.ts` 里登记。只能操作团队共享的和发起调用的 Bot 自己的连接。
 * @returns 处理函数：返回给模型看的内容；名称不合规、找不到、重名、设置写错时抛 `AppError`，原因交给模型
 */
export function mcpTool(connections: ConnectionsService) {
  return async (source: CallSource, args: McpArgs): Promise<string | CallReply> => {
    if (args.action === "add") {
      const added = await connections.add(source, args);
      return changedReply(
        added,
        "add",
        `已添加${ownerWord(added.owner)}连接 ${added.name}。${describe(added.name, added.outcome!)}`,
      );
    }
    if (args.action === "update") {
      const updated = await connections.update(source, args);
      const renamed = updated.name !== updated.before ? `，改名为 ${updated.name}` : "";
      return changedReply(
        updated,
        "update",
        `已修改连接 ${updated.before}${renamed}。${describe(updated.name, updated.outcome!)}`,
      );
    }
    if (args.action === "remove") {
      const removed = await connections.remove(source, args.name, args.owner);
      return changedReply(
        removed,
        "remove",
        `已删除${ownerWord(removed.owner)}连接 ${removed.name}，它的凭证也一起删了。`,
      );
    }
    if (args.action === "enable" || args.action === "disable") {
      const enabled = args.action === "enable";
      const changed = await connections.setEnabled(source, args.name, args.owner, enabled);
      return changedReply(
        changed,
        args.action,
        enabled
          ? `已启用连接 ${changed.name}。${describe(changed.name, changed.outcome!)}`
          : `已停用连接 ${changed.name}，它的工具不再交给你。`,
      );
    }
    if (args.action === "reconnect") {
      const { name, outcome, mcpTools } = await connections.reconnect(
        source,
        args.name,
        args.owner,
      );
      return { content: `已重新连接 ${name}。${describe(name, outcome)}`, mcpTools };
    }
    if (args.action === "request_secret") {
      const { connection, secret } = await connections.requestSecret(source, args);
      return `已经在你的回复里放了一张凭证卡片（${connection} 的 ${secret}）。成员填好后新值会替换旧值，server 随即重新连接，结果会出现在对话里。不要让成员把值发在对话里。`;
    }
    return listText(await connections.usable(source.botId));
  };
}
