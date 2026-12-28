/**
 * Bot 不接受外部传入的操作者。每次调用重新查当前任务的可信来源，
 * 删除、发布、查看源码也要经过和网页一致的所有者检查。
 */
import type { AppArgs, AppProject } from "@minibot/protocol";
import type { HostedApp } from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";
import type { AppsService } from "./apps.service.ts";

function project(
  input: Extract<AppArgs, { action: "create" | "preview" }>,
  files: AppProject["files"],
): AppProject {
  return { files, summary: input.summary || "更新应用", tools: input.tools ?? [] };
}

function info(app: HostedApp, base: string) {
  const {
    id,
    slug,
    name,
    backend,
    description,
    activeVersion,
    previewVersion,
    enabled,
    access,
    canManage,
    versions,
    url,
    previewUrl,
  } = app;
  return {
    id,
    name,
    description,
    slug,
    backend,
    storageBackend: app.storageBackend ?? backend,
    access,
    canManage,
    enabled,
    activeVersion,
    previewVersion,
    versions: versions.slice(0, 20),
    manageUrl: new URL("/apps/" + id, base).href,
    ...(url && { url: new URL(url, base).href }),
    ...(previewUrl && { previewUrl: new URL(previewUrl, base).href }),
  };
}

/** 只向模型交付本次所需的结果，公共工作记录只显示动作。 */
export function appTool(apps: AppsService, fallback: string) {
  return async (source: CallSource, args: AppArgs) => {
    const actor = await apps.taskActor(source.jobId, source.botId);
    const base = actor.origin ?? fallback;
    const reply = (app: HostedApp) => JSON.stringify(info(app, base));
    switch (args.action) {
      case "list":
        return JSON.stringify((await apps.list(actor)).apps.map((app) => info(app, base)));
      case "create":
        return reply(
          await apps.create(
            actor,
            {
              name: args.name,
              slug: args.slug,
              description: args.description,
              backend: args.backend,
            },
            args.files ? project(args, args.files) : undefined,
            source.botId,
          ),
        );
      case "preview":
        return reply(
          await apps.preview(
            actor,
            args.id,
            project(args, args.files),
            source.botId,
            args.baseVersion,
          ),
        );
      case "deploy":
      case "rollback":
        return reply(await apps.activate(actor, args.id, args.version, args.action === "rollback"));
      case "read": {
        const result = await apps.source(actor, args.id, args.version);
        if (args.path) {
          const file = result.files.find((f) => f.path === args.path);
          if (!file) throw new AppError("not-found", "版本中没有这个文件");
          return file.content;
        }
        if (JSON.stringify(result).length > 60000)
          return JSON.stringify({
            ...result,
            files: result.files.map((file) => file.path),
            hint: "请按 path 逐个读取文件",
          });
        return JSON.stringify(result);
      }
      case "logs": {
        const app = await apps.get(actor, args.id);
        if (!app.canManage) throw new AppError("not-found", "没有可管理的这个应用");
        return JSON.stringify(app.logs);
      }
      case "invoke": {
        const body = JSON.stringify(args.input ?? {});
        if (Buffer.byteLength(body) > 524288)
          throw new AppError("too-large", "应用工具请求不能超过 512 KB");
        const request = new Request("https://app.invalid/_tools/" + args.tool, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
          ...(source.signal && { signal: source.signal }),
        });
        const res = await apps.run(actor, args.id, args.preview === true, request, {
          tool: args.tool,
        });
        const content = (await res.text()).slice(0, 30000);
        if (!res.ok)
          throw new AppError(
            "invalid",
            "应用工具返回 " + res.status + "，" + content.slice(0, 300),
          );
        return content;
      }
      case "delete":
        await apps.remove(actor, args.id);
        return "已删除应用及其业务数据";
    }
  };
}
