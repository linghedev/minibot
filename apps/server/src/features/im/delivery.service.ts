/**
 * 任务派发只写发送快照。平台的回执和重试在独立队列里完成，不阻塞网页、runner 或其他接入。
 */
import { trace } from "./drafts.repository.ts";
import { reviewMessage, hasNotice } from "./drafts.service.ts";
import { buffer } from "node:stream/consumers";
import type { Part } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { FilesService } from "#features/files/files.service.ts";
import { type Adapter, Rejected, type Outgoing } from "./adapter.ts";
import { source } from "./im.presenter.ts";
import * as repo from "./im.repository.ts";
import * as queue from "./queue.repository.ts";

type Origin = NonNullable<Awaited<ReturnType<typeof queue.origin>>>;
type Output = Patch & { text: string; key: string; kind: queue.Draft["kind"] };
type Patch = Pick<queue.Draft, "messageId" | "runId" | "fileId" | "fileName" | "nextAt">;

/** 只列出实现了文件上传的适配器，实际能否发送仍取决于账号权限和大小限制。 */
export function acceptsFiles(platform: string) {
  return [
    "feishu",
    "telegram",
    "qqbot",
    "wecom",
    "slack",
    "discord",
    "whatsapp_cloud",
    "mattermost",
  ].includes(platform);
}

/** 仅允许向仍获准的原地址写入。 */
export async function enqueueReply(
  tx: Executor,
  origin: Origin,
  item: Output,
  collect?: queue.Draft[],
) {
  const { event, place, app } = origin;
  if (
    !app.credentials ||
    !place.approved ||
    event.version !== app.version ||
    !event.accountId ||
    (!place.group && place.accountId !== event.accountId)
  )
    throw new AppError("conflict", "原群或绑定已失效，请重新确认");
  const snapshot: queue.Draft = {
    ...item,
    source: source(app.platform, place),
    appId: app.id,
    version: event.version,
    placeId: place.id,
    accountId: event.accountId,
    recipient: event.accountId,
    replyTo: event.externalId,
  };
  if (collect) collect.push(snapshot);
  else await queue.schedule(tx, snapshot);
}

/** 只保留最后一次工具调用之后的答复。缺少正文时发送安全提示。 */
export function answer(parts: readonly Part[]) {
  const end = parts.findLastIndex((p) => p.kind === "tool");
  const text = parts
    .slice(end + 1)
    .flatMap((p) => (p.kind === "text" ? [p.text] : []))
    .join("\n")
    .trim();
  if (parts.some((p) => p.kind === "secret" && p.state === "waiting"))
    return "请到 minibot 网页填写凭证。";
  if (
    !text ||
    /\/api\/(?:files|runner|shared)\/|https?:\/\/(?:localhost|127\.0\.0\.1)\b/i.test(text)
  )
    return "已处理，详情见 minibot。";
  return text;
}

/** 由对话服务在派发和收尾事务里调用。网页重试永远作为一个新的网页来源。 */
export const routing = {
  record: queue.recordInput,
  release: queue.releaseInput,
  available: queue.available,
  async start(tx: Executor, runId: string, triggerId: string, replyId: string, placeId?: string) {
    await queue.recordInput(tx, runId, triggerId, placeId ?? null, false);
    if (!placeId) return;
    const origin = await queue.origin(tx, triggerId);
    if (origin && (origin.app.platform === "feishu" || origin.app.platform === "telegram"))
      await enqueueReply(tx, origin, {
        runId,
        messageId: replyId,
        key: runId + ":progress",
        kind: "progress",
        text: "正在处理，发送 /stop 可停止。",
        nextAt: new Date(Date.now() + 1800),
      });
  },
  async finish(
    tx: Executor,
    runId: string,
    replyId: string,
    parts: readonly Part[],
    status: string,
  ) {
    const inputs = await queue.sources(tx, runId);
    if (!inputs.some((s) => s.input.placeId)) return;
    await queue.endProgress(tx, runId);
    const mixed = new Set(inputs.map((i) => i.input.placeId)).size > 1;
    const seen = new Set<string>();
    for (const { place, app, event } of inputs) {
      if (!place || !event || !app || seen.has(place.id)) continue;
      seen.add(place.id);
      if (
        !app.credentials ||
        !place.approved ||
        inputs.some(
          (s) =>
            s.input.placeId === place.id &&
            (!s.event?.accountId ||
              s.event.version !== app.version ||
              (!place.group && s.event.accountId !== place.accountId)),
        )
      )
        continue;
      if (await hasNotice(tx, runId, place.id)) continue;
      if (await queue.hasExplicit(tx, runId, place.id)) {
        if (await queue.progress(tx, runId, place.id))
          await enqueueReply(
            tx,
            { app, place, event },
            {
              runId,
              messageId: replyId,
              key: runId + ":" + place.id + ":settled",
              kind: "status",
              text: "任务已结束，已单独安排回复。",
            },
          );
        continue;
      }
      const ok = status === "succeeded";
      const text = !ok
        ? status === "cancelled"
          ? "任务已停止。"
          : status === "partial"
            ? "回答未完成，详情见 minibot。"
            : "任务失败，详情见 minibot。"
        : mixed
          ? "已处理，详情见 minibot。"
          : answer(parts);
      const base = { runId, messageId: replyId };
      const prefix = runId + ":" + place.id + ":";
      const upload = acceptsFiles(app.platform);
      const webOnly =
        ok && !mixed && !upload && parts.some((p) => p.kind === "deliverable" && !p.removed);
      const chars = Array.from(webOnly ? text + "\n请到 minibot 网页查看成果文件。" : text);
      // A2A 的一次请求只接受一个最终答复，第二个分片没有接收端。
      const batch: queue.Draft[] | undefined =
        ok && !mixed && app.platform !== "a2a" ? [] : undefined;
      const chunk = app.platform === "a2a" || batch ? chars.length : 1900;
      for (let i = 0; i < chars.length; i += chunk)
        await enqueueReply(
          tx,
          { app, place, event },
          {
            ...base,
            kind: mixed || !ok ? "status" : "reply",
            key: prefix + String(i).padStart(9, "0"),
            text: chars.slice(i, i + chunk).join(""),
          },
          batch,
        );
      if (ok && !mixed && upload)
        for (const part of parts) {
          if (part.kind !== "deliverable" || part.removed) continue;
          if (await queue.artifact(tx, runId, part.file.id))
            await enqueueReply(
              tx,
              { app, place, event },
              {
                ...base,
                key: prefix + "file:" + part.file.id,
                kind: "reply",
                text: "",
                fileId: part.file.id,
                fileName: part.file.name,
              },
              batch,
            );
        }
      if (batch) await reviewMessage(tx, app.botId, batch);
    }
  },
  async notice(tx: Executor, triggerId: string, messageId: string) {
    const origin = await queue.origin(tx, triggerId);
    if (!origin) return;
    if (
      origin.app.credentials &&
      origin.place.approved &&
      origin.event.accountId &&
      origin.app.version === origin.event.version
    )
      await enqueueReply(tx, origin, {
        key: triggerId + ":notice",
        messageId,
        kind: "status",
        text: "任务未执行，请在 minibot 检查工作环境和模型。",
      });
    await queue.notified(tx, triggerId);
  },
};

/** 每次实际发送之前重新检查安装版本、账号、群和文件的授权。 */
export async function sendNext(
  db: Db,
  app: repo.Installation,
  adapter: Adapter,
  files: FilesService,
  signal: AbortSignal,
) {
  const row = await db.transaction((tx) => queue.claim(tx, app.id));
  if (!row) return false;
  const settle = async (values: Parameters<typeof queue.result>[2]) => {
    await db.transaction(async (tx) => {
      const updated = await queue.result(tx, row.id, values);
      if (!updated) return;
      const action = {
        sent: "已送达",
        retry: "等待重试",
        failed: "发送失败",
        cancelled: "取消发送",
        unknown: "送达未知",
        queued: "等待发送",
        sending: "发送中",
      }[updated.state];
      await trace(tx, updated, {
        actor: "发送服务",
        actorId: "system",
        at: Date.now(),
        action,
        ...(updated.reason && { text: updated.reason }),
      });
    });
  };
  let attempted = false;
  try {
    let attachment: Outgoing["file"];
    if (row.fileId) {
      if (!row.runId || !(await queue.artifact(db, row.runId, row.fileId)))
        throw new AppError("gone", "成果已删除");
      const file = await files.download(row.fileId);
      attachment = {
        body: new Blob([new Uint8Array(await buffer(file.stream()))]),
        name: file.file.name,
      };
    }
    const p = await queue.authorizedPlace(db, row.id, app.version);
    if (!p || !row.accountId || (!p.group && p.accountId !== row.accountId))
      throw new AppError("gone", "接入或绑定已失效");
    const out: Outgoing = {
      key: row.id,
      peer: p.peer,
      thread: p.thread,
      text: row.text,
      ...(row.kind === "progress" && { progress: true }),
      ...(row.replyTo && { replyTo: row.replyTo }),
      ...(attachment && { file: attachment }),
    };
    if (
      row.runId &&
      (row.kind === "reply" || row.kind === "status") &&
      !row.fileId &&
      (row.key.endsWith(":000000000") || row.key.endsWith(":settled"))
    ) {
      const edit = await queue.progress(db, row.runId, p.id);
      if (edit) out.edit = edit;
    }
    if (
      row.runId &&
      (await queue.sources(db, row.runId)).some(
        (s) => s.input.placeId === p.id && !s.event?.accountId,
      )
    )
      throw new AppError("gone", "成员已解绑");
    if (signal.aborted) throw new AppError("gone", "接入已停止");
    attempted = true;
    const externalId = await adapter.send(out);
    await settle({ state: "sent", externalId, reason: null });
  } catch (error) {
    if (error instanceof Rejected) {
      const retry = error.retryAfter > 0 && row.attempts < 5;
      await settle({
        state: retry ? "retry" : "failed",
        reason: error.message,
        nextAt: new Date(Date.now() + Math.max(error.retryAfter, 1000 * 2 ** row.attempts)),
      });
    } else if (!attempted)
      await settle({
        state: "cancelled",
        reason: error instanceof AppError ? error.message : "发送条件已变化",
      });
    else
      await settle({
        state: "unknown",
        reason: "平台没有返回确认，请先核对原会话",
      });
  }
  return true;
}
