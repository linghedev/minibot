/**
 * 应用目录、发布和运行的统一入口。成员请求和 Bot 工具复用同一套 ACL。
 * 前端请求只进入 /api，Bot 额外可以进入清单上列出的 /_tools，二者均无宿主 Cookie。
 */
import type { AppIdentity, AppProject } from "@minibot/protocol";
import type { AppRuntimeBody, AppsOverview, HostedApp, UpdateAppBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Models } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import { readSettings } from "#features/settings/settings.service.ts";
import { type AppActor, mayOpen, presentApp } from "./apps.presenter.ts";
import * as repo from "./apps.repository.ts";
import { type HostingConfig, createBackends } from "./backends.ts";
import { type AppBuilder, buildProject, projectMigrations } from "./build.ts";
import { createCapabilities } from "./capabilities.service.ts";
import { createRevisionService, ownedApp, previewId } from "./revisions.service.ts";

const missing = () => new AppError("not-found", "没有这个应用或当前无权访问");

/** 发布、执行和网页入口共用。 */
export type AppsService = ReturnType<typeof createAppsService>;

/** 每个 server 只建立一个注册表。只有应用首次部署或收到请求时才会打开对应的底座。 */
export function createAppsService(deps: {
  db: Db;
  models: Models;
  events: Events;
  hosting: HostingConfig;
  build?: AppBuilder;
}) {
  const { db, events, hosting } = deps;
  // 未配置公开地址时，每位成员只使用自己访问过的主站，避免另一位成员的本机地址覆盖局域网链接。
  const origins = new Map<string, string>();
  const backends = createBackends(hosting);
  const revisions = createRevisionService({
    db,
    events,
    build: deps.build ?? buildProject,
    backends,
  });
  const bind = createCapabilities(deps);
  async function get(actor: AppActor, id: string): Promise<HostedApp> {
    const row = await repo.findApp(db, id);
    if (!row) throw missing();
    const owner = row.ownerId === actor.id;
    if (!owner && !mayOpen(row, actor)) throw missing();
    const versions = await repo.listReleases(db, row.id, owner ? undefined : row.activeVersion!);
    const logs = owner ? await repo.listLogs(db, row.id) : [];
    return presentApp(row, owner, hosting.domain, versions, logs);
  }
  async function list(actor: AppActor): Promise<AppsOverview> {
    const rows = await repo.listApps(db, actor.id);
    const visible = rows.filter((row) => row.ownerId === actor.id || mayOpen(row, actor));
    const versions = await repo.listedVersions(
      db,
      visible.map((row) => row.id),
      actor.id,
    );
    return {
      apps: visible.map((row) =>
        presentApp(row, row.ownerId === actor.id, hosting.domain, versions.get(row.id) ?? [], []),
      ),
      settings: backends.describe((await readSettings(db)).appBackend),
    };
  }
  async function staged(
    actor: AppActor,
    stage: { id: string; version: number },
    publish?: boolean,
  ) {
    const { id, version } = stage;
    if (publish) {
      try {
        // 只上线本次生成的草稿，不能把另一个任务刚刚写入的代码一起发布。
        await revisions.activate(actor, id, version, false);
      } catch (error) {
        const reason = error instanceof AppError ? error.message : "请检查应用日志";
        throw new AppError(
          "conflict",
          "应用 " + id + " 已保存草稿，发布失败，请勿重复创建。" + reason,
        );
      }
    }
    return get(actor, id);
  }
  async function create(
    actor: AppActor,
    body: AppIdentity,
    project: AppProject,
    botId?: string,
    publish?: boolean,
  ) {
    const stage = await revisions.stage(actor, project, {
      create: body,
      ...(botId && { botId }),
    });
    return staged(actor, stage, publish);
  }
  async function selected(
    actor: AppActor | undefined,
    id: string,
    preview: boolean,
    expected?: number,
  ) {
    const row = await repo.findApp(db, id);
    if (!row || !row.ownerId || (preview ? actor?.id !== row.ownerId : !mayOpen(row, actor)))
      throw missing();
    const version = preview ? row.previewVersion : row.activeVersion;
    if (!version) throw missing();
    if (expected !== undefined && version !== expected)
      throw new AppError("conflict", "应用版本已更新，请重新打开");
    return { row, version, scope: preview ? previewId(id, version) : id };
  }
  async function run(
    actor: AppActor | undefined,
    id: string,
    preview: boolean,
    request: Request,
    options: { tool?: string; version?: number } = {},
  ) {
    return revisions.read(id, async () => {
      const { row, version, scope } = await selected(actor, id, preview, options.version);
      const release = await repo.runtimeBundle(db, id, version);
      const url = new URL(request.url);
      if (options.tool) {
        if (
          !actor ||
          !release.tools.includes(options.tool) ||
          request.method !== "POST" ||
          url.pathname !== "/_tools/" + options.tool
        )
          throw new AppError("not-found", "应用没有登记这个工具");
      } else if (!url.pathname.startsWith("/api/")) throw missing();
      const { storage, runtime } = backends.forApp(row);
      const cancel = new AbortController();
      const signal = AbortSignal.any([request.signal, cancel.signal, AbortSignal.timeout(30000)]);
      try {
        const response = await runtime.run({
          appId: scope,
          version: String(version),
          code: release.code,
          request: new Request(request, { signal }),
          ...(actor && { cacheScope: actor.id }),
          invoke: bind(row, scope, storage, actor, signal),
        });
        if (response.status >= 500)
          await repo.logApp(db, id, "v" + version + " 执行失败，状态码 " + response.status);
        return response;
      } catch (error) {
        await repo.logApp(db, id, "v" + version + " 运行请求未完成");
        if (error instanceof AppError) throw error;
        throw new AppError("conflict", "应用运行失败，请稍后重试");
      } finally {
        cancel.abort();
      }
    });
  }
  return {
    list,
    async pins(actor: AppActor) {
      return (await repo.listPins(db, actor.id))
        .filter((row) => mayOpen(row, actor))
        .map(({ id, name }) => ({ id, name }));
    },
    async pin(actor: AppActor, id: string, pinned: boolean) {
      const changed = await db.transaction(async (tx) => {
        if (pinned) {
          const app = await repo.findApp(tx, id, true);
          if (!app || !mayOpen(app, actor)) throw missing();
        }
        // 即使权限已收回，仍可移除本人的旧入口。取消操作不透露应用是否存在。
        return repo.setPin(tx, actor.id, id, pinned);
      });
      if (changed) events.publishToMember(actor.id, { type: "changed", resource: "app-pins" });
    },
    get,
    create,
    run,
    selected,
    domain: hosting.domain,
    close: backends.close,
    bySlug: (slug: string) => repo.findAppBySlug(db, slug),
    actorForSession: (sessionId: string) => repo.sessionActor(db, sessionId),
    noteServerUrl(memberId: string, address: string) {
      const site = URL.parse(address);
      if (
        !site ||
        !["https:", "http:"].includes(site.protocol) ||
        site.username ||
        site.password ||
        site.pathname !== "/" ||
        site.search ||
        site.hash
      )
        return;
      origins.set(memberId, site.origin);
      if (origins.size > 512) origins.delete(origins.keys().next().value!);
    },
    async taskActor(jobId: string, botId: string) {
      const actor = await repo.taskMember(db, jobId, botId);
      if (!actor) throw new AppError("invalid", "请由一位已登录成员在对话中直接发起应用操作");
      return { ...actor, origin: origins.get(actor.id) };
    },
    async configure(id: string) {
      backends.requireProvider(id);
      await repo.chooseBackend(db, id);
      events.publish({ type: "changed", resource: "apps" });
      return backends.describe(id);
    },
    async preview(
      actor: AppActor,
      id: string,
      project: AppProject,
      botId: string,
      baseVersion: number,
      publish?: boolean,
    ) {
      const stage = await revisions.stage(actor, project, { id, botId, baseVersion });
      return staged(actor, stage, publish);
    },
    async activate(actor: AppActor, id: string, version: number | undefined, rollback: boolean) {
      await revisions.activate(actor, id, version, rollback);
      return get(actor, id);
    },
    async update(actor: AppActor, id: string, body: UpdateAppBody) {
      await revisions.update(actor, id, body);
      return get(actor, id);
    },
    async switchRuntime(actor: AppActor, id: string, body: AppRuntimeBody) {
      await revisions.switchRuntime(actor, id, body);
      return get(actor, id);
    },
    remove: revisions.remove,
    async source(actor: AppActor, id: string, version?: number) {
      const row = await ownedApp(db, id, actor);
      const release = await repo.findRelease(
        db,
        id,
        version ?? row.previewVersion ?? row.activeVersion ?? row.latestVersion,
      );
      // 回退只切换代码，继续编辑时仍需沿用已经在正式库执行的迁移。指定历史版本则原样返回。
      const files = [...release.files];
      if (version === undefined && !row.previewVersion && release.version < row.latestVersion) {
        const names = new Set(files.map((file) => file.path));
        for (const { name, sql } of projectMigrations(await repo.lastPublishedFiles(db, id))) {
          if (!names.has(name)) files.push({ path: name, content: sql });
        }
      }
      return {
        version: release.version,
        files,
        tools: release.tools,
        summary: release.summary,
      };
    },
    async page(actor: AppActor | undefined, id: string, preview: boolean, expected?: number) {
      return revisions.read(id, async () => {
        const { row, version } = await selected(actor, id, preview, expected);
        return { row, version, html: await repo.frontend(db, id, version) };
      });
    },
  };
}
