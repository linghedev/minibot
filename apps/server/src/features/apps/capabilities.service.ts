/**
 * 每个请求独占一份能力。身份、数据范围和附加权限只由 Server 确定，应用不能传入新的调用者。
 * 预览和匿名访问不能触发外部副作用。应用调用 Bot 仅使用该 Bot 的模型与角色，禁止递归调用平台工具。
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { generateAppText } from "#core/llm/app-generation.ts";
import type { Models } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import { readSettings } from "#features/settings/settings.service.ts";
import type { AppActor } from "./apps.presenter.ts";
import { type AppRow, botProfile } from "./apps.repository.ts";
import { externalRequest } from "./outbound.ts";
import { appRpcSchema } from "./runtime/bindings.ts";
import type { AppStorage } from "./storage/storage.ts";

const text = z.string().trim().min(1).max(12000);
const prompt = z.union([text, z.strictObject({ prompt: text }).transform((v) => v.prompt)]);
const notice = text.refine((s) => s.length <= 400);
const message = z.union([notice, z.strictObject({ message: notice }).transform((v) => v.message)]);
const denied = () => new AppError("invalid", "当前应用没有获得这项授权");

/** 对同一个应用的模型和外部访问统一限频，避免通过拆分请求绕过单次执行预算。 */
export function createCapabilities(deps: { db: Db; models: Models; events: Events }) {
  const usage = new Map<string, { until: number; count: number }>();
  function spend(id: string, weight: number) {
    const now = Date.now();
    for (const [key, entry] of usage) if (entry.until <= now) usage.delete(key);
    const entry = usage.get(id) ?? { until: now + 60000, count: 0 };
    if (entry.count + weight > 60)
      throw new AppError("too-many", "应用访问平台服务过于频繁，请稍后重试");
    entry.count += weight;
    usage.set(id, entry);
  }
  return function bind(
    app: AppRow,
    scope: string,
    storage: AppStorage,
    actor: AppActor | undefined,
    signal: AbortSignal,
  ) {
    let calls = 0;
    return async (operation: string, args: unknown) => {
      signal.throwIfAborted();
      const call = appRpcSchema.safeParse({ operation, args });
      if (!call.success || ++calls > 64) throw denied();
      const { operation: op, args: params } = call.data;
      if (op === "AUTH.currentUser") return actor ? { id: actor.id, name: actor.name } : null;
      if (op.startsWith("DB.") || op.startsWith("KV.") || op.startsWith("FILES."))
        return storage.invoke(scope, op, params);
      if (scope !== app.id || !actor) throw denied();
      const { permissions } = app;
      if (op === "NOTIFY.send" && permissions.notify) {
        const body = message.safeParse(params[0]);
        if (!body.success) throw new AppError("invalid", "通知需要 1 到 400 字的正文");
        spend(app.id, 4);
        deps.events.publishToMember(actor.id, {
          type: "app.notification",
          id: randomUUID(),
          appId: app.id,
          name: app.name,
          message: body.data,
        });
        return { ok: true };
      }
      if (op === "HTTP.fetch" && permissions.origins.length) {
        spend(app.id, 1);
        return externalRequest(permissions.origins, params, signal);
      }
      const botId = op === "BOT.invoke" ? params[0] : undefined;
      if (op === "BOT.invoke" && (typeof botId !== "string" || !permissions.bots.includes(botId)))
        throw denied();
      if (op !== "BOT.invoke" && !(op === "AI.generate" && permissions.ai)) throw denied();
      const input = prompt.safeParse(op === "BOT.invoke" ? params[1] : params[0]);
      if (!input.success) throw new AppError("invalid", "模型请求需要 1 到 12000 字的正文");
      spend(app.id, 5);
      const bot = typeof botId === "string" ? await botProfile(deps.db, botId) : undefined;
      if (botId && !bot) throw denied();
      const model = bot?.model ?? (await readSettings(deps.db)).defaultModel;
      if (!model) throw new AppError("conflict", "请先为应用或 Bot 配置模型");
      return generateAppText(
        deps.models,
        model,
        input.data,
        bot ? "你是 " + bot.name + "。\n" + bot.prompt : "根据应用提交的内容完成请求。",
        signal,
      );
    };
  };
}
