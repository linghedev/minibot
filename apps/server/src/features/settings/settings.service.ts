/**
 * 全团队的设置（`settings` 表里唯一的一行）：读、改默认模型和默认时区、更换加入密钥。请求体的写法已经由 routes 用
 * `@minibot/protocol/api` 里的 schema 校验过；这里判断要看模型目录和时区数据才知道的事，写库，发事件。
 *
 * - 那一行在第一次启动时插入（`loadSettings`）：加入密钥随机生成，之后只在成员更换时变；默认时区取 server 这台机器的系统时区。
 * - 团队设置不返回任何密钥。旧加入密钥只用于识别需要升级的连接。
 *   `serverUrl` 的来源见 `core/http/server-url.ts` 的 `resolveServerUrl`。
 * - 默认模型只能选已接入的 provider 的模型；一旦选了就只能换，不能清空（退出 provider 时的清空在 `providers.service.ts` 里做）。
 * - 时区要是 server 这台机器上 Node 认识的 IANA 时区名，存的是规范写法（`features/settings/timezone.ts`）。
 *   默认时区改了之后，没写时区的例行任务跟着重排定时。
 */
import type { Settings, UpdateSettingsBody } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { reviseDefaultSchedules } from "#features/routines/routines.repository.ts";
import { revokeDestinations } from "#features/devices/operations.repository.ts";
import { AppError } from "#core/errors.ts";
import { resolveServerUrl } from "#core/http/server-url.ts";
import { type Models, modelProblem } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import { JOIN_KEY_FROM_ENV, type JoinKeyService, newJoinKey } from "./join-key.service.ts";
import { presentSettings } from "./settings.presenter.ts";
import {
  findSettingsRow,
  insertSettingsRow,
  type SettingsChanges,
  type SettingsRow,
  updateSettingsRow,
} from "./settings.repository.ts";
import { parseTimezone } from "./timezone.ts";

/**
 * 读设置；还没有那一行时先插入。多个进程同时第一次启动也只会插入一行，读到的是同一把加入密钥。
 * 不在 `createSettingsService` 里：`main.ts` 要在装配之前读出存着的加入密钥。
 * @returns 数据库里现在的值
 */
export async function loadSettings(db: Executor): Promise<SettingsRow> {
  await insertSettingsRow(db, {
    joinKey: newJoinKey(),
    defaultTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const row = await findSettingsRow(db);
  // 上面刚插入过（或者本来就有），没有就是数据库出了别的问题。
  if (!row) throw new Error("settings 表里没有数据");
  return row;
}

/**
 * 读设置。和 `loadSettings` 的区别是那一行已经有了的时候不再尝试插入。
 * @returns 数据库里现在的值
 */
export async function readSettings(db: Executor): Promise<SettingsRow> {
  return (await findSettingsRow(db)) ?? loadSettings(db);
}

/** 按名字取这次请求的请求头，如 `(name) => c.req.header(name)`。没设 `MINIBOT_URL` 时用它推断 server 的地址。 */
export type RequestHeader = (name: string) => string | undefined;

/** 设置这一层要用的东西。最后一项是例行任务的 `routines.timezoneChanged`，由 `app.ts` 交进来。 */
export type SettingsServiceDeps = {
  db: Db;
  /** 判断一个 `provider/id` 现在能不能选。 */
  models: Models;
  /** 往网页发 `changed: settings`。 */
  events: Events;
  /** 实际生效的加入密钥和更换它。 */
  joinKey: JoinKeyService;
  /** 环境变量 `MINIBOT_URL` 的值（已去掉结尾的 `/`），没设时是 `undefined`。 */
  serverUrl: string | undefined;
  /** 默认时区改了之后，没写时区的例行任务重排定时（`routines.timezoneChanged`）。 */
  timezoneChanged: (revised: readonly string[]) => Promise<void>;
};

/** 设置这一层，见 `createSettingsService`。 */
export type SettingsService = ReturnType<typeof createSettingsService>;

/** 创建设置这一层。一个 server 进程只建一个（`app.ts`）。 */
export function createSettingsService(deps: SettingsServiceDeps) {
  const { db, models, events, joinKey, serverUrl } = deps;

  async function read(header: RequestHeader): Promise<Settings> {
    const row = await readSettings(db);
    return presentSettings(row, {
      joinKeyFromEnv: joinKey.fromEnv,
      serverUrl: resolveServerUrl(serverUrl, header),
    });
  }

  return {
    /** 现在的设置。 */
    read,

    /**
     * 改默认模型和默认时区，只改写了的字段；一个都没写时什么都不改、不发事件。改了就发 `changed: settings`，
     * 改了时区还让没写时区的例行任务重排定时。
     * @returns 改完之后的设置
     * @throws 模型现在不能选、时区不是 IANA 时区名时 `invalid`，这时什么都没改
     */
    async update(body: UpdateSettingsBody, header: RequestHeader): Promise<Settings> {
      if (body.defaultModel !== undefined) {
        const problem = await modelProblem(models, body.defaultModel);
        if (problem) throw new AppError("invalid", problem);
      }
      const changes: SettingsChanges = {};
      if (body.defaultModel !== undefined) changes.defaultModel = body.defaultModel;
      if (body.timezone !== undefined) {
        const timezone = parseTimezone(body.timezone);
        if (!timezone) throw new AppError("invalid", "时区要写 IANA 时区名，例如 Asia/Shanghai");
        changes.defaultTimezone = timezone;
      }
      if (Object.keys(changes).length > 0) {
        const revised = await db.transaction(async (tx) => {
          const before = (await findSettingsRow(tx, true)) ?? (await loadSettings(tx));
          await updateSettingsRow(tx, changes);
          if (changes.defaultModel !== undefined && changes.defaultModel !== before.defaultModel)
            await revokeDestinations(tx, { defaults: true });
          if (
            changes.defaultTimezone !== undefined &&
            changes.defaultTimezone !== before.defaultTimezone
          )
            return reviseDefaultSchedules(tx);
        });
        events.publish({ type: "changed", resource: "settings" });
        if (revised) await deps.timezoneChanged(revised);
      }
      return read(header);
    },

    /**
     * 更换加入密钥：仅兼容旧客户端的轮换请求，不授予新工作环境或设备权限。发 `changed: settings`。
     * @returns 换完之后的设置
     * @throws 加入密钥来自环境变量时 `conflict`，这时不改
     */
    async rotateJoinKey(header: RequestHeader): Promise<Settings> {
      // 先看来源再更换：来自环境变量时不调 `rotate`，交进来的实现不论怎么处理这种情况都返回同一个原因。
      if (joinKey.fromEnv) throw new AppError("conflict", JOIN_KEY_FROM_ENV);
      await joinKey.rotate();
      events.publish({ type: "changed", resource: "settings" });
      return read(header);
    },
  };
}
