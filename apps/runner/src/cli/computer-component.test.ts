/** 用临时签名的应用和模拟下载验证安装过程。测试不会启动样例程序。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { release, tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import pkg from "#package.json" with { type: "json" };
import { runProcess } from "#runtime/process.ts";
import { enabledComputer, installComputer } from "./computer-component.ts";

const skip =
  process.platform !== "darwin" ||
  process.arch !== "arm64" ||
  Number(release().split(".")[0]) < 23 ||
  !process.getuid?.();

const run = (command: string, args: string[]) =>
  runProcess({ command, args, cwd: "/", env: { PATH: "/usr/bin:/bin" } });
const version = pkg.version;
const repository = "example/minibot";
const appName = "Minibot Computer Use.app";

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function temporaryHome(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "minibot-computer-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

async function fixture(home: string) {
  const app = join(home, appName);
  const macos = join(app, "Contents", "MacOS");
  const executable = join(macos, "minibot-computer-use");
  await mkdir(macos, { recursive: true });
  const architectures = await run("/usr/bin/lipo", ["-archs", "/usr/bin/true"]);
  const arch = architectures.trim().split(/\s+/).includes("arm64") ? "arm64" : "arm64e";
  await run("/usr/bin/lipo", ["/usr/bin/true", "-thin", arch, "-output", executable]);
  await writeFile(
    join(app, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.minibot.computer-use.dev</string>
<key>CFBundleExecutable</key><string>minibot-computer-use</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version.split("-")[0]}</string>
<key>CFBundleVersion</key><string>${version.split("-")[0]}</string>
<key>MinibotVersion</key><string>${version}</string>
</dict></plist>`,
  );
  await run("/usr/bin/codesign", ["--force", "--sign", "-", app]);
  const zip = join(home, "release.zip");
  const pack = async () => {
    await rm(zip, { force: true });
    await run("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, zip]);
    return {
      version,
      repository,
      platform: "darwin",
      arch: "arm64",
      sha256: digest(await readFile(zip)),
      executableSha256: digest(await readFile(executable)),
      teamId: null,
    } as const;
  };
  return { app, zip, pack };
}

test("开发版仅接受匹配清单的本地归档，安装记录需显式启用", { skip }, async (t) => {
  const home = await temporaryHome(t);
  const { zip, pack } = await fixture(home);
  const manifest = await pack();
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw new Error("意外联网");
  });
  const signal = new AbortController().signal;
  await assert.rejects(
    installComputer(home, zip, signal, async () => undefined),
    /缺少有效/,
  );
  await assert.rejects(
    installComputer(home, undefined, signal, async () => manifest),
    /开发版/,
  );
  await assert.rejects(
    installComputer(home, zip, signal, async () => ({ ...manifest, sha256: "0".repeat(64) })),
    /SHA256/,
  );
  const store = join(home, "components");
  assert.deepEqual(await readdir(store), []);
  await installComputer(home, zip, signal, async () => manifest);
  const [directory] = await readdir(store);
  assert.ok(directory);
  const installed = join(store, directory);
  assert.deepEqual(
    (await readdir(installed)).toSorted(),
    [appName, "install.json", "ready"].toSorted(),
  );
  assert.equal(await enabledComputer(home), undefined);
  await assert.rejects(
    installComputer(home, zip, signal, async () => manifest),
    /已安装/,
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test("固定归档中的链接和错误的可执行文件摘要均拒绝并清理", { skip }, async (t) => {
  const home = await temporaryHome(t);
  const { app, zip, pack } = await fixture(home);
  const signal = new AbortController().signal;
  const manifest = await pack();
  await assert.rejects(
    installComputer(home, zip, signal, async () => ({
      ...manifest,
      executableSha256: "0".repeat(64),
    })),
    /校验失败/,
  );
  await run("/bin/chmod", ["0775", join(app, "Contents")]);
  const writable = await pack();
  await assert.rejects(
    installComputer(home, zip, signal, async () => writable),
    /校验失败/,
  );
  await run("/bin/chmod", ["0755", join(app, "Contents")]);
  await symlink("/etc/passwd", join(app, "Contents", "unexpected"));
  const unsafe = await pack();
  await assert.rejects(
    installComputer(home, zip, signal, async () => unsafe),
    /校验失败/,
  );
  assert.deepEqual(await readdir(join(home, "components")), []);
});

test("下载只接受可信的发布跳转，取消时清理安装记录", { skip }, async (t) => {
  const home = await temporaryHome(t);
  const abort = new AbortController();
  const manifest = {
    version,
    repository,
    platform: "darwin",
    arch: "arm64",
    sha256: "0".repeat(64),
    executableSha256: "0".repeat(64),
    teamId: "0123456789",
  } as const;
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(null, { status: 302, headers: { location: "https://example.org/secret" } }),
  );
  await assert.rejects(
    installComputer(home, undefined, abort.signal, async () => manifest),
    {
      message: "无法下载 computer 发布归档，请核对网络连接。",
    },
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(
    String(fetch.mock.calls[0]?.arguments[0]),
    `https://github.com/${repository}/releases/download/v${version}/minibot-computer-use-darwin-arm64.zip`,
  );
  fetch.mock.mockImplementation(async () => {
    abort.abort();
    return new Response("cancelled");
  });
  await assert.rejects(installComputer(home, undefined, abort.signal, async () => manifest));
  assert.deepEqual(await readdir(join(home, "components")), []);
});
