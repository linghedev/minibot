/**
 * 团队文档的统一入口。Bot 可以自主创建和维护，只有正式交付才进入资料库并发送聊天卡片。
 * 人类通过授权控件参与业务，在管理入口处理交接、回收站、分享和离线副本。
 */
import { loadSnapshot, portableDoc, progressPatch, type DocSnapshot } from "@minibot/doc";
import { markdownDoc, packDoc } from "@minibot/doc/archive";
import type { DocArgs } from "@minibot/protocol";
import type { Api, ApiBody, Member, Part, WriteScope } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { RunsService } from "#features/chats/runs.service.ts";
import type { DeliverablesService } from "#features/files/deliverables.service.ts";
import { type Models, modelProblem } from "#core/llm/llm.ts";
import { createShortText } from "#core/llm/short-text.ts";
import { recordSuggestion } from "#features/usage/usage.repository.ts";
import { findBot } from "#features/bots/bots.repository.ts";
import { findSettingsRow } from "#features/settings/settings.repository.ts";
import { actionRepo } from "./actions.repository.ts";
import { createActionsService } from "./actions.service.ts";
import { createAssetsService } from "./assets.service.ts";
import { createChangesService, prepareDraft } from "./changes.service.ts";
import { createSharesService } from "./shares.service.ts";
import { createReadsService } from "./reads.service.ts";
import { docRepo, type Author } from "./docs.repository.ts";
import { dataRepo } from "./data.repository.ts";
import { presentDoc } from "./docs.presenter.ts";
import { active, canWrite, canManageData, digest, validate } from "./validation.ts";

const conflict = () => new AppError("conflict", "权限或绑定已经变更，请重新打开后核对");
type Manage = ApiBody<"POST /api/docs/:id/manage">;
type Delivery = Extract<DocArgs, { op: "deliver" | "publish" }>;

/** 服务层只依赖已经认证的身份，不接受模型或访问者提供其他操作者。 */
export function createDocsService({
  models,
  db,
  events,
  runs,
  hub,
  deliverFile,
  routineChanged,
}: {
  models: Models;
  db: Db;
  events: Events;
  runs: RunsService;
  hub: Hub;
  deliverFile: DeliverablesService["deliver"];
  routineChanged: (id: string) => void;
}) {
  const suggestText = createShortText(models, 8192);
  const editors = new Map<
    string,
    { doc: string; name: string; nodeId: string; paragraph: number | undefined; until: number }
  >();
  const actions = createActionsService(db, events, runs);
  const changes = createChangesService(db, events, actions);
  const assets = createAssetsService(db, events, changes);
  const reads = createReadsService(db);
  const shares = createSharesService(db, actions);
  const libraryChanged = () => events.publish({ type: "changed", resource: "deliverables" });

  async function permissions(id: string): Promise<WriteScope[]> {
    return db.transaction(
      async (tx) => {
        const row = await docRepo.get(tx, id);
        active(row);
        const sets = await dataRepo.bindings(tx, id);
        return [
          { access: row.access, etag: digest([id, row.access]), shared: false, columns: [] },
          ...sets.map(({ alias, data }) => ({
            datasetId: alias,
            shared: !data.owner,
            access: data.access,
            columns: Object.keys(data.columns),
            etag: digest([data.id, data.columns, data.access]),
          })),
        ];
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }
  async function manage(id: string, input: Manage, botId?: string) {
    const seq = await db.transaction(async (tx) => {
      const dataset = input.op === "permissions" ? input.datasetId : undefined;
      const [source] = dataset ? await dataRepo.bindings(tx, id, [dataset]) : [];
      if (source) await dataRepo.lock(tx, [source.data.id]);
      const row = await docRepo.get(tx, id, true);
      if (botId) canWrite(row.access, botId);
      if (input.op === "purge") {
        if (botId || !row.trashedAt || input.title !== row.manifest.title)
          throw new AppError("invalid", "请在回收站输入完整文档名以确认删除");
        await docRepo.purge(tx, id);
      } else if (input.op === "trash" || input.op === "restore") {
        if (input.op === "trash") await actionRepo.pauseRules(tx, id);
        else if (row.trashedAt) await actions.resume(tx, row);
        await docRepo.update(tx, id, {
          trashedAt: input.op === "trash" ? (row.trashedAt ?? new Date()) : null,
        });
      } else {
        active(row);
        if (input.op === "permissions") {
          if (input.datasetId) {
            const [binding] = await dataRepo.bindings(tx, id, [input.datasetId]);
            if (!binding) throw new AppError("not-found", "没有这个数据集");
            const { data } = binding;
            if (
              data.id !== source?.data.id ||
              (input.expected && input.expected !== digest([data.id, data.columns, data.access]))
            )
              throw conflict();
            if (botId) canManageData(data.access, botId);
            if (
              Object.values(input.access.fields ?? {}).some((keys) =>
                keys.some((k) => !Object.hasOwn(data.columns, k)),
              )
            )
              throw new AppError("invalid", "请选择已有的数据列");
            await dataRepo.update(tx, data.id, { access: input.access });
          } else {
            if (input.expected && input.expected !== digest([id, row.access])) throw conflict();
            if (Object.keys(input.access).some((k) => k !== "writers"))
              throw new AppError("invalid", "字段和操作限制需要指定数据集");
            await docRepo.update(tx, id, { access: input.access });
          }
        } else {
          if (!(await docRepo.author(tx, input.botId)))
            throw new AppError("not-found", "找不到新的维护者");
          await docRepo.update(tx, id, { maintainer: input.botId });
        }
      }
      return row.seq;
    });
    events.publish({
      type: "doc.changed",
      docId: id,
      seq,
      allVersions: input.op === "purge" || input.op === "trash" || input.op === "restore",
    });
    libraryChanged();
    return { ok: true } as const;
  }

  async function deliver(author: Author, args: Delivery, jobId?: string) {
    const part = await db.transaction(async (tx) => {
      const doc = await docRepo.get(tx, args.docId, true);
      active(doc);
      canWrite(doc.access, author.botId);
      if (args.op === "publish" && args.seq !== doc.seq)
        throw new AppError("conflict", `当前提交为 ${doc.seq}，请核对内容后再发布`);
      const summary = args.summary ?? doc.manifest.summary;
      if (args.op === "publish")
        await docRepo.publish(tx, await docRepo.snapshot(tx, doc), author, summary);
      await docRepo.update(tx, doc.id, { deliveredAt: new Date(), ...author });
      return {
        kind: "doc",
        docId: doc.id,
        title: doc.manifest.title,
        summary,
        ...(args.op === "publish" && { seq: doc.seq }),
      } satisfies Part;
    });
    const posted = jobId ? hub.appendPart(jobId, part) !== undefined : false;
    libraryChanged();
    events.publish({ type: "doc.changed", docId: part.docId, seq: part.seq ?? 0 });
    return {
      docId: part.docId,
      posted,
      link: "/docs/" + part.docId + (part.seq ? "?seq=" + part.seq : ""),
    };
  }

  async function exportFile(
    botId: string,
    args: Extract<DocArgs, { op: "export" }>,
    jobId?: string,
  ) {
    const job = hub.running().find((item) => item.id === jobId && item.botId === botId);
    if (!job) throw new AppError("invalid", "请在当前任务里交付文件");
    const snapshot = await db.transaction(
      async (tx) => {
        if (args.document) return prepareDraft(tx, args.document, "offline");
        const doc = await docRepo.get(tx, args.docId!);
        active(doc);
        canWrite(doc.access, botId);
        return docRepo.snapshot(tx, doc);
      },
      { isolationLevel: "repeatable read" },
    );
    const format = args.format ?? (/\.md$/i.test(args.fileName ?? "") ? "md" : "mdoc");
    const stem = (args.fileName ?? snapshot.title).replace(/\.(mdoc|md)$/i, "").trim() || "报告";
    const name = stem.replace(/[\\/:*?"<>|\p{Cs}]/gu, "_") + "." + format;
    // 打包在事务提交后进行。交付沿用普通文件的配额、任务检查和卡片，文件内容不经过模型。
    const body =
      format === "md"
        ? Buffer.from(validate(() => markdownDoc(snapshot)))
        : await packDoc(snapshot).catch((error: unknown) => {
            throw new AppError(
              "invalid",
              error instanceof Error ? error.message.slice(0, 3000) : "无法导出文档",
            );
          });
    const file = await deliverFile(job, {
      fileName: encodeURIComponent(name),
      toolCallId: args.toolCallId,
      note: undefined,
      size: body.byteLength,
      body,
    });
    return {
      posted: true,
      fileId: file.fileId,
      name: file.name,
      format,
      size: file.size,
      message: "已交付文件卡片，无需再次发送。文件 ID 不能用来读取在线文档。",
    };
  }

  async function execute(botId: string, args: DocArgs, jobId?: string): Promise<unknown> {
    const author = await docRepo.author(db, botId);
    if (!author) throw new AppError("not-found", "当前 Bot 已不存在");
    switch (args.op) {
      case "create":
        return changes.create(author, args.document, args.idempotencyKey);
      case "check":
        return changes.check(args.document);
      case "search":
        return (await docRepo.search(db, args, false)).map(presentDoc);
      case "datasets":
        return dataRepo.search(db, args.q, args.limit, args.offset);
      case "outline":
      case "read":
      case "query":
      case "changes":
      case "history":
      case "requests":
        return reads.read(args);
      case "progress":
        return changes.write(
          author,
          { op: "patch", docId: args.docId, ...validate(() => progressPatch(args)) },
          jobId,
        );
      case "patch":
      case "promote":
      case "bind":
      case "undo":
      case "restoreVersion":
        return changes.write(author, args, jobId);
      case "deliver":
      case "publish":
        return deliver(author, args, jobId);
      case "export":
        return exportFile(botId, args, jobId);
      case "maintainer":
      case "trash":
      case "restore":
      case "permissions":
        return manage(args.docId, args, botId);
      case "receipt":
        return actions.complete(botId, args);
      case "bindRoutine": {
        const changed = await db.transaction(async (tx) => {
          const doc = await docRepo.get(tx, args.docId, true);
          active(doc);
          canWrite(doc.access, botId);
          return docRepo.bindRoutine(tx, args.docId, args.routineId, botId, args.detach);
        });
        if (changed) {
          routineChanged(args.routineId);
          events.publish({ type: "changed", resource: "routines", botId });
        }
        return { bound: !args.detach };
      }
      case "registerComponent":
      case "registerTemplate":
      case "install":
      case "upgrade":
      case "disable":
      case "instantiate":
      case "catalog":
        return assets(author, args);
    }
  }
  return {
    execute,
    manage,
    permissions,
    shares,
    open: reads.open,
    page: reads.page,
    history: reads.history,
    revision: reads.revision,
    async presence(id: string, member: Member, input: ApiBody<"POST /api/docs/:id/presence">) {
      const doc = await docRepo.get(db, id);
      active(doc);
      const writable = !doc.access.writers || doc.access.writers.includes("member-" + member.id);
      const now = Date.now();
      const key = member.id + ":" + input.session;
      editors.delete(key);
      const peers = [];
      for (const [session, peer] of editors) {
        if (peer.until <= now) editors.delete(session);
        else if (peer.doc === id)
          peers.push({ name: peer.name, nodeId: peer.nodeId, paragraph: peer.paragraph });
      }
      if (writable && input.nodeId)
        editors.set(key, {
          doc: id,
          name: member.name,
          nodeId: input.nodeId,
          paragraph: input.paragraph,
          until: now + 15000,
        });
      return { writable, peers };
    },
    async suggest(
      id: string,
      member: Member,
      input: ApiBody<"POST /api/docs/:id/suggest">,
      signal: AbortSignal,
    ) {
      const doc = await docRepo.get(db, id);
      active(doc);
      canWrite(doc.access, "member-" + member.id);
      const found = await findBot(db, input.botId);
      if (!found) throw new AppError("not-found", "找不到这个 Bot");
      const { bot } = found;
      const ref = bot.model ?? (await findSettingsRow(db))?.defaultModel;
      if (!ref) throw new AppError("invalid", "请先给 Bot 或团队设置模型");
      const problem = await modelProblem(models, ref);
      if (problem) throw new AppError("invalid", problem);
      const startedAt = new Date();
      const result = await suggestText({
        modelRef: ref,
        signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
        instruction: `你是${bot.name}。职责：${bot.prompt}。本次只编辑选中文字，任务是${input.task}。只返回替换文字，保留原文语言和 Markdown，不加说明或外围引号。补数据只能引用参考资料或原文中的事实，缺失数字标记为待确认，禁止编造。`,
        text: JSON.stringify({ 选中文字: input.selection, 参考资料: input.reference }),
      }).catch(() => {
        throw new AppError("invalid", "模型请求失败，请检查模型接入后重试");
      });
      if (result.usage) await recordSuggestion(db, bot.id, ref, startedAt, result.usage);
      const text = result.text?.trim();
      if (!text) throw new AppError("invalid", "没有收到完整建议，请缩小选区后重试");
      return { text };
    },
    async canvas(id: string, member: Member, input: ApiBody<"POST /api/docs/:id/canvas">) {
      const result = await changes.write(
        { botId: "member-" + member.id, botName: member.name },
        { ...input, op: "canvas", docId: id },
      );
      return { seq: result.seq };
    },
    async restoreRevision(
      id: string,
      member: Member,
      input: ApiBody<"POST /api/docs/:id/restore">,
    ) {
      if (input.seq >= input.expectedSeq) throw new AppError("invalid", "请选择早于当前版本的记录");
      const result = await changes.write(
        { botId: "member-" + member.id, botName: member.name },
        { ...input, op: "restoreVersion", docId: id, localOnly: true },
      );
      return { seq: result.seq };
    },
    changes: reads.changes,
    submit: actions.submit,
    recover: actions.recover,
    async botRemoved(id: string) {
      await actions.botRemoved(id);
      for (const row of await docRepo.unassign(db, id))
        events.publish({ type: "doc.changed", docId: row.id, seq: row.seq });
    },
    async list(query: Api["GET /api/docs"]["query"]) {
      return (await docRepo.search(db, { ...query, trash: query.trash === "1" }, true)).map(
        presentDoc,
      );
    },
    async importDoc(member: Member, snapshot: DocSnapshot) {
      const doc = validate(() => portableDoc(loadSnapshot(snapshot)));
      const result = await changes.create(
        { botId: "member-" + member.id, botName: member.name },
        doc,
        undefined,
        true,
      );
      return { id: result.docId };
    },
    async routine(id: string) {
      const row = await docRepo.routine(db, id);
      return row
        ? { docId: row.docId, paused: !row.found || !!row.trashedAt, title: row.title }
        : undefined;
    },
  };
}

/** 文档工具、网页路由和例行任务接入同一服务。 */
export type DocsService = ReturnType<typeof createDocsService>;
