/**
 * 发布和回退必须与应用正在处理的请求错开。构建在上锁之前完成，
 * 切换时重新核对所有者和版本。只有迁移成功后才更新正式指针。
 */
import { randomUUID } from "node:crypto";
import type { AppIdentity, AppProject } from "@minibot/protocol";
import type { AppRuntimeBody, UpdateAppBody } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { readSettings } from "#features/settings/settings.service.ts";
import { type AppActor, noPermissions } from "./apps.presenter.ts";
import * as repo from "./apps.repository.ts";
import type { AppBackend, createBackends } from "./backends.ts";
import { type AppBuilder, projectMigrations } from "./build.ts";

type Deps = {
  db: Db;
  events: Events;
  build: AppBuilder;
  backends: ReturnType<typeof createBackends>;
};

/** 预览数据独占版本目录。生产 ID 永远不变。 */
export const previewId = (id: string, version: number) => id + "-preview-" + version;

/** 对不存在和无权管理的应用返回同一错误。 */
export async function ownedApp(db: Executor, id: string, actor: AppActor, lock = false) {
  const row = await repo.findApp(db, id, lock);
  if (!row || row.ownerId !== actor.id) throw new AppError("not-found", "没有可管理的这个应用");
  return row;
}

async function retire(backend: AppBackend, scope: string) {
  await backend.runtime.evict?.(scope);
  await backend.undeploy?.(scope);
}

async function discard(backend: AppBackend, scope: string) {
  await retire(backend, scope);
  await backend.storage.remove(scope);
}

const busy = () => new AppError("conflict", "应用正在更新，请稍后重试");
async function cleanup(backend: AppBackend, id: string, version: number) {
  try {
    await discard(backend, previewId(id, version));
  } catch {
    console.warn("清理应用预览失败", id, version);
  }
}

/** 对同一服务实例，发布前排空已有调用，期间新请求可以重试，其他应用不受影响。 */
export function createRevisionService({ db, events, build, backends }: Deps) {
  const changing = new Set<string>();
  const requests = new Map<string, Set<Promise<unknown>>>();
  const changed = () => events.publish({ type: "changed", resource: "apps" });
  async function read<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (changing.has(id)) throw busy();
    const readers = requests.get(id) ?? new Set();
    if (readers.size >= 32) throw new AppError("too-many", "应用请求过多，请稍后重试");
    requests.set(id, readers);
    const pending = run();
    readers.add(pending);
    try {
      return await pending;
    } finally {
      readers.delete(pending);
      if (!readers.size) requests.delete(id);
    }
  }
  async function write<T>(id: string, run: () => Promise<T>) {
    if (changing.has(id)) throw busy();
    changing.add(id);
    try {
      await Promise.allSettled(requests.get(id) ?? []);
      const result = await run();
      changed();
      return result;
    } finally {
      changing.delete(id);
    }
  }
  async function stage(
    actor: AppActor,
    project: AppProject,
    options: {
      create?: AppIdentity;
      botId?: string;
      id?: string;
      baseVersion?: number | undefined;
    },
  ) {
    const id = options.id ?? randomUUID();
    const initial = options.id ? await ownedApp(db, id, actor) : undefined;
    if (initial && options.baseVersion !== (initial.previewVersion ?? initial.activeVersion))
      throw new AppError("conflict", "应用已有新版本，请先读取最新源码");
    const migrations = projectMigrations(project.files);
    if (initial?.activeVersion) {
      const applied = projectMigrations(await repo.lastPublishedFiles(db, id));
      if (
        applied.some(
          (file, index) =>
            file.name !== migrations[index]?.name || file.sql !== migrations[index]?.sql,
        )
      )
        throw new AppError("conflict", "请保留已发布的迁移，只在末尾新增迁移文件");
    }
    const backendId =
      initial?.backend ?? options.create?.backend ?? (await readSettings(db)).appBackend;
    const backend = initial ? backends.forApp(initial) : backends.get(backendId);
    const bundle = await build(project);
    const version = (initial?.latestVersion ?? 0) + 1;
    const scope = previewId(id, version);
    await write(id, async () => {
      if (initial) {
        const fresh = await ownedApp(db, id, actor);
        if (fresh.runtimeBackend !== initial.runtimeBackend) throw busy();
        if (
          fresh.latestVersion !== initial.latestVersion ||
          fresh.activeVersion !== initial.activeVersion ||
          fresh.previewVersion !== initial.previewVersion
        )
          throw new AppError("conflict", "应用已有新版本，请先读取最新源码");
      }
      try {
        await backend.prepare?.({ appId: scope, version: String(version), code: bundle.code });
        await backend.storage.migrate(scope, migrations);
        await db.transaction(async (tx) => {
          const create = options.create;
          if (create)
            await repo.insertApp(tx, {
              id,
              name: create.name,
              slug: create.slug,
              description: create.description ?? "",
              backend: backendId,
              access: create.access ?? "team",
              ownerId: actor.id,
              botId: options.botId ?? null,
              permissions: noPermissions(),
            });
          const row = await ownedApp(tx, id, actor, true);
          if (row.latestVersion !== version - 1)
            throw new AppError("conflict", "应用已有新版本，请先读取最新源码");
          await repo.insertRelease(tx, { appId: id, version, ...project, ...bundle });
          await repo.updateApp(tx, id, {
            previewVersion: version,
            latestVersion: version,
            ...(options.botId && { botId: options.botId }),
          });
          await repo.logApp(tx, id, "生成预览 v" + version);
        });
      } catch (error) {
        await cleanup(backend, id, version);
        throw error;
      }
      if (initial?.previewVersion) await cleanup(backend, id, initial.previewVersion);
    });
    return { id, version };
  }
  async function activate(
    actor: AppActor,
    id: string,
    target: number | undefined,
    rollback: boolean,
  ) {
    return write(id, async () => {
      const row = await ownedApp(db, id, actor);
      // 自动选取必须在写锁内完成，避免发布操作错用并发更新前的草稿。
      const version =
        target ??
        (rollback
          ? (await repo.listReleases(db, id)).find(
              (r) => r.publishedAt && r.version < (row.activeVersion ?? 0),
            )?.version
          : row.previewVersion);
      if (!version)
        throw new AppError("conflict", rollback ? "没有更早的已发布版本" : "没有可发布的草稿");
      const release = await repo.findRelease(db, id, version);
      if (
        rollback
          ? !release.publishedAt || row.activeVersion === version
          : row.previewVersion !== version
      )
        throw new AppError(
          "conflict",
          rollback ? "只能回退到已发布的其他版本" : "请发布当前预览版本",
        );
      const backend = backends.forApp(row);
      try {
        await backend.prepare?.({ appId: id, version: String(version), code: release.code });
        if (!rollback) await backend.storage.migrate(id, projectMigrations(release.files));
        await db.transaction(async (tx) => {
          const fresh = await ownedApp(tx, id, actor, true);
          if (
            fresh.latestVersion !== row.latestVersion ||
            fresh.activeVersion !== row.activeVersion
          )
            throw busy();
          if (!rollback) await repo.markPublished(tx, id, version);
          await repo.updateApp(tx, id, {
            activeVersion: version,
            ...(!rollback && { previewVersion: null }),
          });
          await repo.logApp(tx, id, (rollback ? "回退至 v" : "发布 v") + version);
        });
      } catch (error) {
        await repo.logApp(db, id, "应用版本 v" + version + " 未能切换，保留当前版本");
        throw error;
      }
      if (!rollback) await cleanup(backend, id, version);
    });
  }
  async function switchRuntime(actor: AppActor, id: string, body: AppRuntimeBody) {
    return write(id, async () => {
      const row = await ownedApp(db, id, actor);
      const from = row.runtimeBackend ?? row.backend;
      if (
        from !== body.from ||
        row.activeVersion !== body.activeVersion ||
        row.previewVersion !== body.previewVersion
      )
        throw new AppError("conflict", "应用版本或运行环境已经改变，请刷新后重新确认");
      if (body.to === from) throw new AppError("invalid", "请选择不同的运行环境");
      const runtimeBackend = body.to === row.backend ? null : body.to;
      const target = backends.forApp({ backend: row.backend, runtimeBackend });
      const scopes = [];
      if (row.activeVersion) scopes.push({ appId: id, version: row.activeVersion });
      if (row.previewVersion)
        scopes.push({ appId: previewId(id, row.previewVersion), version: row.previewVersion });
      try {
        await target.runtime.ready?.();
        if (target.prepare)
          for (const { appId, version } of scopes) {
            const { code } = await repo.runtimeBundle(db, id, version);
            await target.prepare({ appId, version: String(version), code });
          }
        await db.transaction(async (tx) => {
          const fresh = await ownedApp(tx, id, actor, true);
          if (
            fresh.runtimeBackend !== row.runtimeBackend ||
            fresh.activeVersion !== row.activeVersion ||
            fresh.previewVersion !== row.previewVersion
          )
            throw busy();
          await repo.updateApp(tx, id, { runtimeBackend });
          await repo.logApp(
            tx,
            id,
            "更换运行环境 " + from + " → " + body.to + "，数据仍保存在 " + row.backend,
          );
        });
      } catch (error) {
        // 准备失败只清理已上传的代码。原版本仍可使用原数据库。
        for (const { appId } of scopes) {
          try {
            await retire(target, appId);
          } catch {
            console.warn("清理未启用的应用代码失败", appId, body.to);
          }
        }
        throw error;
      }
      // 原环境失联时也允许切回可用环境。清理错误不能撤销已经完成的切换。
      try {
        const previous = backends.get(from);
        for (const { appId } of scopes) await retire(previous, appId);
      } catch {
        console.warn("清理旧运行环境的应用代码失败", id, from);
        await repo.logApp(db, id, "请部署者检查旧环境 " + from + " 的应用代码清理情况");
      }
    });
  }
  async function update(actor: AppActor, id: string, changes: UpdateAppBody) {
    return write(id, () =>
      db.transaction(async (tx) => {
        const row = await ownedApp(tx, id, actor, true);
        const access = changes.access ?? row.access;
        const memberIds = access === "members" ? (changes.memberIds ?? row.memberIds) : [];
        if (access === "members" && !memberIds.length)
          throw new AppError("invalid", "请选择能访问应用的成员");
        await repo.checkIdentities(tx, memberIds, changes.permissions?.bots ?? []);
        await repo.updateApp(tx, id, {
          name: changes.name ?? row.name,
          description: changes.description ?? row.description,
          access,
          memberIds,
          enabled: changes.enabled ?? row.enabled,
          permissions: changes.permissions ?? row.permissions,
        });
        await repo.logApp(
          tx,
          id,
          changes.enabled !== undefined
            ? changes.enabled
              ? "启用应用"
              : "停用应用"
            : "更新应用设置",
        );
      }),
    );
  }
  async function remove(actor: AppActor, id: string) {
    return write(id, async () => {
      const row = await ownedApp(db, id, actor);
      const backend = backends.forApp(row);
      // 外部资源删除失败时保留停用的目录项，以便管理者重试。
      await repo.updateApp(db, id, { enabled: false });
      if (row.previewVersion) await discard(backend, previewId(id, row.previewVersion));
      await discard(backend, id);
      await repo.removeApp(db, id);
    });
  }
  return { read, stage, activate, switchRuntime, update, remove };
}
