import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { assertVersion, DatabaseSetupError, openDatabase } from "./client.ts";
import { bots, channels, machines, messages, routines, runs } from "#core/db/schema/index.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

test("没有 DATABASE_URL 时说明要设什么", async () => {
  await assert.rejects(openDatabase(undefined), (error: Error) => {
    assert.ok(error instanceof DatabaseSetupError);
    assert.match(error.message, /没有设置 DATABASE_URL/);
    assert.match(error.message, /DATABASE_URL=postgres:\/\//);
    return true;
  });
});

test("连不上时说明原因，打印的地址里没有密码", async () => {
  await assert.rejects(
    openDatabase("postgres://someone:hunter2@127.0.0.1:1/nothing"),
    (error: Error) => {
      assert.ok(error instanceof DatabaseSetupError);
      assert.match(error.message, /连不上数据库/);
      assert.match(error.message, /没有 PostgreSQL 在监听/);
      assert.doesNotMatch(error.message, /hunter2/);
      return true;
    },
  );
});

test("版本低于 16 时拒绝", () => {
  assertVersion(160000);
  assertVersion(170002);
  assert.throws(() => assertVersion(150013), /PostgreSQL 15.*需要 16/);
});

describe("迁移和约束", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("库不存在时说明要先建库", async () => {
    const url = new URL(t.url);
    url.pathname = "/minibot_no_such_database";
    await assert.rejects(openDatabase(url.href), /这个库不存在/);
  });

  test("迁移建好全部的表，再执行一次不出错", async () => {
    const rows = await t.db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`,
    );
    assert.deepEqual(
      rows.map((r) => r.table_name),
      [
        "announcement_reads",
        "announcements",
        "artifact_projects",
        "blockers",
        "bookmarks",
        "bots",
        "bugs",
        "calendar_records",
        "canned_replies",
        "channels",
        "chat_members",
        "chat_reads",
        "chat_todos",
        "code_snippets",
        "connection_secrets",
        "connections",
        "content_tags",
        "daily_standups",
        "deliverables",
        "device_calls",
        "device_grants",
        "device_operations",
        "device_pairs",
        "devices",
        "doc_assets",
        "doc_bindings",
        "doc_comments",
        "doc_commits",
        "doc_datasets",
        "doc_nodes",
        "doc_origins",
        "doc_publications",
        "doc_requests",
        "doc_routines",
        "doc_rows",
        "doc_rules",
        "doc_shares",
        "documents",
        "draft_policies",
        "files",
        "handoffs",
        "hook_events",
        "im_accounts",
        "im_apps",
        "im_codes",
        "im_deliveries",
        "im_inbound",
        "im_inputs",
        "im_places",
        "inbox_mentions",
        "incidents",
        "intake_entries",
        "intake_forms",
        "invites",
        "knowledge_bases",
        "knowledge_bindings",
        "knowledge_chunks",
        "knowledge_documents",
        "machines",
        "mcp_results",
        "meeting_agendas",
        "meeting_notes",
        "message_attachments",
        "message_reactions",
        "message_receipts",
        "message_reminders",
        "messages",
        "milestones",
        "nudges",
        "oncall_shifts",
        "outbound_drafts",
        "password_resets",
        "project_members",
        "project_notes",
        "projects",
        "release_checks",
        "release_notes",
        "request_pool",
        "routines",
        "runs",
        "saved_items",
        "scheduled_messages",
        "sessions",
        "settings",
        "shared_rows",
        "shared_tables",
        "skill_drafts",
        "skill_files",
        "skills",
        "sprint_items",
        "sprint_retros",
        "sprints",
        "tag_links",
        "team_approvals",
        "team_decisions",
        "team_glossary",
        "team_goals",
        "team_handoffs",
        "team_polls",
        "team_skill_runs",
        "team_skills",
        "time_logs",
        "todo_subtasks",
        "todos",
        "users",
        "weekly_reports",
        "workflow_runs",
        "workflows",
      ],
    );
    const again = await openDatabase(t.url);
    await again.close();
  });

  test("旧库升级时归档机器台账，机器表不再保留这两列", async () => {
    const migration = readFileSync(
      new URL("../../../drizzle/0004_retire-machine-ledger.sql", import.meta.url),
      "utf8",
    );
    await t.db.transaction(async (tx) => {
      // 只在单独的模式里重现旧表，避免改动这组测试共用的机器。
      await tx.execute(sql`create schema legacy`);
      await tx.execute(sql`set local search_path to legacy`);
      await tx.execute(
        sql`create table machines (id text, name text, ledger text, ledger_synced_at timestamptz)`,
      );
      await tx.execute(
        sql`insert into machines values ('m1', '机器一', '历史记录', '2026-01-01Z'), ('m2', '机器二', '', null)`,
      );
      for (const statement of migration.split("--> statement-breakpoint"))
        await tx.execute(sql.raw(statement));
      const archive = await tx.execute(
        sql`select machine_id, machine_name, ledger, ledger_synced_at = '2026-01-01Z'::timestamptz as synced from machine_ledger_archive`,
      );
      assert.deepEqual(
        [...archive],
        [{ machine_id: "m1", machine_name: "机器一", ledger: "历史记录", synced: true }],
      );
      const rows = await tx.execute(sql`select * from machines order by id`);
      assert.deepEqual(
        [...rows],
        [
          { id: "m1", name: "机器一" },
          { id: "m2", name: "机器二" },
        ],
      );
    });
  });

  test("旧库升级时给成果补上交付者名称，之后删除 Bot 仍保留原成果和文件引用", async () => {
    const migration = readFileSync(
      new URL("../../../drizzle/0006_team-deliverables.sql", import.meta.url),
      "utf8",
    );
    await t.db.transaction(async (tx) => {
      await tx.execute(sql`create schema legacy_deliverables`);
      await tx.execute(sql`set local search_path to legacy_deliverables`);
      await tx.execute(sql`create table bots (id text primary key, name text not null)`);
      await tx.execute(sql`create table deliverables (
        id text primary key, file_id text not null, bot_id text not null
          constraint deliverables_bot_id_bots_id_fk references bots(id) on delete cascade
      )`);
      await tx.execute(sql`insert into bots values ('b1', '巡检'), ('b2', '财务')`);
      await tx.execute(sql`insert into deliverables values ('d1', 'f1', 'b1'), ('d2', 'f2', 'b2')`);
      for (const statement of migration.split("--> statement-breakpoint"))
        await tx.execute(sql.raw(statement));
      await tx.execute(sql`delete from bots where id = 'b1'`);
      const rows = await tx.execute(sql`select * from deliverables order by id`);
      assert.deepEqual(
        [...rows],
        [
          { id: "d1", file_id: "f1", bot_id: "b1", bot_name: "巡检" },
          { id: "d2", file_id: "f2", bot_id: "b2", bot_name: "财务" },
        ],
      );
    });
  });

  test("Bot 名全团队唯一，不区分大小写", async () => {
    const machine = {
      name: "m",
      os: "linux",
      arch: "x64",
      runnerVersion: "0",
      credentialHash: "x",
    };
    await t.db.insert(machines).values({ id: "m-name", ...machine });
    await t.db.insert(bots).values({ name: "Web-01", machineId: "m-name" });
    await assert.rejects(t.db.insert(bots).values({ name: "web-01", machineId: "m-name" }));
  });

  test("对话要么属于一个 Bot，要么是有名字的群聊", async () => {
    await assert.rejects(t.db.insert(channels).values({}));
    await assert.rejects(t.db.insert(channels).values({ botId: "nobody", name: "群" }));
  });

  test("例行任务至少有一种触发方式", async () => {
    const machine = {
      name: "m",
      os: "linux",
      arch: "x64",
      runnerVersion: "0",
      credentialHash: "x",
    };
    await t.db.insert(machines).values({ id: "m-routine", ...machine });
    const [bot] = await t.db
      .insert(bots)
      .values({ name: "巡检", machineId: "m-routine" })
      .returning();
    const [own] = await t.db.insert(channels).values({ botId: bot!.id }).returning();
    const routine = { botId: bot!.id, channelId: own!.id, name: "每日巡检", instruction: "查磁盘" };
    await assert.rejects(t.db.insert(routines).values(routine));
    await t.db.insert(routines).values({ ...routine, cron: "0 9 * * 1-5" });
  });

  test("移除机器时 Bot 留着、变成没有机器；删 Bot 时它的对话和任务一起删掉，它在群聊里说过的话留着", async () => {
    const machine = {
      name: "m",
      os: "linux",
      arch: "x64",
      runnerVersion: "0",
      credentialHash: "x",
    };
    await t.db.insert(machines).values({ id: "m-gone", ...machine });
    const [bot] = await t.db
      .insert(bots)
      .values({ name: "备份助手", machineId: "m-gone" })
      .returning();
    const [own] = await t.db.insert(channels).values({ botId: bot!.id }).returning();
    const [group] = await t.db.insert(channels).values({ name: "运维" }).returning();
    const [run] = await t.db
      .insert(runs)
      .values({ channelId: group!.id, sessionId: group!.id, botId: bot!.id, machineId: "m-gone" })
      .returning();
    const reply = { authorKind: "bot" as const, authorId: bot!.id };
    await t.db.insert(messages).values({ ...reply, channelId: own!.id });
    const [kept] = await t.db
      .insert(messages)
      .values({ ...reply, channelId: group!.id, runId: run!.id })
      .returning();

    await t.db.delete(machines).where(eq(machines.id, "m-gone"));
    const [orphan] = await t.db.select().from(bots).where(eq(bots.id, bot!.id));
    assert.equal(orphan?.machineId, null);
    const [ran] = await t.db.select().from(runs).where(eq(runs.id, run!.id));
    assert.equal(ran?.machineId, null);

    await t.db.delete(bots).where(eq(bots.id, bot!.id));
    assert.deepEqual(await t.db.select().from(bots).where(eq(bots.id, bot!.id)), []);
    assert.deepEqual(await t.db.select().from(channels).where(eq(channels.id, own!.id)), []);
    assert.deepEqual(await t.db.select().from(runs).where(eq(runs.id, run!.id)), []);
    const left = await t.db.select().from(messages).where(eq(messages.authorId, bot!.id));
    assert.deepEqual(
      left.map((m) => [m.id, m.channelId, m.runId]),
      [[kept!.id, group!.id, null]],
    );
  });
});
