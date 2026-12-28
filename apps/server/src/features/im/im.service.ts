/**
 * 安装和连接生命周期。每个接入独立接收、消费收件箱和投递结果，断开时取消旧实例。
 * 只返回脱敏配置，校验失败不替换现有账号。
 */
import { randomUUID } from "node:crypto";
import type { CallArgs } from "@minibot/protocol";
import {
  eventOnly,
  imLabel,
  imPlatforms,
  type ImApp,
  type ScanPlatform,
  type ImCredentials,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { MessagesService } from "#features/chats/messages.service.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import type { FilesService } from "#features/files/files.service.ts";
import type { AttachmentsService } from "#features/files/attachments.service.ts";
import { type Adapter, type Connect, Rejected } from "./adapter.ts";
import { connectChannel } from "./channels.ts";
import { telegram } from "./telegram.ts";
import { feishu } from "./feishu.ts";
import { createInbox, scopeOf } from "./inbox.service.ts";
import { acceptsFiles, routing, sendNext, enqueueReply } from "./delivery.service.ts";
import { createScans } from "./scan.service.ts";
import { createDrafts } from "./drafts.service.ts";
import { currentDraft, hasDraft, insertDraft } from "./drafts.repository.ts";
import { receipt, source, timeline } from "./im.presenter.ts";
import * as repo from "./im.repository.ts";
import * as queue from "./queue.repository.ts";

const connect: Connect = (c, id) =>
  c.platform === "telegram"
    ? telegram(c.secret)
    : c.platform === "feishu"
      ? feishu(c.appId, c.secret, c.lark)
      : connectChannel(c.platform, id, c.fields);
type Instance = {
  app: repo.Installation;
  controller: AbortController;
  state: ImApp["state"];
  error?: string;
  hook?: NonNullable<Adapter["hook"]>;
  tasks: Set<Promise<void>>;
};
/** 服务端装配的网关实例。 */
export type ImService = ReturnType<typeof createImService>;

/** start 只在 server 启动时调用一次，测试通过 connect 注入模拟平台。 */
export function createImService(deps: {
  db: Db;
  runs: RunsService;
  messages: MessagesService;
  files: FilesService;
  attachments: AttachmentsService;
  connect?: Connect | undefined;
}) {
  const { db, runs, files, attachments } = deps;
  const open = deps.connect ?? connect;
  const inbox = createInbox(db, runs, attachments, deps.messages);
  const live = new Map<string, Instance>();
  async function view(app: repo.Installation, memberId: string): Promise<ImApp> {
    const current = live.get(app.id);
    const profile = await repo.setup(db, app, scopeOf(app), memberId, eventOnly(app.platform));
    return {
      id: app.id,
      botId: app.botId,
      platform: app.platform,
      name: app.name,
      ...(app.url && { url: app.url }),
      state: app.credentials ? (current?.state ?? "connecting") : "off",
      ...(current?.error && { error: current.error }),
      bound: profile.bound,
      ...(profile.last && { lastReceived: profile.last.getTime() }),
      places: profile.places.map((p) => ({ ...source(app.platform, p), approved: p.approved })),
    };
  }
  function stop(id: string) {
    const instance = live.get(id);
    live.delete(id);
    instance?.controller.abort();
    return instance?.tasks ?? [];
  }
  function activate(app: repo.Installation, adapter?: Adapter) {
    const credentials = app.credentials;
    if (!credentials) return;
    stop(app.id);
    const instance: Instance = {
      app,
      controller: new AbortController(),
      state: "connecting",
      tasks: new Set(),
    };
    live.set(app.id, instance);
    if (!imPlatforms.includes(app.platform)) {
      instance.state = "error";
      instance.error = "该平台已暂停，请断开旧连接";
      return;
    }
    const signal = instance.controller.signal;
    let online = false;
    function state(ready: boolean, error?: string) {
      online = ready;
      instance.state = ready ? "ready" : error ? "error" : "connecting";
      if (error) instance.error = error;
      else delete instance.error;
    }
    function work(fn: () => Promise<boolean>, interval: number) {
      let running = false;
      function tick() {
        if (signal.aborted || running || !online) return;
        running = true;
        const task = (async () => {
          for (let i = 0; i < 20 && !signal.aborted; i++) if (!(await fn())) break;
        })()
          .then(() => {
            if (online && instance.error === "处理消息失败，正在重试") state(true);
          })
          .catch(() => {
            instance.state = "error";
            instance.error = "处理消息失败，正在重试";
          })
          .finally(() => {
            running = false;
            instance.tasks.delete(task);
          });
        instance.tasks.add(task);
      }
      const timer = setInterval(tick, interval);
      timer.unref();
      signal.addEventListener("abort", () => clearInterval(timer), { once: true });
      tick();
    }
    async function start() {
      try {
        if (!credentials) return;
        const client = adapter ?? (await open(credentials, app.botId));
        if (signal.aborted) return;
        if (client.identity !== app.identity)
          throw new AppError("conflict", "账号已变更，请重新接入");
        if (client.hook) instance.hook = client.hook;
        work(() => inbox.processNext(app, client, signal), 500);
        work(() => sendNext(db, app, client, files, signal), 600);
        await client.listen({
          signal,
          cursor: app.cursor,
          state,
          receive: async (event) => {
            if (!signal.aborted) await inbox.receive(app, client, event);
          },
          stop: async (id, sender, peer, messageId) =>
            !signal.aborted && inbox.stop(app, id, sender, peer, messageId),
          advance: (cursor) => repo.advance(db, app, cursor),
        });
      } catch (error) {
        delete instance.hook;
        if (signal.aborted) return;
        state(
          false,
          error instanceof AppError || error instanceof Rejected
            ? error.message
            : "连接失败，正在重试",
        );
        const timer = setTimeout(() => {
          if (!signal.aborted)
            void repo
              .installation(db, app.id, app.version)
              .then((value) => {
                if (!signal.aborted) activate(value);
              })
              .catch(() => undefined);
        }, 30000);
        timer.unref();
        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      }
    }
    const task = start().finally(() => instance.tasks.delete(task));
    instance.tasks.add(task);
  }
  async function save(botId: string, c: ImCredentials, memberId: string) {
    await repo.botChat(db, botId);
    const adapter = await open(c, botId).catch((error: unknown) => {
      if (error instanceof AppError) throw error;
      throw new AppError(
        "invalid",
        error instanceof Rejected ? error.message : "连接失败，请检查网络、凭证和机器人权限",
      );
    });
    const app = await db
      .transaction((tx) =>
        repo.saveApp(tx, {
          botId,
          platform: c.platform,
          identity: adapter.identity,
          credentials: c,
          name: adapter.name,
          url: adapter.url ?? null,
          version: randomUUID(),
        }),
      )
      .catch((error: unknown) => {
        if (error instanceof AppError) throw error;
        throw new AppError("conflict", "保存连接失败，请重试");
      });
    activate(app, adapter);
    return view(app, memberId);
  }
  const scans = createScans(save);
  return {
    save,
    ...createDrafts(db),
    async hook(botId: string, key: string, request: Request) {
      const instance = [...live.values()].find(
        (i) => i.app.botId === botId && i.app.platform === key,
      );
      if (!instance?.hook || instance.controller.signal.aborted)
        return new Response(null, { status: 404 });
      if (instance.state === "connecting") return new Response(null, { status: 503 });
      try {
        return await instance.hook(request);
      } catch (error) {
        return new Response(null, {
          status: error instanceof AppError && error.kind === "conflict" ? 409 : 400,
        });
      }
    },
    async list(memberId: string) {
      return Promise.all((await repo.installations(db)).map((app) => view(app, memberId)));
    },
    async scan(botId: string, memberId: string, platform: ScanPlatform) {
      await repo.botChat(db, botId);
      return scans.start(botId, memberId, platform);
    },
    poll: scans.poll,
    verify: scans.verify,
    cancel: scans.cancel,
    async code(id: string, memberId: string) {
      return inbox.code(await repo.installation(db, id), memberId);
    },
    async unbind(id: string, memberId: string) {
      const app = (await repo.installations(db)).find((a) => a.id === id);
      if (!app) throw new AppError("not-found", "没有这条连接");
      await db.transaction((tx) => repo.unbind(tx, scopeOf(app), memberId));
    },
    async approve(id: string, approved: boolean) {
      await db.transaction(async (tx) => {
        const p = await repo.place(tx, id);
        await repo.installation(tx, p.appId);
        await repo.approve(tx, id, approved);
      });
    },
    async disconnect(id: string) {
      await db.transaction((tx) => repo.disconnect(tx, id, randomUUID()));
      stop(id);
    },
    async outbound(runId: string, botId: string, callId: string | undefined, args: CallArgs["im"]) {
      return db.transaction(async (tx) => {
        const messageId = await queue.lockReply(tx, runId, botId);
        const inputs = await queue.sources(tx, runId);
        const external = inputs.filter((s) => s.input.placeId);
        const targets = [];
        for (const { place, app, name } of await queue.destinations(tx, botId)) {
          if (
            eventOnly(app.platform) ||
            app.platform === "a2a" ||
            (!place.group && !place.accountId)
          )
            continue;
          const event = external.length
            ? external.find((s) => s.input.placeId === place.id)?.event
            : await queue.latest(tx, place.id, app.version);
          if (
            !event?.accountId ||
            event.version !== app.version ||
            (!place.group && place.accountId !== event.accountId)
          )
            continue;
          const label = imLabel(source(app.platform, place));
          const destination = place.group ? label : label + " · " + name;
          if (args.action === "list") {
            targets.push({
              target: place.id,
              name: destination,
              text: true,
              files: acceptsFiles(app.platform) ? "支持" : "不支持",
            });
            continue;
          }
          if (args.target !== place.id || !callId) continue;
          if (args.action === "draft") {
            const draft = await insertDraft(tx, {
              runId,
              messageId,
              callId: args.toolCallId,
              eventId: event.id,
              approvalRevision: place.approvalRevision,
              account: app.name,
              name: destination,
              text: args.text,
            });
            if (!(await currentDraft(tx, draft.id)))
              throw new AppError("conflict", "当前任务或接收方不能创建外发草稿");
            return draft;
          }
          if (await hasDraft(tx, runId, place.id))
            throw new AppError("conflict", "该目标已有草稿，请由成员在原对话核对并确认发送");
          if (args.fileId && !acceptsFiles(app.platform))
            throw new AppError("invalid", "该平台只支持发送文字，请到 minibot 网页查看成果文件");
          const base = { messageId, runId, kind: "explicit" as const };
          const key = "tool:" + runId + ":" + callId;
          await enqueueReply(tx, { place, app, event }, { ...base, text: args.text, key });
          if (args.fileId) {
            const file = await queue.artifact(tx, runId, args.fileId);
            if (!file) throw new AppError("invalid", "只能发送本次任务已交付的成果");
            await enqueueReply(
              tx,
              { place, app, event },
              { ...base, text: "", fileId: file.id, fileName: file.name, key: key + ":file" },
            );
          }
          return;
        }
        if (args.action !== "list")
          throw new AppError("invalid", "目标无效或未授权，请用 list 检查可用会话");
        return targets;
      });
    },
    async receipts(botId: string) {
      return (await queue.receipts(db, botId)).map((r) => receipt(r.row));
    },
    async history(placeId: string) {
      return timeline(await queue.history(db, placeId));
    },
    async reply(messageId: string, text: string, requestId: string) {
      await db.transaction(async (tx) => {
        const from = await queue.origin(tx, messageId);
        if (!from?.place.group) throw new AppError("not-found", "没有可回复的原群");
        await enqueueReply(tx, from, {
          key: "web:" + requestId,
          kind: "explicit",
          text,
          messageId,
        });
      });
    },
    retry: (id: string) =>
      db.transaction(async (tx) => {
        const row = await queue.retry(tx, id);
        await repo.installation(tx, row.appId, row.version);
        const target = await repo.place(tx, row.placeId);
        if (
          !row.accountId ||
          !target.approved ||
          (!target.group && target.accountId !== row.accountId)
        )
          throw new AppError("conflict", "原目标已停用，无法补发");
      }),
    async start() {
      await queue.recover(db);
      for (const row of await queue.stored(db))
        if (row.id) await db.transaction((tx) => routing.notice(tx, row.id!, row.id!));
      for (const app of await repo.installations(db)) activate(app);
    },
    removed(botId: string) {
      for (const [id, l] of live) if (l.app.botId === botId) stop(id);
    },
    async close() {
      scans.close();
      await Promise.allSettled([...live.keys()].flatMap((id) => [...stop(id)]));
    },
  };
}
