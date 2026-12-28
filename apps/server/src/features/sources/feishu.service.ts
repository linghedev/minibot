/**
 * 以 Bot 已接入的飞书自建应用身份读取资料。凭证只在这里换取短期令牌，不在连接之外保存副本。
 * 分页标记只用于当前读取，且不接受提供方返回的下一页网址。
 */
import type { BusinessSource } from "@minibot/protocol";
import { z } from "zod";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { cleanData, digest, type SourceData, type SourceItem } from "./data.ts";
import { feishuApp, sameFeishuBinding } from "./sources.repository.ts";
import {
  invalidData,
  invalidFeishuAccess,
  MAX_PAGES,
  rateLimited,
  type SourceHttp,
  tooLarge,
  validate,
} from "./transport.ts";

type FeishuSource = Extract<
  BusinessSource,
  { kind: "feishu_table" | "feishu_doc" | "feishu_calendar" }
>;
type Get = (path: string, params?: Record<string, string>) => Promise<unknown>;
/** 表格只监控条数时读取总数。内容监控要求完整结果，对话查看大表时允许带明确提示的预览。 */
export type TableRead = "preview" | "complete" | "count";
const access = z.object({
  tenant_access_token: z.string().regex(/^[\w.~-]{1,2048}$/),
  expire: z.int().positive(),
});
const envelope = z.object({ code: z.int(), data: z.unknown().optional() });
const paging = z.object({ has_more: z.boolean(), page_token: z.string().max(2048).optional() });

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const part = z.union([
  scalar,
  z
    .object({
      text: z.string().optional(),
      name: z.string().optional(),
      value: z.union([scalar, z.array(scalar)]).optional(),
    })
    .transform(({ text, name, value }) => {
      if (text !== undefined || name !== undefined) return text ?? name ?? null;
      if (Array.isArray(value)) return value.length === 1 ? (value[0] ?? null) : value.join("、");
      return value ?? null;
    }),
]);
const cell = z.union([
  part,
  z.array(part).transform((parts) => (parts.length === 1 ? (parts[0] ?? null) : parts.join("、"))),
]);
const record = z.object({
  record_id: z.string().regex(/^[\w-]{1,128}$/),
  fields: z.record(z.string().min(1).max(512), cell),
});
const records = paging.extend({ total: z.int().nonnegative(), items: z.array(record).max(100) });
const countPage = records.extend({ items: z.array(record.pick({ record_id: true })).max(1) });

const calendars = paging.extend({
  calendar_list: z
    .array(
      z.object({
        calendar_id: z.string().regex(/^[\w.@-]{1,256}$/),
        summary: z.string().optional(),
        is_deleted: z.boolean().optional(),
      }),
    )
    .max(100),
});
const eventTime = z
  .object({
    date: z.union([z.iso.date(), z.literal("")]).optional(),
    timestamp: z
      .string()
      .regex(/^\d{0,11}$/)
      .optional(),
  })
  .refine((value) => value.date || value.timestamp)
  .transform((value) => value.date || new Date(Number(value.timestamp) * 1000).toISOString());
const events = z.object({
  has_more: z.boolean().optional(),
  items: z
    .array(
      z.object({
        event_id: z.string().min(1).max(256),
        summary: z.string().optional(),
        start_time: eventTime.optional(),
        end_time: eventTime.optional(),
        status: z.enum(["cancelled", "tentative", "confirmed"]).optional(),
        recurrence: z.string().optional(),
      }),
    )
    .max(500),
});

function unwrap(raw: unknown, auth = false): unknown {
  const { code, data } = validate(envelope, raw);
  if (!code) return auth ? raw : data;
  if (code === 99991400 || code === 99991403) throw rateLimited();
  if (auth || [99991661, 99991662, 99991663, 99991664, 99991665].includes(code))
    throw invalidFeishuAccess();
  throw new AppError(
    "invalid",
    "飞书拒绝读取，请核对资源编号、开放应用的对应读取权限，并把资源共享给该应用。",
  );
}

type Page = {
  has_more: boolean;
  page_token?: string | undefined;
  total?: number;
  items: SourceItem[];
};

async function collect(
  get: Get,
  path: string,
  params: Record<string, string>,
  parse: (data: unknown) => Page,
  preview = false,
) {
  const seen = new Set<string>();
  const items: SourceItem[] = [];
  let total: number | undefined;
  let token: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = parse(
      await get(path, {
        ...params,
        page_size: "100",
        ...(token && { page_token: token }),
      }),
    );
    total ??= data.total;
    if (total !== data.total) throw invalidData();
    if (data.has_more) {
      token = data.page_token;
      if (!token || seen.has(token)) throw invalidData();
      seen.add(token);
    }
    items.push(...data.items);
    if (total !== undefined) {
      const more = total > items.length;
      if (total < items.length || data.has_more !== more) throw invalidData();
      if (total > MAX_PAGES * 100) {
        if (preview) return { fields: { count: total }, items };
        throw tooLarge();
      }
    }
    if (!data.has_more) {
      return { fields: { count: items.length }, items };
    }
  }
  throw tooLarge();
}

async function readResource(
  source: FeishuSource,
  get: Get,
  domain: string,
  now: Date,
  mode: TableRead,
): Promise<SourceData> {
  if (source.kind === "feishu_doc") {
    const data = await get("docx/v1/documents/" + source.documentId + "/raw_content");
    const fields = validate(z.object({ content: z.string() }), data);
    return { link: "https://" + domain + "/docx/" + source.documentId, fields };
  }
  if (source.kind === "feishu_table") {
    const { baseId, tableId, recordId, viewId } = source;
    const path = "bitable/v1/apps/" + baseId + "/tables/" + tableId + "/records";
    const link = "https://" + domain + "/base/" + baseId + "?table=" + tableId;
    if (recordId) {
      const result = validate(z.object({ record }), await get(path + "/" + recordId));
      if (result.record.record_id !== recordId) throw invalidData();
      return { link: link + "&record=" + recordId, fields: result.record.fields };
    }
    const tableLink = link + (viewId ? "&view=" + viewId : "");
    const params: Record<string, string> = viewId ? { view_id: viewId } : {};
    if (mode === "count") {
      // 计数只依赖分页元数据，不解析第一行的附件、公式或关联记录。
      const result = validate(countPage, await get(path, { ...params, page_size: "1" }));
      if (
        result.items.length !== Math.min(1, result.total) ||
        result.has_more !== result.total > 1 ||
        (result.has_more && !result.page_token)
      )
        throw invalidData();
      return { link: tableLink, fields: { count: result.total } };
    }
    const rows = await collect(
      get,
      path,
      params,
      (data) => {
        const result = validate(records, data);
        return {
          ...result,
          items: result.items.map((row) => ({ id: row.record_id, fields: row.fields })),
        };
      },
      mode === "preview",
    );
    return { link: tableLink, ...rows };
  }
  const link = "https://applink." + domain + "/client/calendar/open";
  const path = "calendar/v4/calendars";
  if (!source.calendarId) {
    const rows = await collect(get, path, {}, (data) => {
      const result = validate(calendars, data);
      return {
        ...result,
        items: result.calendar_list
          .filter((item) => !item.is_deleted)
          .map((item) => ({ id: item.calendar_id, fields: { summary: item.summary ?? "" } })),
      };
    });
    return { link, ...rows };
  }
  const start = source.from ? Date.parse(source.from) : now.getTime();
  const end = source.until ? Date.parse(source.until) : start + 7 * 86_400_000;
  // 时间范围查询不能翻页，飞书可能静默截断达到 page_size 的结果。
  const data = validate(
    events,
    await get(path + "/" + encodeURIComponent(source.calendarId) + "/events", {
      start_time: String(Math.floor(start / 1000)),
      end_time: String(Math.ceil(end / 1000)),
      page_size: "500",
    }),
  );
  if (data.has_more || data.items.length >= 500) throw tooLarge();
  const items = data.items
    .filter((item) => item.status !== "cancelled")
    .map((item) => {
      if (!item.start_time || !item.end_time) throw invalidData();
      return {
        id: item.event_id,
        fields: {
          summary: item.summary ?? "",
          start: item.start_time,
          end: item.end_time,
          status: item.status ?? null,
          recurrence: item.recurrence ?? null,
        },
      };
    });
  return { link, fields: { count: items.length }, items };
}

/** 来源和接入都按任务所在 Bot 查找。返回的接入版本供交付前复核，换账号后重新建立基准。 */
export async function readFeishu(
  db: Db,
  botId: string,
  source: FeishuSource,
  http: SourceHttp,
  now: Date,
  mode: TableRead,
) {
  const app = await feishuApp(db, botId);
  if (app?.credentials?.platform !== "feishu")
    throw new AppError(
      "not-found",
      "这个 Bot 尚未接入飞书，请先在 Bot 设置的「接入聊天软件」里接入飞书并给应用开通读取权限。",
    );
  const { appId, secret, lark } = app.credentials;
  const binding = { id: app.id, version: app.version };
  const domain = lark ? "larksuite.com" : "feishu.cn";
  const base = "https://open." + domain + "/open-apis/";
  const raw = await http(new URL(base + "auth/v3/tenant_access_token/internal"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: secret }),
  });
  const { tenant_access_token: token } = validate(access, unwrap(raw, true));
  const get: Get = async (path, params = {}) => {
    if (!(await sameFeishuBinding(db, botId, binding))) throw changedApp();
    const url = new URL(base + path);
    url.search = new URLSearchParams(params).toString();
    return unwrap(await http(url, { headers: { Authorization: "Bearer " + token } }));
  };
  const data = await readResource(source, get, domain, now, mode);
  return {
    data: cleanData(data, [secret, token, appId]),
    binding,
    identity: digest(domain + "/" + appId),
  };
}

/** 连接变更后不再使用先前取得的内容。 */
export function changedApp() {
  return new AppError("gone", "飞书接入已断开或更换，请核对这个 Bot 的接入后重新读取。");
}
