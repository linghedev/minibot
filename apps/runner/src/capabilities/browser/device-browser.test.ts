/** 用本机 MCP 替身验证公开接口的参数、配置隔离和关闭顺序。测试不访问网络和真实登录数据。 */
import assert from "node:assert/strict";
import { chmod, lstat, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { startProcess } from "#runtime/process.ts";
import { browserFixture as fixture } from "./device-browser.fixture.ts";
import {
  clearDeviceBrowser,
  clearDeviceProfiles,
  deviceBrowserRevision,
  loginDeviceBrowser,
  readDevicePage,
} from "./index.ts";

const site = "https://browser-fixture.example.com";
const signal = new AbortController().signal;
const approveFixture = async () => true;

test("解绑按设备清除所有曾登录的站点，不影响同目录中另一台设备", async (t) => {
  const { options } = await fixture(t);
  const previous = { ...options, site: "https://archive.example.com" };
  const neighbor = { ...options, deviceId: "two" };
  for (const profile of [options, previous, neighbor])
    await loginDeviceBrowser(profile, signal, approveFixture);
  await clearDeviceProfiles(options.home, options.deviceId);
  await clearDeviceProfiles(options.home, options.deviceId);
  for (const profile of [options, previous]) {
    assert.equal(await readDevicePage(profile, profile.site, signal, approveFixture), "guest");
  }
  assert.equal(await readDevicePage(neighbor, site, signal, approveFixture), "signed-in");
});

test("设备读取只派发一次同站点操作并关闭临时会话", async (t) => {
  const { options, runs } = await fixture(t);
  assert.equal(
    await readDevicePage(options, site + "/page?visible=1", signal, approveFixture),
    "guest",
  );
  const text = await readDevicePage(options, site + "/oversize", signal, approveFixture);
  assert.equal(text.length, 24000);
  assert.match(text, /（已截断）$/u);
  await assert.rejects(
    readDevicePage(options, site + "/error", signal, approveFixture),
    /网页未能打开/,
  );
  const sessions = await runs();
  assert.equal(sessions.length, 3);
  assert.equal(new Set(sessions.map(({ root }) => root)).size, 3);
  for (const run of sessions) {
    assert.equal(run.mode, "device-read");
    assert.equal(run.actions, "0");
    assert.deepEqual(run.origins, [site]);
    assert.equal(dirname(run.profile), run.root);
    await assert.rejects(lstat(run.root), { code: "ENOENT" });
  }
  assert.deepEqual(sessions[0]?.args, { op: "deviceRead", url: site + "/page?visible=1" });
});

test("人工登录只保留本设备和站点的配置，自动读取使用可丢弃的副本", async (t) => {
  const { options, nthRun } = await fixture(t);
  await loginDeviceBrowser(options, signal, approveFixture);
  const login = await nthRun(0);
  assert.equal(login.mode, "device-login");
  assert.equal(login.actions, "0");
  assert.deepEqual(login.args, { op: "deviceLogin" });
  assert.equal((await lstat(login.profile)).mode & 0o077, 0);
  assert.equal(await readDevicePage(options, site, signal, approveFixture), "signed-in");
  assert.equal(await readDevicePage(options, site, signal, approveFixture), "signed-in");
  assert.equal(await readFile(join(login.profile, "synthetic"), "utf8"), "signed-in");
  assert.equal(
    await readDevicePage({ ...options, deviceId: "../two" }, site, signal, approveFixture),
    "guest",
  );
  const other = "https://other-fixture.example.com";
  assert.equal(
    await readDevicePage({ ...options, site: other }, other, signal, approveFixture),
    "guest",
  );
  const clear = { home: options.home, deviceId: options.deviceId, site: options.site };
  await clearDeviceBrowser(clear);
  await clearDeviceBrowser(clear);
  await assert.rejects(lstat(login.profile), { code: "ENOENT" });
  assert.equal(await readDevicePage(options, site, signal, approveFixture), "guest");
});

test("登录和读取相互排斥，取消关闭会话并保留已完成的登录", async (t) => {
  const { options, stall, nthRun } = await fixture(t);
  await loginDeviceBrowser(options, signal, approveFixture);
  const read = new AbortController();
  const reading = assert.rejects(
    readDevicePage(options, site + "/stall", read.signal, approveFixture),
    /取消/,
  );
  const readRun = await nthRun(1);
  await assert.rejects(loginDeviceBrowser(options, signal, approveFixture), /正在使用/);
  await assert.rejects(clearDeviceBrowser(options), /正在使用/);
  read.abort();
  await reading;
  await assert.rejects(lstat(readRun.root), { code: "ENOENT" });

  await writeFile(stall, "");
  const login = new AbortController();
  const loggingIn = assert.rejects(
    loginDeviceBrowser(options, login.signal, approveFixture),
    /取消/,
  );
  const loginRun = await nthRun(2);
  await assert.rejects(readDevicePage(options, site, signal, approveFixture), /正在使用/);
  await assert.rejects(clearDeviceBrowser(options), /正在使用/);
  login.abort();
  await loggingIn;
  await assert.rejects(lstat(loginRun.root), { code: "ENOENT" });
  await assert.rejects(lstat(loginRun.profile), { code: "ENOENT" });
  assert.equal(await readDevicePage(options, site, signal, approveFixture), "signed-in");
});

test("拒绝越站网址、不安全的状态目录和指向外部文件的配置", async (t) => {
  const { root, options, nthRun, runs } = await fixture(t);
  await assert.rejects(
    readDevicePage(options, "https://other.example.org/", signal, approveFixture),
    /已授权/,
  );
  await assert.rejects(
    readDevicePage(options, "file:///tmp/fixture", signal, approveFixture),
    /已授权/,
  );
  await assert.rejects(
    readDevicePage(options, site.replace("https://", "https://user@"), signal, approveFixture),
    /已授权/,
  );
  await assert.rejects(
    loginDeviceBrowser({ ...options, site: site + "/" }, signal, approveFixture),
    /规范/,
  );
  await assert.rejects(
    loginDeviceBrowser({ ...options, site: "https://127.0.0.1" }, signal, approveFixture),
    /规范/,
  );
  const link = join(root, "state-link");
  await symlink(options.home, link);
  await assert.rejects(
    readDevicePage({ ...options, home: link }, site, signal, approveFixture),
    /不安全/,
  );
  await chmod(options.home, 0o755);
  await assert.rejects(readDevicePage(options, site, signal, approveFixture), /不安全/);
  await chmod(options.home, 0o700);
  assert.deepEqual(await runs(), []);

  await loginDeviceBrowser(options, signal, approveFixture);
  const run = await nthRun(0);
  const outside = join(root, "outside");
  await writeFile(outside, "outside");
  const file = join(run.profile, "synthetic");
  await rm(file);
  await symlink(outside, file);
  await assert.rejects(readDevicePage(options, site, signal, approveFixture), /不安全的文件/);
  assert.equal((await runs()).length, 1);
  const profileMarker = join(dirname(run.profile), "current");
  await rm(profileMarker);
  await symlink(outside, profileMarker);
  await assert.rejects(readDevicePage(options, site, signal, approveFixture), { code: "ELOOP" });
  await clearDeviceBrowser(options);
  assert.equal(await readFile(outside, "utf8"), "outside");
});

test("只能用当前授权版本读取，登录和清除都会使旧版本失效", async (t) => {
  const { options, runs } = await fixture(t);
  const initial = await deviceBrowserRevision(options);
  assert.equal(await deviceBrowserRevision(options), initial);
  await loginDeviceBrowser(options, signal, approveFixture);
  const loggedIn = await deviceBrowserRevision(options);
  assert.notEqual(loggedIn, initial);
  await assert.rejects(
    readDevicePage({ ...options, expectedRevision: initial }, site, signal, approveFixture),
    /重新授权/,
  );
  assert.equal((await runs()).length, 1);
  assert.equal(
    await readDevicePage({ ...options, expectedRevision: loggedIn }, site, signal, approveFixture),
    "signed-in",
  );

  await clearDeviceBrowser(options);
  const cleared = await deviceBrowserRevision(options);
  assert.notEqual(cleared, initial);
  assert.notEqual(cleared, loggedIn);
  await assert.rejects(
    readDevicePage({ ...options, expectedRevision: loggedIn }, site, signal, approveFixture),
    /重新授权/,
  );
  assert.equal(
    await readDevicePage({ ...options, expectedRevision: cleared }, site, signal, approveFixture),
    "guest",
  );
});

test("进程被强制终止后，其他进程可以重新取得站点锁", async (t) => {
  const { root, options } = await fixture(t);
  let markReady: (() => void) | undefined;
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });
  const child = startProcess(
    {
      command: process.execPath,
      args: [
        "--input-type=module",
        "-e",
        `import { withDeviceProfile } from ${JSON.stringify(new URL("./device-profile.ts", import.meta.url).href)};
        await withDeviceProfile(${JSON.stringify(options)}, () => {
          process.stdout.write("ready");
          return new Promise(() => {});
        });`,
      ],
      cwd: root,
      env: { PATH: "/usr/bin:/bin" },
    },
    (chunk) => {
      if (chunk.toString() === "ready") markReady?.();
    },
  );
  t.after(() => child.stop().then(() => undefined));
  await Promise.race([ready, child.done.then((error) => assert.fail(error?.message))]);
  await assert.rejects(clearDeviceBrowser(options), /正在使用/);
  await child.stop();
  for (let retry = 0; ; retry++) {
    try {
      await clearDeviceBrowser(options);
      break;
    } catch (error) {
      if (retry === 49 || !(error instanceof Error) || !/正在使用/u.test(error.message))
        throw error;
      await setTimeout(20);
    }
  }
  assert.equal(await readDevicePage(options, site, signal, approveFixture), "guest");
});

test(
  "macOS 设备拒绝 Edge 应用路径和指向 Edge 的别名",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const { root, options, runs } = await fixture(t);
    const bundle = join(root, "Microsoft Edge Beta.app", "Contents", "MacOS");
    await mkdir(bundle, { recursive: true });
    const executable = join(bundle, "synthetic-browser");
    await writeFile(executable, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
    const alias = join(root, "chromium-alias");
    await symlink(executable, alias);
    await assert.rejects(
      readDevicePage({ ...options, browserExecutable: executable }, site, signal, approveFixture),
      /Microsoft Edge/,
    );
    await assert.rejects(
      loginDeviceBrowser({ ...options, browserExecutable: alias }, signal, approveFixture),
      /Microsoft Edge/,
    );
    assert.deepEqual(await runs(), []);
  },
);

test("窗体关闭后取消保存保留旧登录，最终网页网址和实际摘录经本机核对才能返回", async (t) => {
  const { options } = await fixture(t);
  await loginDeviceBrowser(options, signal, approveFixture);
  const original = await deviceBrowserRevision(options);
  await assert.rejects(
    loginDeviceBrowser(options, signal, async () => false),
    /原有配置不变/,
  );
  assert.equal(await deviceBrowserRevision(options), original);
  const expected = { url: site + "/report", text: "待核对的网页摘要" };
  await assert.rejects(
    readDevicePage(options, site + "/unlisted", signal, async () => assert.fail()),
    /网页地址已变化/,
  );
  await assert.rejects(
    readDevicePage(options, site + "/redirected", signal, async (page) => {
      assert.deepEqual(page, expected);
      await assert.rejects(clearDeviceBrowser(options), /正在使用/);
      return false;
    }),
    /未同意发送/,
  );
  assert.equal(
    await readDevicePage(options, site + "/redirected", signal, async (page) => {
      assert.deepEqual(page, expected);
      return true;
    }),
    expected.text,
  );
});
