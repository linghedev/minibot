/**
 * 私聊兑换一次性码，已绑定成员才能触发任务。未批准的群只记录地址，不记录消息。
 * 平台确认只等收件写库，附件下载和唤醒在后面的队列完成。
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ATTACHMENTS_MAX } from "@minibot/protocol";
import { eventOnly, platformName } from "@minibot/protocol/api";
import type { MessagesService } from "#features/chats/messages.service.ts";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import { cleanFileName } from "#features/files/file-name.ts";
import type { Adapter, Incoming } from "./adapter.ts";
import { source } from "./im.presenter.ts";
import * as repo from "./im.repository.ts";
import * as queue from "./queue.repository.ts";

/** Telegram 按平台认人，飞书 open_id 仅在原安装内有效。 */
export const scopeOf = (app: repo.Installation) =>
  app.platform === "telegram" ? "telegram" : app.id;
const digest = (code: string) => createHash("sha256").update(code).digest("hex");

/** 服务端按安装限速，验证码只在生成时向本人返回一次。 */
export function createInbox(
  db: Db,
  runs: RunsService,
  attachments: AttachmentsService,
  messages: MessagesService,
) {
  const limits = new Map<string, { until: number; count: number }>();
  async function code(app: repo.Installation, memberId: string) {
    if (eventOnly(app.platform)) throw new AppError("invalid", "通知来源不支持成员绑定");
    const value = "MB-" + randomBytes(8).toString("hex").toUpperCase();
    const expiresAt = Date.now() + 600000;
    await repo.setCode(db, {
      appId: app.id,
      memberId,
      hash: digest(value),
      expiresAt: new Date(expiresAt),
    });
    return { code: value, expiresAt };
  }
  async function stop(
    app: repo.Installation,
    id: string,
    sender: string,
    peer: string,
    messageId: string,
  ) {
    const account = await repo.binding(db, scopeOf(app), sender);
    if (!account) return false;
    const task = await queue.stoppable(db, app.id, app.version, id, peer, messageId, account.id);
    if (!task) return false;
    const inputs = await queue.sources(db, task.runId);
    if (
      !inputs.length ||
      inputs.some((s) => s.event?.accountId !== account.id || s.place?.id !== task.placeId)
    )
      return false;
    return runs.stop(task.runId);
  }
  async function receive(app: repo.Installation, adapter: Adapter, event: Incoming) {
    const { peer, thread, sender, group, externalId } = event;
    const scope = scopeOf(app);
    const text = event.text.replaceAll("\0", "").trim();
    const command = text.replace(/^\/start\s+/i, "").toUpperCase();
    if (eventOnly(app.platform)) {
      if (command.startsWith("MB-") || !text) return;
      const chatId = await repo.botChat(db, app.botId);
      const notice = await db.transaction(async (tx) => {
        await repo.installation(tx, app.id, app.version);
        const p = await repo.remember(tx, {
          appId: app.id,
          group: false,
          thread,
          peer,
          name: event.name,
          approved: false,
        });
        const received = await queue.enqueue(tx, {
          placeId: p.id,
          externalId,
          version: app.version,
          state: "notified",
        });
        if (!received) return;
        const message = await messages.write(tx, {
          chatId,
          botId: app.botId,
          part: {
            kind: "notice",
            text:
              platformName(app.platform) + " 通知 · " + event.name + "\n" + text.slice(0, 20000),
          },
        });
        await queue.linkNotice(tx, received.id, message.id);
        return message;
      });
      if (notice) messages.publish(notice);
      return;
    }
    const account = await repo.binding(db, scope, sender);
    const hint = async (message: string) => {
      await adapter
        .send({ peer, thread, text: message, key: randomUUID(), replyTo: externalId })
        .catch(() => undefined);
    };
    if (command.startsWith("MB-")) {
      if (group) return;
      const prev = limits.get(app.id);
      const limit =
        prev && prev.until > Date.now() ? prev : { until: Date.now() + 60000, count: 0 };
      limits.set(app.id, limit);
      if (++limit.count > 30) return;
      const ok = await db.transaction((tx) =>
        repo.redeem(tx, app.id, scope, digest(command), sender),
      );
      await hint(
        ok
          ? "绑定成功。在这里发给 Bot 的消息，整个团队都能在 minibot 网页看到。请发一条消息测试。"
          : "绑定码已失效或账号已绑定，请在 minibot 检查绑定或重新生成。",
      );
      return;
    }
    if (!account || text === "/start") {
      if (!group)
        await hint(
          account
            ? "已绑定，可以直接发送消息。"
            : "请在 minibot 的设置里生成绑定码，再私聊发送给我。",
        );
      return;
    }
    const place = await repo.remember(
      db,
      {
        appId: app.id,
        group,
        thread,
        peer,
        name: event.name,
        topic: event.topic,
        approved: !group,
        ...(!group && { accountId: account.id }),
      },
      group && !!adapter.groupName,
    );
    if (group && adapter.groupName && !place.approved)
      void adapter
        .groupName(peer)
        .then((name) => (name ? repo.rename(db, place.id, name) : undefined))
        .catch(() => undefined);
    if (!place.approved) return;
    if (/^(?:@\S+\s+)?\/stop$/i.test(text)) {
      const runId = await queue.active(db, app, place.id, account.id);
      if (runId) {
        const sources = await queue.sources(db, runId);
        if (
          sources.length &&
          sources.every(
            (s) =>
              s.event?.accountId === account.id &&
              s.event.version === app.version &&
              s.app?.version === app.version &&
              s.place?.id === place.id &&
              s.place.approved,
          )
        ) {
          await runs.stop(runId);
          return;
        }
      }
      await hint("没有可在这里停止的任务，请到 minibot 网页查看。");
      return;
    }
    if (!text && !event.media?.length) return;
    const received = await queue.enqueue(db, {
      placeId: place.id,
      version: app.version,
      externalId,
      accountId: account.id,
      payload: {
        text,
        ...(event.quote && { quote: event.quote }),
        ...(event.media && { media: event.media }),
      },
    });
    // 同步请求需要立即答复，已去重的消息不会再产生新的任务结果。
    if (!received && app.platform === "a2a") throw new AppError("conflict", "请求已经处理过");
  }
  async function processNext(app: repo.Installation, adapter: Adapter, signal: AbortSignal) {
    const item = await queue.nextInput(db, app.id);
    if (!item) return false;
    const { event, account, place } = item;
    const payload = event.payload;
    if (
      !payload ||
      event.version !== app.version ||
      !account ||
      !place.approved ||
      (!place.group && place.accountId !== account.id)
    ) {
      await queue.discard(db, event.id);
      return true;
    }
    const ids: string[] = [];
    try {
      if ((payload.media?.length ?? 0) > ATTACHMENTS_MAX)
        throw new AppError("invalid", "附件数量超过限制");
      for (const { key, image, name } of payload.media ?? []) {
        const res = await adapter.download(key, event.externalId, image);
        if (!res.ok || !res.body) throw new AppError("invalid", "附件下载失败");
        const uploaded = await attachments.upload({
          name: cleanFileName(name) ?? "附件",
          size: Number(res.headers.get("content-length") ?? NaN),
          body: res.body,
          memberId: account.memberId,
        });
        ids.push(uploaded.id);
      }
    } catch {
      await db.transaction(async (tx) => {
        await queue.discard(tx, event.id);
        await queue.schedule(tx, {
          key: event.id + ":attachment",
          appId: app.id,
          version: event.version,
          placeId: place.id,
          source: source(app.platform, place),
          accountId: account.id,
          replyTo: event.externalId,
          text: "附件无法下载或超过大小限制，请在网页重新上传。",
          kind: "status",
        });
      });
      return true;
    }
    if (signal.aborted) return false;
    const chatId = await repo.botChat(db, app.botId);
    await runs.dispatch({
      chatId,
      text: payload.text,
      author: { kind: "member", id: account.memberId },
      attachments: ids,
      replyTo: payload.quote ? await queue.quoteId(db, place.id, payload.quote) : undefined,
      external: {
        source: source(app.platform, place),
        async stored(tx, id) {
          await repo.installation(tx, app.id, app.version);
          if (!(await repo.place(tx, place.id)).approved) throw new AppError("gone", "该群已停用");
          await queue.linkInput(tx, event.id, id);
        },
      },
    });
    return true;
  }
  return { receive, code, processNext, stop };
}
