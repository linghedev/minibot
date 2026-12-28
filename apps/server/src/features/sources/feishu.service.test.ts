/** 用模拟的飞书协议响应核对应用身份、分页、字段筛选和事件时间。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import type { BusinessSource } from "@minibot/protocol";
import { bots, imApps } from "#core/db/schema/index.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { createSourcesService } from "./sources.service.ts";

const base = { kind: "feishu_table", baseId: "base123", tableId: "tbl123" } as const;
const calendarId = "feishu.cn_example@group.calendar.feishu.cn";
const now = new Date("2026-12-12T00:00:00Z");

describe("飞书开放平台只读协议", { skip: skipWithoutDatabase }, () => {
  const dbs = useTestDatabase();
  async function connect(lark = false) {
    const { db } = dbs;
    const botId = randomUUID();
    const credentials = {
      platform: "feishu" as const,
      appId: "cli_" + botId,
      secret: "test-credential",
      lark,
    };
    await db.insert(bots).values({ id: botId, name: botId });
    await db.insert(imApps).values({
      botId,
      platform: "feishu",
      credentials,
      identity: credentials.appId,
      name: "应用",
      version: "one",
    });
    const source = { botId, jobId: "job", machineId: "host", sessionId: "session" };
    return (resource: BusinessSource, respond: (url: URL) => unknown, auth?: unknown) => {
      const service = createSourcesService({
        db,
        now: () => now,
        fetch: async (input, init) => {
          const url = new URL(String(input));
          assert.equal(url.origin, lark ? "https://open.larksuite.com" : "https://open.feishu.cn");
          assert.equal(init?.redirect, "manual");
          assert.ok(init?.signal);
          assert.doesNotMatch(url.href, /test-credential|test-access/);
          if (url.pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
            assert.equal(init.method, "POST");
            assert.deepEqual(JSON.parse(String(init.body)), {
              app_id: credentials.appId,
              app_secret: "test-credential",
            });
            return Response.json(
              auth ?? { code: 0, tenant_access_token: "test-access", expire: 7200 },
            );
          }
          assert.equal(init.method ?? "GET", "GET");
          assert.equal(new Headers(init.headers).get("authorization"), "Bearer test-access");
          const body = respond(url);
          return body instanceof Response ? body : Response.json({ code: 0, data: body });
        },
      });
      return service.read(source, { source: resource });
    };
  }

  test("多维表格保留每页的视图参数，不展示附件临时链接、应用标识、分页令牌和密钥列", async () => {
    const read = await connect();
    let page = 0;
    const text = await read({ ...base, viewId: "viewA" }, (url) => {
      assert.equal(url.pathname, "/open-apis/bitable/v1/apps/base123/tables/tbl123/records");
      assert.equal(url.searchParams.get("view_id"), "viewA");
      assert.equal(url.searchParams.get("page_size"), "100");
      assert.equal(url.searchParams.get("page_token"), page === 0 ? null : "next/opaque?part=1");
      if (++page === 1)
        return {
          has_more: true,
          total: 2,
          page_token: "next/opaque?part=1",
          items: [
            {
              record_id: "recA",
              fields: {
                姓名: [{ name: "李明", id: "removed" }],
                进度: { text: "已提交", link: "https://example.test/?secret=removed" },
                报价: { type: 2, value: [123] },
                资料: [
                  {
                    name: "附件",
                    file_token: "removed",
                    tmp_url: "https://example.test/?signed=removed",
                  },
                ],
                密钥: "removed",
                备注: "test-credential test-access",
              },
            },
          ],
        };
      return {
        has_more: false,
        total: 2,
        items: [{ record_id: "recB", fields: { 姓名: "小周", 标签: ["客户", "新用户"] } }],
      };
    });
    assert.equal(page, 2);
    assert.match(text, /base123\?table=tbl123&view=viewA/);
    assert.match(text, /"count":2/);
    assert.match(text, /李明.*已提交.*"报价":123.*附件/);
    assert.match(text, /小周.*客户、新用户/);
    assert.doesNotMatch(text, /test-credential|test-access|removed|opaque|example.test/);
  });

  test("指定记录直接读取单条，失败不降级成整张表", async () => {
    const read = await connect();
    const source = { ...base, recordId: "rec1" };
    const text = await read(source, (url) => {
      assert.equal(url.pathname, "/open-apis/bitable/v1/apps/base123/tables/tbl123/records/rec1");
      assert.equal(url.search, "");
      return { record: { record_id: "rec1", fields: { 价格: 0, 在售: false } } };
    });
    assert.match(text, /"价格":0,"在售":false/);
    await assert.rejects(
      read(source, () => ({ record: { record_id: "rec2", fields: {} } })),
      /格式不对/,
    );
  });

  test("拒绝缺失、重复的分页标记和记录编号，以及被截断的单页响应", async () => {
    const read = await connect();
    for (const malformed of [
      { has_more: true, total: 3, items: [] },
      { has_more: true, total: 3, items: [], page_token: "loop" },
      { has_more: false, total: 1, items: [] },
      {
        has_more: false,
        total: 2,
        items: [
          { record_id: "a", fields: {} },
          { record_id: "a", fields: {} },
        ],
      },
      { has_more: false, total: 1, items: [{ record_id: "a", fields: "unexpected" }] },
    ])
      await assert.rejects(
        read(base, () => malformed),
        /格式不对/,
      );
    let pages = 0;
    await assert.rejects(
      read(base, () => ({ has_more: true, total: 200, items: [], page_token: "p" + ++pages })),
      /内容过多/,
    );
    assert.equal(pages, 5);
  });

  test("Lark 文档的域名只取决于应用，失败提示不会带回原始响应", async () => {
    const read = await connect(true);
    const doc = { kind: "feishu_doc", documentId: "doc1" } as const;
    const text = await read(doc, (url) => {
      assert.equal(url.pathname, "/open-apis/docx/v1/documents/doc1/raw_content");
      return { content: "会议摘要", download_url: "https://external.test/hidden" };
    });
    assert.match(text, /larksuite.com\/docx\/doc1/);
    assert.match(text, /会议摘要/);
    assert.doesNotMatch(text, /hidden/);
    for (const [code, message] of [
      [99991400, /限制/],
      [99991663, /重新接入/],
      [99991672, /读取权限/],
    ] as const)
      await assert.rejects(
        read(doc, () => Response.json({ code, msg: "unsafe-value" })),
        (error: Error) => {
          assert.match(error.message, message);
          assert.doesNotMatch(error.message, /unsafe-value/);
          return true;
        },
      );
    await assert.rejects(
      read(doc, () => assert.fail(), { code: 10003, msg: "test-credential" }),
      /重新接入/,
    );
    await assert.rejects(
      read(doc, () => assert.fail(), { code: 0, tenant_access_token: "bad\nheader", expire: 10 }),
      /格式不对/,
    );
    await assert.rejects(
      read(doc, () => ({ content: 0 })),
      /格式不对/,
    );
  });

  test("日历按 calendar_list 翻页；日程按秒查询时段，保留整日与重复规则，去掉已取消日程和会议链接", async () => {
    const read = await connect();
    const list = await read({ kind: "feishu_calendar" }, (url) => {
      assert.equal(url.pathname, "/open-apis/calendar/v4/calendars");
      if (!url.searchParams.has("page_token"))
        return {
          has_more: true,
          page_token: "cursor",
          calendar_list: [{ calendar_id: calendarId, summary: "团队日历" }],
        };
      assert.equal(url.searchParams.get("page_token"), "cursor");
      return {
        has_more: false,
        calendar_list: [{ calendar_id: "old", summary: "旧日历", is_deleted: true }],
      };
    });
    assert.match(list, /团队日历/);
    assert.ok(list.includes(calendarId));
    assert.doesNotMatch(list, /旧日历|cursor/);
    const source = { kind: "feishu_calendar", calendarId } as const;
    const text = await read(source, (url) => {
      assert.equal(
        url.pathname,
        "/open-apis/calendar/v4/calendars/" + encodeURIComponent(calendarId) + "/events",
      );
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        start_time: String(now.getTime() / 1000),
        end_time: String(now.getTime() / 1000 + 7 * 86400),
        page_size: "500",
      });
      return {
        has_more: false,
        items: [
          {
            event_id: "e",
            status: "confirmed",
            summary: "例会",
            start_time: { timestamp: "1797033600" },
            end_time: { timestamp: "1797037200" },
            recurrence: "FREQ=WEEKLY",
            vchat: { meeting_url: "do-not-expose" },
          },
          {
            event_id: "f",
            summary: "全天",
            start_time: { date: "2026-12-13" },
            end_time: { date: "2026-12-14" },
          },
          { event_id: "g", status: "cancelled", summary: "已取消" },
        ],
      };
    });
    assert.match(text, /"count":2/);
    assert.match(text, /例会.*FREQ=WEEKLY/);
    assert.match(text, /全天.*2026-12-13/);
    assert.doesNotMatch(text, /已取消|do-not-expose/);
    await read(
      { ...source, from: "2026-12-12T08:00:00+08:00", until: "2026-12-12T09:00:00+08:00" },
      (url) => {
        assert.equal(url.searchParams.get("end_time"), String(now.getTime() / 1000 + 3600));
        return { items: [] };
      },
    );
    await assert.rejects(
      read(source, () => ({ has_more: true, items: [] })),
      /内容过多/,
    );
    await assert.rejects(
      read(source, () => ({ items: [{ event_id: "e", start_time: {}, end_time: {} }] })),
      /格式不对/,
    );
  });
});
