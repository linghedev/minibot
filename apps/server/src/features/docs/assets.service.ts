/**
 * 团队组件与模板按精确版本安装。本地试用、预览、正式应用都走同一编译器。
 * 模板实例默认不带原记录、原执行者或已启用的自动化，升级保留本地差异。
 */
import {
  asTemplate,
  builtins,
  catalog,
  diffDocs,
  inspectComponent,
  instantiate,
  loadSnapshot,
  lockComponents,
  upgradeTemplate,
  type DocSnapshot,
} from "@minibot/doc";
import type { DocArgs } from "@minibot/protocol";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { assetRepo } from "./assets.repository.ts";
import { sharedSources, type ChangesService } from "./changes.service.ts";
import { docRepo, type Author } from "./docs.repository.ts";
import { active, digest, validate } from "./validation.ts";

type Args = Extract<
  DocArgs,
  {
    op:
      | "registerComponent"
      | "registerTemplate"
      | "install"
      | "catalog"
      | "instantiate"
      | "upgrade"
      | "disable";
  }
>;
async function asset(db: Executor, kind: "component" | "template", name: string, version: string) {
  const row = await assetRepo.find(db, kind, name, version);
  if (!row || row.disabled || digest(row.component ?? row.template) !== row.digest)
    throw new AppError("not-found", "该版本不存在、已停用或内容校验失败");
  return row;
}
async function snapshot(db: Db, id: string) {
  return db.transaction(
    async (tx) => {
      const doc = await docRepo.get(tx, id);
      active(doc);
      return docRepo.snapshot(tx, doc);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/** 停用的代码即使已装入历史文档也不能执行，显示预先声明的备用文字。 */
export async function disabledComponents(db: Executor, components: DocSnapshot["components"]) {
  const pairs = Object.entries(components).map(([name, spec]) => ({ name, hash: digest(spec) }));
  const blocked = new Set(
    await assetRepo.disabled(
      db,
      pairs.map((item) => item.hash),
    ),
  );
  return pairs.filter((item) => blocked.has(item.hash)).map((item) => item.name);
}

/** 注册、发现、模板实例化和显式版本迁移。 */
export function createAssetsService(db: Db, events: Events, changes: ChangesService) {
  return async function handle(author: Author, args: Args) {
    switch (args.op) {
      case "catalog": {
        if (args.name && args.version && args.kind)
          return asset(db, args.kind, args.name, args.version);
        return {
          primitives: catalog,
          builtins:
            args.kind === "template"
              ? []
              : Object.fromEntries(
                  Object.entries(builtins)
                    .filter(([name]) => !args.name || name === args.name)
                    .map(([name, spec]) => [
                      name,
                      args.name
                        ? spec
                        : {
                            description: spec.description,
                            inputs: spec.inputs,
                            slots: spec.slots,
                            version: spec.version,
                          },
                    ]),
                ),
          team: await assetRepo.catalog(db, args),
        };
      }
      case "registerTemplate":
      case "registerComponent": {
        const template =
          args.op === "registerTemplate" ? asTemplate(await snapshot(db, args.docId)) : null;
        const component = args.op === "registerComponent" ? args.component : null;
        if (component) validate(() => inspectComponent(component));
        const kind = component ? "component" : "template";
        const version = args.op === "registerComponent" ? args.component.version : args.version;
        const registered = await assetRepo.register(db, {
          ...author,
          kind,
          name: args.name,
          version,
          component,
          template,
          notes: args.notes ?? component?.description ?? template?.title ?? "",
          parameters: args.op === "registerTemplate" ? (args.parameters ?? []) : [],
          digest: digest(component ?? template),
        });
        if (!registered) throw new AppError("conflict", "此版本已发布，请使用新版本号");
        return { kind, name: args.name, version, ...registered };
      }
      case "disable": {
        if (!(await assetRepo.setDisabled(db, args.kind, args.name, args.version, args.disabled)))
          throw new AppError("not-found", "没有这个注册版本");
        events.publish({ type: "doc.changed", docId: "*", seq: 0 });
        return { disabled: args.disabled };
      }
      case "instantiate": {
        if (Boolean(args.docId) === Boolean(args.name && args.version))
          throw new AppError("invalid", "请提供 docId 或模板的 name 与 version");
        const registered =
          args.name && args.version
            ? await asset(db, "template", args.name, args.version)
            : undefined;
        const base = registered?.template ?? (await snapshot(db, args.docId!));
        const missing =
          registered?.parameters.filter((key) => !Object.hasOwn(args.values ?? {}, key)) ?? [];
        if (missing.length) return { missing };
        const sources = await db.transaction((tx) =>
          sharedSources(tx, Object.values(args.sources ?? {})),
        );
        const datasets = Object.fromEntries(
          Object.entries(args.sources ?? {}).map(([key, id]) => [key, sources[id]!]),
        );
        const doc = validate(() => instantiate(base, "new", { ...args, datasets }));
        return changes.create(author, doc);
      }
      case "install":
      case "upgrade": {
        const local = await snapshot(db, args.docId);
        if (local.seq !== args.expectedSeq)
          throw new AppError("conflict", `文档当前版本 ${local.seq}，请重新预览`);
        const key = digest(args);
        if (args.op === "install") {
          const row = await asset(db, "component", args.name, args.version);
          const name = args.as ?? args.name;
          const next = { ...local, components: { ...local.components, [name]: row.component! } };
          validate(() => {
            next.components = lockComponents(next);
            loadSnapshot(next);
          });
          if (args.preview)
            return {
              name,
              current: local.components[name]?.version,
              version: args.version,
              digest: row.digest,
            };
          return changes.write(author, {
            op: "asset",
            docId: args.docId,
            expectedSeq: local.seq,
            idempotencyKey: key,
            delta: diffDocs(local, next),
          });
        }
        const base = await asset(db, "template", args.name, args.from);
        const next = await asset(db, "template", args.name, args.version);
        const plan = upgradeTemplate(local, base.template!, next.template!, args.select);
        if (args.preview) return { changes: plan.changes, conflicts: plan.conflicts };
        validate(() => loadSnapshot(plan.snapshot));
        const result = await changes.write(author, {
          op: "asset",
          docId: args.docId,
          expectedSeq: local.seq,
          idempotencyKey: key,
          delta: plan.delta,
        });
        return { ...result, conflicts: plan.conflicts };
      }
    }
  };
}
