/** 用 0012 的安装样本验证升级、工作环境确认和历史数据保留。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Bot, Chat } from "@minibot/protocol/api";
import { asc, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { openDatabase } from "#core/db/client.ts";
import { deliverables, files, messages, routines, runs, settings } from "#core/db/schema/index.ts";
import { hashCredential } from "#features/machines/machine-auth.service.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner, TEST_WORKSPACE_KEY } from "#testing/runner.ts";

const migrationDir = new URL("../../../drizzle/", import.meta.url);

function copyLegacyMigrations(folder: string): void {
  const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", migrationDir), "utf8")) as {
    entries: { idx: number; tag: string }[];
  };
  const entries = journal.entries.filter(({ idx }) => idx <= 12);
  mkdirSync(join(folder, "meta"));
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const { tag } of entries)
    cpSync(new URL(`${tag}.sql`, migrationDir), join(folder, `${tag}.sql`));
}

describe("工作环境升级", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("应用迁移后重启，原主机、远端和未安排 Bot 继续用原身份；远端须明确授权", async () => {
    const name = `workspace_${randomUUID().replaceAll("-", "")}`;
    const url = new URL(t.url);
    url.pathname = `/${name}`;
    await t.db.execute(sql`create database ${sql.identifier(name)} template template0`);
    const folder = mkdtempSync(join(tmpdir(), "minibot-workspace-migrations-"));
    const hostCredential = "old-host-credential";
    const remoteCredential = "old-remote-credential";
    try {
      copyLegacyMigrations(folder);
      const old = postgres(url.href, { onnotice: false });
      try {
        await migrate(drizzle(old), { migrationsFolder: folder });
        await old`
          insert into machines (id, name, os, arch, runner_version, is_host, credential_hash)
          values ('host', '主机', 'linux', 'x64', '3', true, ${hashCredential(hostCredential)}),
                 ('remote', '远端', 'linux', 'x64', '3', false, ${hashCredential(remoteCredential)})
        `;
        await old`
          insert into settings (id, join_key, host_bot_created, default_timezone)
          values (1, 'legacy-team-key', true, 'UTC')
        `;
        await old`
          insert into bots (id, name, machine_id, memory)
          values ('host-bot', '团队助手', 'host', '原主机记忆'), ('remote-bot', '日报', 'remote', '原远端记忆'),
                 ('idle-bot', '未安排', null, '原未安排记忆')
        `;
        await old`
          insert into channels (id, bot_id)
          values ('host-chat', 'host-bot'), ('remote-chat', 'remote-bot'), ('idle-chat', 'idle-bot')
        `;
        await old`insert into channels (id, name,lead_bot_id) values ('group','日报群','remote-bot')`;
        await old`insert into chat_members (channel_id,bot_id,position) values ('group','remote-bot',0)`;
        await old`
          insert into routines (id, name, instruction, cron, bot_id, channel_id, enabled, count)
          values ('old-schedule', '日报', '整理日报', '0 9 * * *', 'remote-bot', 'remote-chat', true, 6),
                 ('old-idle', '巡检', '巡检', '0 9 * * *', 'idle-bot', 'idle-chat', false, 0)
        `;
        await old`
          insert into runs (id, channel_id, session_id, bot_id, machine_id, status)
          values ('old-run', 'remote-chat', 'remote-chat', 'remote-bot', 'remote', 'succeeded')
        `;
        await old`
          insert into messages (id, channel_id, author_kind, author_id, parts, run_id)
          values ('old-message', 'remote-chat', 'bot', 'remote-bot',
                  '[{"kind":"text","text":"旧日报"}]', 'old-run')
        `;
        await old`insert into files (id, name, mime, size) values ('old-file', '日报.txt', 'text/plain', 19)`;
        await old`
          insert into deliverables (id, file_id, bot_id, bot_name, channel_id, run_id)
          values ('old-result', 'old-file', 'remote-bot', '日报', 'remote-chat', 'old-run')
        `;
      } finally {
        await old.end();
      }

      const first = await openDatabase(url.href);
      await first.close();
      const current = await openDatabase(url.href);
      try {
        const deps = await testDeps(current.db);
        const web = testClient(deps.http);
        await web.post("/api/setup", {
          name: "老板",
          email: "boss@example.com",
          password: "correct horse",
        });
        const group = (await web.get<Chat[]>("/api/chats")).body.find(
          (chat) => chat.id === "group",
        );
        assert.equal(group?.kind, "group");
        assert.deepEqual(group.memberBotIds, ["remote-bot"]);
        assert.deepEqual(await deps.chats.eligibleBots("group"), [
          { id: "remote-bot", name: "日报" },
        ]);
        const list = async () =>
          (await web.get<Bot[]>("/api/bots")).body.toSorted((a, b) => a.id.localeCompare(b.id));
        assert.deepEqual(
          (await list()).map((bot) => [
            bot.id,
            bot.machineId,
            bot.chatId,
            bot.workspace?.status,
            bot.memory,
          ]),
          [
            ["host-bot", "host", "host-chat", "offline", "原主机记忆"],
            ["idle-bot", undefined, "idle-chat", "pending", "原未安排记忆"],
            ["remote-bot", "remote", "remote-chat", "confirm", "原远端记忆"],
          ],
        );
        for (const body of [{ machineId: null }, { machineId: "remote" }]) {
          assert.equal(
            (await web.post("/api/bots", { name: "拒绝", prompt: "", ...body })).status,
            400,
          );
          assert.equal((await web.patch("/api/bots/remote-bot", body)).status, 400);
        }
        assert.equal(
          (await web.patch("/api/bots/remote-bot", { prompt: "整理历史资料" })).status,
          200,
        );

        const host = await joinRunner(deps.hub, { machineId: "host", credential: hostCredential });
        const remote = await joinRunner(deps.hub, {
          machineId: "remote",
          host: false,
          credential: remoteCredential,
          workspaceKey: TEST_WORKSPACE_KEY,
        });
        await deps.persist.settled();
        // 历史任务缺少派发时的版本，无法证明补报不会覆盖升级前的主本。
        remote.receive({
          type: "done",
          jobId: "old-run",
          seq: 1,
          status: "succeeded",
          memory: "旧回执",
        });
        await deps.persist.settled();
        assert.equal((await list()).find((bot) => bot.id === "remote-bot")?.memory, "原远端记忆");
        assert.deepEqual(
          (await list()).map((bot) => bot.workspace),
          [
            { id: "host-bot", status: "ready" },
            { id: "idle-bot", status: "pending" },
            { id: "remote-bot", status: "ready" },
          ],
        );
        assert.deepEqual(
          [...host.sent, ...remote.sent].filter((message) => message.type === "job"),
          [],
        );
        assert.deepEqual(
          await current.db
            .select({ id: routines.id, enabled: routines.enabled, count: routines.count })
            .from(routines)
            .orderBy(asc(routines.id)),
          [
            { id: "old-idle", enabled: false, count: 0 },
            { id: "old-schedule", enabled: true, count: 6 },
          ],
        );
        assert.deepEqual(
          await current.db.select({ machineId: runs.machineId, status: runs.status }).from(runs),
          [{ machineId: "remote", status: "succeeded" }],
        );
        assert.deepEqual(await current.db.select({ parts: messages.parts }).from(messages), [
          { parts: [{ kind: "text", text: "旧日报" }] },
        ]);
        assert.deepEqual(await current.db.select({ id: files.id }).from(files), [
          { id: "old-file" },
        ]);
        assert.deepEqual(
          await current.db
            .select({ id: deliverables.id, fileId: deliverables.fileId })
            .from(deliverables),
          [{ id: "old-result", fileId: "old-file" }],
        );
        assert.equal((await current.db.select().from(settings))[0]?.hostBotCreated, true);
      } finally {
        await current.close();
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await t.db.execute(sql`drop database ${sql.identifier(name)} with (force)`);
    }
  });
});
