/**
 * Bot 不接受外部传入的操作者。每次调用重新查当前任务的可信来源，
 * 删除、发布、查看源码也要经过和网页一致的所有者检查。
 */
import { randomUUID } from "node:crypto";
import type { AppArgs } from "@minibot/protocol";
import type { HostedApp } from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import type { CallSource, Hub } from "#core/hub/hub.ts";
import type { AppsService } from "./apps.service.ts";
import { editProject } from "./edit.ts";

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
    tools: versions.find((item) => item.version === activeVersion)?.tools ?? [],
    ...(previewVersion && {
      previewTools: versions.find((item) => item.version === previewVersion)?.tools ?? [],
    }),
    manageUrl: new URL("/apps/" + id, base).href,
    ...(url && { url: new URL(url, base).href }),
    ...(previewUrl && { previewUrl: new URL(previewUrl, base).href }),
  };
}

/** 只向模型交付本次所需的结果，共享消息只记录动作和应用标识。 */
export function appTool(apps: AppsService, fallback: string, hub: Hub) {
  return async (source: CallSource, args: AppArgs) => {
    const actor = await apps.taskActor(source.jobId, source.botId);
    const base = actor.origin ?? fallback;
    function deliver(app: HostedApp) {
      // 同一任务里反复调试、部署，只交付一张指向当前状态的卡片。各成员再按自己的权限取内容。
      const already = hub
        .job(source.jobId)
        ?.parts.some((part) => part.kind === "app" && part.appId === app.id);
      if (!already) {
        const autoPreview =
          app.previewVersion &&
          (args.action === "create" || args.action === "edit" || args.action === "preview");
        hub.appendPart(source.jobId, {
          kind: "app",
          appId: app.id,
          memberId: actor.id,
          ...(autoPreview && { autoPreview: true as const }),
        });
      }
      return JSON.stringify(info(app, base));
    }
    switch (args.action) {
      case "list":
        return JSON.stringify((await apps.list(actor)).apps.map((app) => info(app, base)));
      case "environments":
        return JSON.stringify((await apps.list(actor)).settings);
      case "create":
        return deliver(
          await apps.create(
            actor,
            {
              name: args.name,
              slug: args.slug ?? "app-" + randomUUID().slice(0, 12),
              description: args.description,
              backend: args.backend,
              access: args.access,
            },
            { files: args.files, tools: args.tools ?? [], summary: args.summary || "创建应用" },
            source.botId,
            args.publish,
          ),
        );
      case "edit":
      case "preview": {
        const current = await apps.source(actor, args.id);
        const project = editProject(current, args);
        return deliver(
          await apps.preview(actor, args.id, project, source.botId, current.version, args.publish),
        );
      }
      case "deploy":
      case "rollback":
        return deliver(
          await apps.activate(actor, args.id, args.version, args.action === "rollback"),
        );
      case "update": {
        const { name, description, enabled, access } = args;
        return deliver(
          await apps.update(actor, args.id, {
            ...(name !== undefined && { name }),
            ...(description !== undefined && { description }),
            ...(enabled !== undefined && { enabled }),
            ...(access && { access }),
          }),
        );
      }
      case "test": {
        const url = new URL(args.path, "https://app.invalid");
        if (url.origin !== "https://app.invalid" || !url.pathname.startsWith("/api/"))
          throw new AppError("invalid", "只能测试预览应用的 /api/ 路径");
        const method = args.method ?? (args.input === undefined ? "GET" : "POST");
        const body = JSON.stringify(args.input);
        if (body && method === "GET") throw new AppError("invalid", "GET 请求不能包含正文");
        if (body && Buffer.byteLength(body) > 524288)
          throw new AppError("too-large", "应用请求不能超过 512 KB");
        const result = await apps.run(
          actor,
          args.id,
          true,
          new Request(url, {
            method,
            ...(body && { body, headers: { "content-type": "application/json" } }),
            ...(source.signal && { signal: source.signal }),
          }),
        );
        const text = await result.text();
        return JSON.stringify({
          status: result.status,
          body: text.slice(0, 30000),
          truncated: text.length > 30000,
        });
      }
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
      case "history":
      case "logs": {
        const app = await apps.get(actor, args.id);
        if (!app.canManage) throw new AppError("not-found", "没有可管理的这个应用");
        return JSON.stringify(args.action === "history" ? app.versions : app.logs);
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
