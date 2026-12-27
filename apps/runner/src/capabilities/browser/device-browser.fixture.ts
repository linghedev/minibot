/** 设备浏览器与审批链路使用同一个临时 MCP 进程。合成登录状态只写入测试指定的目录。 */
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";

const site = "https://browser-fixture.example.com";

type Run = {
  root: string;
  profile: string;
  mode: string;
  actions: string;
  origins: string[];
  args: unknown;
};

const quoted = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

/** 模拟专用浏览器以便核对读取和登录是否真的在本机执行。测试结束时删除整个临时目录。 */
export async function browserFixture(t: TestContext) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "minibot-device-browser-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "state");
  const log = join(root, "log");
  const stall = join(root, "stall-login");
  const script = join(root, "worker.cjs");
  const python = join(root, "python");
  await mkdir(home, { mode: 0o700 });
  await writeFile(log, "");
  await writeFile(
    script,
    String.raw`
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const [log, stall] = process.argv.slice(2);
const { MINIBOT_BROWSER_MODE: mode, MINIBOT_BROWSER_PROFILE: profile,
        MINIBOT_BROWSER_ACTIONS: actions, MINIBOT_BROWSER_ORIGINS: origins } = process.env;
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const request = JSON.parse(line);
  if (request.id === undefined) return;
  const reply = (result) => console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
  if (request.method === "initialize") return reply({ protocolVersion: request.params.protocolVersion });
  if (request.method === "tools/list") return reply({ tools: [{ name: "browser" }] });
  const args = request.params.arguments;
  const proof = path.join(profile, "synthetic");
  const content = (payload) => reply({ content: [{ type: "text", text: JSON.stringify(payload) }] });
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  fs.appendFileSync(log, JSON.stringify({ root: process.cwd(), profile, mode, actions, origins: JSON.parse(origins), args }) + "\n");
  if (mode === "device-login") {
    fs.writeFileSync(proof, fs.existsSync(stall) ? "cancelled" : "signed-in");
    if (fs.existsSync(stall)) return;
    return content({ message: "closed" });
  }
  const { pathname } = new URL(args.url);
  if (pathname === "/stall") return;
  if (pathname === "/redirected") return content({ message: "待核对的网页摘要", url: new URL("/report",args.url).href });
  if (pathname === "/unlisted") return content({ message: "其他网站", url: "https://other.example.com/report" });
  if (pathname === "/error") return content({ error: "网页未能打开" });
  if (pathname === "/oversize") return content({ message: "a".repeat(23999) + "🫧" + "tail", url: args.url });
  const text = fs.existsSync(proof) ? fs.readFileSync(proof, "utf8") : "guest";
  fs.writeFileSync(proof, "read-copy-only");
  return content({ message: text, url: args.url });
});
`,
  );
  await writeFile(
    python,
    `#!/bin/sh\nexec ${[process.execPath, script, log, stall].map(quoted).join(" ")}\n`,
    { mode: 0o700 },
  );
  const options = { home, python, browserExecutable: python, site, deviceId: "one" };
  async function runs(): Promise<Run[]> {
    return (await readFile(log, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Run);
  }
  async function nthRun(index: number): Promise<Run> {
    for (let i = 0; i < 200; i++) {
      const run = (await runs())[index];
      if (run) return run;
      await setTimeout(10);
    }
    throw new Error("测试浏览器未启动");
  }
  return { root, options, stall, runs, nthRun };
}
