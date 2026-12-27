import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const version = (pkg: string) =>
  JSON.parse(readFileSync(new URL(`../../${pkg}/package.json`, import.meta.url), "utf8")).version;

// runner 向 server 报告的版本号取自它自己的 package.json，发布出去的版本号是 cli 的。发版时两处要一起改。
test("runner 的版本号和发布包一致", () => {
  assert.equal(version("runner"), version("cli"));
});

test("全局命令无需启动服务或配置数据库就能核对所装版本", () => {
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const output = execFileSync(process.execPath, [cli, "--version"], { env: {}, encoding: "utf8" });
  assert.equal(output.trim(), version("cli"));
});
