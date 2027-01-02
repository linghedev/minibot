/** 组件命令的安装、启停、损坏恢复和显式配置都在临时目录里验证。 */
import assert from "node:assert/strict";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { installComponent } from "./component-install.ts";
import { componentEnvironment, componentStatus } from "./component-state.ts";

async function temporaryHome(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "runner-components-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function pythonFixture(
  path: string,
  failure?: "install" | "import",
  component = "browser",
): Promise<string> {
  // 用固定的测试程序替代 Python 和 pip，验证参数与环境，无需连接软件源。
  await writeFile(
    path,
    `#!${process.execPath}
const assert = require("node:assert/strict");
const { copyFileSync, mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const component = ${JSON.stringify(component)};
assert.equal(process.env.MINIBOT_WORKSPACE_KEY, undefined);
assert.equal(process.env.PIP_INDEX_URL, undefined);
assert.equal(process.env.HOME, process.env.TMPDIR);
assert.ok(process.env.HOME.startsWith(join(process.cwd(), ".install-")));
if (args.includes("--version")) {
  process.stdout.write("Python 3.12.0\\n");
} else if (args.includes("venv")) {
  const venv = join(process.cwd(), "venv");
  assert.deepEqual(args, ["-I", "-m", "venv", "--copies", venv]);
  mkdirSync(join(venv, "bin"), { recursive: true });
  copyFileSync(process.argv[1], join(venv, "bin", "python"));
  writeFileSync(join(venv, "pyvenv.cfg"), "include-system-site-packages = false\\n");
} else if (args.includes("-c")) {
  const probe = component === "office" ? "import docx, openpyxl, pptx" : "from browser_use import Browser, ax";
  assert.deepEqual(args, ["-I", "-B", "-c", probe]);
  if (component === "browser") {
    assert.equal(process.env.ANONYMIZED_TELEMETRY, "false");
    assert.equal(process.env.PYTHON_DOTENV_DISABLED, "1");
  }
  if (${failure === "import"}) {
    process.stderr.write("不应显示的 Python 导入错误");
    process.exitCode = 2;
  }
} else {
  const packages = component === "office" ? ["python-docx==1.2.0", "openpyxl==3.1.5", "python-pptx==1.0.2"] : ["browser-use==1.0.12"];
  assert.deepEqual(args, ["-I", "-m", "pip", "--isolated", "--disable-pip-version-check", "--no-input",
    "--no-cache-dir", "install", "--only-binary=:all:", "--index-url", "https://pypi.org/simple", ...packages]);
  if (${failure === "install"}) {
    process.stderr.write("不应显示的子进程输出");
    process.exitCode = 2;
  }
}
`,
    { mode: 0o700 },
  );
  return path;
}

test("组件安装要显式启用，外部路径独立生效，移除不会追随链接", async (t) => {
  const home = await temporaryHome(t);
  const python = await pythonFixture(join(home, "python"));
  const browserEnv = {
    MINIBOT_BROWSER_EXECUTABLE: python,
    MINIBOT_BROWSER_ORIGINS: "https://example.org, https://www.example.org:8443",
    MINIBOT_WORKSPACE_KEY: "test-key",
    PIP_INDEX_URL: "https://invalid.example/",
  };
  for (const [key, value] of Object.entries({ ...browserEnv, MINIBOT_HOME: home })) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
  }
  // 数据目录在首次导入时确定。确认用的是临时目录，避免改到真实的组件安装。
  assert.equal((await import("#machine/home.ts")).dataDir, home);
  const { runComponents } = await import("./components.ts");
  t.mock.method(console, "log", () => {});
  const report = t.mock.method(console, "error", () => {});
  await componentEnvironment(home, {});
  assert.equal(report.mock.callCount(), 0);
  await assert.rejects(
    runComponents(["install", "../../browser", "--python", python]),
    /支持的组件/,
  );
  await assert.rejects(runComponents(["install", "browser", "--python", "python3"]), /绝对路径/);
  await assert.rejects(runComponents(["install", "browser", "--node", python]), /只接受/);
  await assert.rejects(
    runComponents(["install", "browser", "--python", python, "--pkg", "anything"]),
    /只接受/,
  );
  await assert.rejects(lstat(join(home, "components")), { code: "ENOENT" });

  assert.equal(await runComponents(["install", "browser", "--python", python]), 0);
  assert.deepEqual(await componentEnvironment(home, browserEnv), {});
  assert.equal(await runComponents(["enable", "browser"]), 0);
  const enabled = await componentEnvironment(home, browserEnv);
  const managedPython = enabled.MINIBOT_BROWSER_PYTHON;
  assert.ok(managedPython && (await lstat(managedPython)).isFile());
  assert.deepEqual(enabled, {
    MINIBOT_BROWSER_PYTHON: managedPython,
    MINIBOT_BROWSER_EXECUTABLE: python,
    MINIBOT_BROWSER_ORIGINS: "https://example.org,https://www.example.org:8443",
  });
  assert.deepEqual(
    await componentEnvironment(home, { ...browserEnv, MINIBOT_BROWSER_PYTHON: "" }),
    {},
  );
  assert.deepEqual(await componentEnvironment(home, { MINIBOT_BROWSER_EXECUTABLE: python }), {
    MINIBOT_BROWSER_PYTHON: managedPython,
    MINIBOT_BROWSER_EXECUTABLE: python,
  });
  for (const origin of [
    "",
    "http://example.org",
    "https://*.example.org",
    "https://example.org/",
    "https://secret-user@example.org",
    "https://example.org,",
  ])
    assert.deepEqual(
      await componentEnvironment(home, { ...browserEnv, MINIBOT_BROWSER_ORIGINS: origin }),
      {},
    );
  assert.match(JSON.stringify(report.mock.calls.map((call) => call.arguments)), /精确 HTTPS/);
  assert.doesNotMatch(
    JSON.stringify(report.mock.calls.map((call) => call.arguments)),
    /secret-user|test-key|https:\/\//,
  );

  assert.equal(await runComponents(["disable", "browser"]), 0);
  assert.deepEqual(await componentEnvironment(home, browserEnv), {});
  const outside = { ...browserEnv, MINIBOT_BROWSER_PYTHON: python, MINIBOT_BROWSER_ACTIONS: "1" };
  assert.deepEqual(await componentEnvironment(home, outside), {
    ...enabled,
    MINIBOT_BROWSER_PYTHON: python,
    MINIBOT_BROWSER_ACTIONS: "1",
  });
  assert.equal(await runComponents(["enable", "browser"]), 0);
  await unlink(managedPython);
  await symlink(python, managedPython);
  assert.deepEqual(await componentEnvironment(home, browserEnv), {});
  assert.match(await componentStatus(home, browserEnv), /托管安装缺少可用的引擎入口/);
  const vendorFile = join(home, "components", "browser", "vendor.txt");
  await mkdir(dirname(vendorFile));
  await writeFile(vendorFile, "其他软件的数据");
  assert.equal(await runComponents(["remove", "browser"]), 0);
  assert.equal(await readFile(vendorFile, "utf8"), "其他软件的数据");
  assert.ok((await lstat(python)).isFile());
  assert.equal((await componentEnvironment(home, outside)).MINIBOT_BROWSER_PYTHON, python);
});

test("安装失败清理半成品，重新安装仍须启用", async (t) => {
  const home = await temporaryHome(t);
  const failing = await pythonFixture(join(home, "bad-python"), "install");
  await assert.rejects(installComponent(home, "browser", { python: failing }), {
    message: "无法安装组件的 Python 包。请核对 Python 版本、平台和 PyPI 连接。",
  });
  assert.deepEqual(await readdir(join(home, "components")), []);
  const python = await pythonFixture(join(home, "python"));
  await installComponent(home, "browser", { python });
  assert.match(await componentStatus(home, {}), /browser：托管组件已安装，待 enable/);
});

test("Office 和 Browser Use 的导入探测失败时不会发布安装", async (t) => {
  const home = await temporaryHome(t);
  for (const name of ["office", "browser"] as const) {
    const python = await pythonFixture(join(home, `${name}-python`), "import", name);
    await assert.rejects(installComponent(home, name, { python }), {
      message: "组件包无法在此 Python 中导入。请用 --python 指定独立安装的 Python。",
    });
    assert.deepEqual(await readdir(join(home, "components")), []);
  }
});

test("托管目录链接不会被读取或写入，外部配置仍可用", async (t) => {
  const home = await temporaryHome(t);
  const foreign = await temporaryHome(t);
  const python = await pythonFixture(join(foreign, "python"));
  await symlink(foreign, join(home, "components"));
  const env = {
    MINIBOT_BROWSER_PYTHON: python,
    MINIBOT_BROWSER_EXECUTABLE: python,
    MINIBOT_BROWSER_ORIGINS: "https://example.org",
  };
  assert.deepEqual(await componentEnvironment(home, env), env);
  assert.match(await componentStatus(home, env), /无法读取托管组件状态/);
  await assert.rejects(installComponent(home, "browser", { python }), /目录或状态不安全/);
  assert.deepEqual(await readdir(foreign), ["python"]);
});
