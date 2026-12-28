/**
 * 不改业务层即可登记新的运行环境。借助记录调用的执行器和两份真实的本地存储，
 * 检查默认值、既有应用归属、重新装配、下线与关闭时的资源释放。
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { SignedIn } from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import { testDeps } from "#testing/app.ts";
import { starterProject } from "#testing/app-project.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import type { BackendProvider } from "./backends.ts";
import { createLocalStorage } from "./storage/local.ts";

const request = (name?: string) =>
  new Request("https://app.invalid/api/data", name ? { method: "POST", body: name } : {});

describe("运行环境替换", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("新建项目使用默认环境，既有应用保留原数据，原环境下线后不能暗中回退", async (context) => {
    const root = await mkdtemp(join(tmpdir(), "mb-app-providers-"));
    const events: string[] = [];
    let failed = false;
    function provider(id: string): BackendProvider {
      return {
        id,
        name: "环境 " + id,
        open() {
          events.push("open " + id);
          return {
            prepare: async ({ appId, version }) => {
              if (failed) throw new AppError("conflict", "模拟目标环境故障");
              events.push("prepare " + id + " " + appId + " " + version);
            },
            storage: createLocalStorage(join(root, id)),
            runtime: {
              async run(input) {
                const value = await input.invoke("KV.get", ["name"]);
                if (input.request.method === "POST")
                  await input.invoke("KV.put", ["name", await input.request.text()]);
                return Response.json({ environment: id, value });
              },
              async close() {
                events.push("close " + id);
              },
            },
          };
        },
      };
    }
    const local = provider("local"),
      edge = provider("custom-edge");
    const deps = await testDeps(t.db, { hosting: { providers: [local, edge] } });
    const web = testClient(deps.http);
    context.after(async () => {
      await deps.apps.close();
      await rm(root, { recursive: true, force: true });
    });
    const user = (
      await web.post<SignedIn>("/api/setup", {
        email: "host@example.test",
        password: "only for tests",
        name: "托管",
      })
    ).body.member;
    assert.equal((await deps.apps.list(user)).settings.backends.length, 2);
    assert.equal(events.length, 0);
    const a = await deps.apps.create(
      user,
      { name: "第一个", slug: "first" },
      starterProject("第一个"),
    );
    await deps.apps.activate(user, a.id, 1, false);
    assert.ok(events.includes("prepare local " + a.id + " 1"));
    await deps.apps.run(user, a.id, false, request("本机记录"));
    assert.equal(
      (await web.patch("/api/apps/hosting", { defaultBackend: "custom-edge" })).status,
      200,
    );
    const b = await deps.apps.create(
      user,
      { name: "第二个", slug: "second" },
      starterProject("第二个"),
    );
    await deps.apps.activate(user, b.id, 1, false);
    assert.deepEqual(await (await deps.apps.run(user, b.id, false, request("新环境记录"))).json(), {
      environment: "custom-edge",
      value: null,
    });
    assert.deepEqual(await (await deps.apps.run(user, a.id, false, request())).json(), {
      environment: "local",
      value: "本机记录",
    });
    assert.equal((await web.patch("/api/apps/" + a.id, { backend: "custom-edge" })).status, 400);
    assert.equal((await web.patch("/api/apps/hosting", { defaultBackend: "missing" })).status, 409);
    failed = true;
    assert.equal(
      (
        await web.patch("/api/apps/" + a.id + "/runtime", {
          from: "local",
          to: "custom-edge",
          activeVersion: 1,
          previewVersion: null,
        })
      ).status,
      409,
    );
    assert.deepEqual(await (await deps.apps.run(user, a.id, false, request())).json(), {
      environment: "local",
      value: "本机记录",
    });
    assert.equal((await deps.apps.get(user, a.id)).backend, "local");
    await deps.apps.close();
    assert.equal(events.filter((entry) => entry === "close local").length, 1);
    assert.equal(events.filter((entry) => entry === "close custom-edge").length, 1);
    const next = await testDeps(t.db, {
      hosting: { providers: [{ id: "local", name: "本地" }, edge] },
    });
    context.after(() => next.apps.close());
    const overview = await next.apps.list(user);
    assert.equal(overview.settings.defaultBackend, "custom-edge");
    assert.equal(overview.apps.find((app) => app.id === a.id)?.backend, "local");
    await assert.rejects(next.apps.run(user, a.id, false, request()), { kind: "conflict" });
    assert.deepEqual(await (await next.apps.run(user, b.id, false, request())).json(), {
      environment: "custom-edge",
      value: "新环境记录",
    });
  });
});
