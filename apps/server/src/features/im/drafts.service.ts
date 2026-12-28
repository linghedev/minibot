/** 外发前冻结目标，确认时只允许修改正文。重写使用独立会话，结果回到同一份草稿。 */
import { randomUUID } from "node:crypto";
import { docArgsSchema, type DocArgs } from "@minibot/protocol";
import {
  imLabel,
  type DraftAction,
  type DraftInbox,
  type DraftPolicy,
  type Member,
} from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { MessagesService } from "#features/chats/messages.service.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import type { DocsService } from "#features/docs/docs.service.ts";
import * as repo from "./drafts.repository.ts";
import { schedule, type Draft } from "./queue.repository.ts";

const defaults: DraftPolicy = { reply: true, notice: true, document: true };
type Row = repo.Row;
function record(
  row: Pick<Row, "history" | "botId" | "botName">,
  action: string,
  text?: string,
  member?: Member,
) {
  row.history.push({
    at: Date.now(),
    actor: member?.name ?? row.botName,
    actorId: member?.id ?? row.botId,
    action,
    ...(text && { text }),
  });
}
async function hold(
  tx: Executor,
  runId: string,
  kind: keyof DraftPolicy,
  target: string,
  text: string,
  key: string,
  deliveries: Draft[],
  document: Row["document"],
) {
  const origin = await repo.origin(tx, runId);
  if (!origin) throw new AppError("gone", "来源任务已移除");
  const row = {
    ...origin,
    runId,
    kind,
    target,
    text,
    key,
    deliveries,
    document,
    placeId: deliveries[0]?.placeId ?? null,
    history: [],
  };
  record(row, "起草", text);
  await repo.insert(tx, row);
}
/** 同一次发送的正文与附件一起等待确认。 */
export async function reviewMessage(tx: Executor, botId: string, items: Draft[]) {
  const first = items[0]!;
  const kind = first.kind === "reply" ? "reply" : "notice";
  if (!((await repo.readPolicy(tx, botId)) ?? defaults)[kind]) {
    for (const item of split({ deliveries: items, text: first.text })) await schedule(tx, item);
    return false;
  }
  const target = imLabel(first.source) + (first.source.group ? "" : " · " + first.source.name);
  await hold(tx, first.runId!, kind, target, first.text, first.key, items, null);
  return true;
}
/** 判断收尾时是否已另行安排外发。 */
export async function hasNotice(tx: Executor, runId: string, placeId: string) {
  return !!(await repo.explicit(tx, runId, placeId));
}
// 单个文字改动保留节点、版本与操作类型，成员只需要校对要发布的文字。
function textChange(args: DocArgs) {
  if (args.op !== "patch" || args.ops.length !== 1) return;
  const op = args.ops[0]!;
  if (op.op === "replace" || op.op === "insert")
    return { label: "内容", text: op.source, apply: (source: string) => [{ ...op, source }] };
  if (op.op !== "configure" && op.op !== "updateNode") return;
  if (op.op === "updateNode" && op.unset?.length) return;
  const entries = Object.entries(op.set);
  if (entries.length !== 1) return;
  const [key, text] = entries[0]!;
  if (typeof text !== "string" || !text.trim()) return;
  const label = key === "title" ? "标题" : key === "summary" ? "摘要" : "正文";
  return { label, text, apply: (value: string) => [{ ...op, set: { [key]: value } }] };
}
function docBody(args: DocArgs) {
  if (args.op === "deliver" || args.op === "publish") return args.summary;
  if (args.op === "patch") return textChange(args)?.text ?? JSON.stringify(args.ops, null, 2);
  return undefined;
}
function editedDocument(row: Row) {
  const args = row.document!.args;
  let input: unknown;
  try {
    input =
      args.op === "patch"
        ? { ...args, ops: textChange(args)?.apply(row.text) ?? JSON.parse(row.text) }
        : args.op === "deliver" || args.op === "publish"
          ? { ...args, summary: row.text }
          : {
              ...args,
              ...JSON.parse(row.text),
              op: args.op,
              docId: "docId" in args ? args.docId : undefined,
            };
  } catch {
    throw new AppError("invalid", "请检查文档更新的 JSON 格式");
  }
  const result = docArgsSchema.safeParse(input);
  if (!result.success) throw new AppError("invalid", "文档更新格式或长度不符合要求，请核对正文");
  return result.data;
}
/** 只接收当前重写任务最后的正文。失败时保留原稿供再次处理。 */
export async function finishRewrite(tx: Executor, session: string, text?: string) {
  const row = await repo.rewriting(tx, session);
  if (!row) return;
  row.state = "pending";
  row.rewrite = null;
  const old = row.text;
  if (text) row.text = text;
  let valid = !!text && !text.includes("\0") && text.length <= 200000;
  if (valid && row.document) {
    try {
      editedDocument(row);
    } catch {
      valid = false;
    }
  }
  if (!valid) row.text = old;
  record(row, valid ? "重写" : "重写未完成，保留原稿", valid ? text : undefined);
  await repo.update(tx, row);
}
function split(row: Pick<Row, "deliveries" | "text">) {
  const first = row.deliveries[0]!;
  const chars = Array.from(row.text);
  const size = first.source.platform === "a2a" ? chars.length : 1900;
  const parts: Draft[] = [];
  for (let i = 0; i < chars.length; i += size)
    parts.push({
      ...first,
      text: chars.slice(i, i + size).join(""),
      key:
        i === 0
          ? first.key
          : first.key.replace(/:000000000$/, "") + ":" + String(i).padStart(9, "0"),
    });
  return [...parts, ...row.deliveries.slice(1)];
}
/** 通过文档与写操作共用一个事务，外发消息则在确认事务中进入平台队列。 */
export function createDraftsService(
  db: Db,
  runs: RunsService,
  docs: DocsService,
  messages: MessagesService,
) {
  return {
    async list(): Promise<DraftInbox> {
      const { rows, settings, receipts } = await repo.list(db);
      const byKey = new Map(receipts.map((r) => [r.key, r]));
      return {
        bots: settings.map((b) => ({ ...b, policy: b.policy ?? defaults })),
        items: rows.map(
          ({
            id,
            botId,
            botName,
            chatId,
            chatName,
            kind,
            target,
            text,
            state,
            history,
            deliveries,
            document,
          }) => ({
            id,
            botId,
            botName,
            chatId,
            chatName,
            kind,
            target,
            text,
            state,
            history,
            ...(document &&
              "docId" in document.args &&
              document.args.docId && { docId: document.args.docId }),
            files: deliveries.flatMap((d) => (d.fileName ? [d.fileName] : [])),
            receipts: deliveries.flatMap((d) => {
              const r = byKey.get(d.key);
              return r ? [{ state: r.state, reason: r.reason }] : [];
            }),
          }),
        ),
      };
    },
    async configure(id: string, policy: DraftPolicy) {
      if (!(await repo.privateChat(db, id))) throw new AppError("not-found", "没有这个 Bot");
      await repo.configure(db, id, policy);
    },
    async reviewDoc(botId: string, runId: string, callId: string, args: DocArgs) {
      if (
        args.op !== "deliver" &&
        args.op !== "publish" &&
        args.op !== "patch" &&
        args.op !== "progress" &&
        args.op !== "undo" &&
        args.op !== "restoreVersion" &&
        args.op !== "bind" &&
        args.op !== "promote"
      )
        return false;
      if (!((await repo.readPolicy(db, botId)) ?? defaults).document) return false;
      const doc = await repo.document(db, args.docId);
      if (!doc || (!doc.deliveredAt && args.op !== "deliver" && args.op !== "publish"))
        return false;
      const summary = args.op === "deliver" || args.op === "publish";
      const text =
        docBody(args) ||
        (summary ? doc.manifest.summary || doc.manifest.title : JSON.stringify(args, null, 2));
      await hold(
        db,
        runId,
        "document",
        doc.manifest.title +
          " · 第 " +
          doc.seq +
          " 版 · " +
          (summary ? "发布摘要" : (textChange(args)?.label ?? "文档更新（JSON）")),
        text,
        "doc:" + runId + ":" + callId,
        [],
        { args, seq: doc.seq },
      );
      return true;
    },
    async act(id: string, member: Member, action: DraftAction) {
      const result = await db.transaction(async (tx) => {
        const row = await repo.lock(tx, id);
        if (!row) throw new AppError("not-found", "没有这份草稿");
        if (
          row.history.length !== action.version ||
          (row.state !== "pending" && !(row.state === "rewriting" && action.action === "discard"))
        )
          throw new AppError("conflict", "草稿已变化，请重新查看");
        if ("text" in action && row.text !== action.text) {
          row.text = action.text;
          if (row.document) editedDocument(row);
          record(row, "修改", row.text, member);
        }
        if (action.action === "discard") {
          row.state = "discarded";
          row.rewrite = null;
          record(row, "丢弃", undefined, member);
        } else if (action.action === "return") {
          const chatId = await repo.privateChat(tx, row.botId);
          if (!chatId) throw new AppError("gone", "原 Bot 已移除");
          row.state = "rewriting";
          row.rewrite = "rewrite-" + randomUUID();
          record(row, "退回", action.note, member);
          await repo.update(tx, row);
          return {
            chatId,
            sessionId: row.rewrite,
            text:
              "请按修改意见重写下列草稿。只回复新正文，保留原格式，不调用工具，不要发送。\n目标：" +
              row.target +
              "\n修改意见：" +
              action.note +
              "\n原稿：\n" +
              row.text,
          };
        } else if (action.action === "approve") {
          row.state = "approved";
          record(row, "通过", undefined, member);
          if (row.document) {
            const args = editedDocument(row);
            record(row, "已发布", row.text, member);
            return { args, row, seq: row.document.seq };
          }
          row.deliveries = split(row);
          for (const item of row.deliveries) await schedule(tx, item);
          record(row, "加入发送队列", row.text, member);
        }
        await repo.update(tx, row);
      });
      if (!result) return;
      if (result.row) {
        let message: import("@minibot/protocol/api").Message | undefined;
        await docs.execute(result.row.botId, result.args, undefined, async (tx, seq, card) => {
          const current = await repo.lock(tx, id);
          if (
            current?.state !== "pending" ||
            current.history.length !== action.version ||
            seq !== result.seq
          )
            throw new AppError("conflict", "草稿或文档已变化，请重新核对");
          await repo.update(tx, result.row);
          if (card)
            message = await messages.write(tx, {
              chatId: current.chatId,
              botId: current.botId,
              part: card,
            });
        });
        if (message) messages.publish(message);
        return;
      }
      let started = false;
      try {
        const request = await runs.dispatch({
          ...result,
          author: { kind: "member", id: member.id },
          steer: false,
        });
        started = request?.woken[0]?.outcome === "started";
      } finally {
        if (!started) await db.transaction((tx) => finishRewrite(tx, result.sessionId));
      }
      if (!started) throw new AppError("conflict", "未能启动重写，请检查 Bot 的工作环境和模型");
    },
  };
}
/** 路由与工具共用服务。 */
export type DraftsService = ReturnType<typeof createDraftsService>;
