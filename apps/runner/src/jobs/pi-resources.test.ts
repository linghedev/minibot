import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("用 Pi 在专用目录管理本地包，遵守资源过滤规则，不读个人或项目技能", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "minibot-pi-packages-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const dataDir = join(root, "minibot");
  const agentDir = join(dataDir, "pi");
  process.env.HOME = root;
  process.env.MINIBOT_HOME = dataDir;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const { managePiPackages, loadPiResources } = await import("./pi.ts");
  const folder = join(root, "local package");
  for (const [where, name] of [
    [folder, "notes"],
    [folder, "hidden"],
    [join(root, ".agents"), "personal"],
    [join(dataDir, ".pi"), "project"],
  ] as const) {
    const dir = join(where, "skills", name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: 技能\n---\n正文`);
  }
  await mkdir(join(folder, "extensions"));
  await writeFile(join(folder, "extensions", "echo.js"), "export default function echo(){}");
  await writeFile(
    join(folder, "package.json"),
    JSON.stringify({
      name: "demo",
      pi: { extensions: ["./extensions/echo.js"], skills: ["./skills/notes"] },
    }),
  );
  await managePiPackages(["install", folder]);
  assert.match(await managePiPackages(["list"]), /local package/);
  await managePiPackages(["update", folder]);
  const { catalog } = await loadPiResources();
  assert.deepEqual(
    catalog.skills.map((s) => s.name),
    ["find-skills", "grill-me", "minibot-doc", "notes"],
  );
  assert.deepEqual(catalog.extensions, ["pi-web-access", "echo.js"]);
  assert.ok(!JSON.stringify(catalog).includes(root));
  await managePiPackages(["remove", folder]);
  assert.equal(
    (await loadPiResources()).catalog.skills.some((s) => s.name === "notes"),
    false,
  );
  await assert.rejects(managePiPackages(["install"]), /用法/);
  await assert.rejects(managePiPackages(["remove", folder]), /没有配置/);
});
