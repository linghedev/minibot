import { describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";
import { chineseComments, exportJsdoc, moduleComment, noRawSvg, runnerLayers } from "./index.ts";

RuleTester.describe = describe;
RuleTester.it = it;
const tester = new RuleTester();

tester.run("chinese-comments", chineseComments, {
  valid: [
    "// 重连前等一秒\nfoo();",
    "// `ws.close()` 之后不会再触发 message\nfoo();",
    "// oxlint-disable-next-line no-console -- 启动日志\nfoo();",
    "/** @type {import('x').Y} */\nconst a = 1;",
    "// https://example.com/a/b\nfoo();",
    "// ---\nfoo();",
  ],
  invalid: [
    { code: "// wait before reconnecting\nfoo();", errors: 1 },
    { code: "/** Parses the hello message. */\nfoo();", errors: 1 },
  ],
});

tester.run("module-comment", moduleComment, {
  valid: ["/** 入口。 */\nimport 'a';", "#!/usr/bin/env node\n// 入口\nfoo();", ""],
  invalid: [
    { code: "import 'a';\n// 入口\nfoo();", errors: 1 },
    { code: "#!/usr/bin/env node\nfoo();", errors: 1 },
  ],
});

tester.run("export-jsdoc", exportJsdoc, {
  valid: [
    "/** 协议版本。 */\nexport const a = 1;",
    "const a = 1;\nexport { a };",
    "export * from 'a';",
    "/** 入口。 */\nexport default function main() {}",
  ],
  invalid: [
    { code: "export const a = 1;", errors: 1 },
    { code: "// 协议版本\nexport function a() {}", errors: 1 },
    { code: "export default {};", errors: 1 },
  ],
});

tester.run("no-raw-svg", noRawSvg, {
  valid: [{ code: "const a = <Icon name='check' />;", filename: "a.tsx" }],
  invalid: [{ code: "const a = <svg viewBox='0 0 16 16' />;", filename: "a.tsx", errors: 1 }],
});

const runtime = "apps/runner/src/runtime/local-mcp.ts";
const browser = "apps/runner/src/capabilities/browser/service.ts";
const feature = "apps/runner/src/features/browser.ts";
const server = "apps/server/src/main.ts";
tester.run("runner-layers", runnerLayers, {
  valid: [
    { filename: runtime, code: "import { startProcess } from './process.ts';" },
    { filename: runtime, code: "import { once } from 'node:events';" },
    { filename: browser, code: "import { driver } from './adapters/engine.ts';" },
    { filename: browser, code: "import { open } from '#capabilities/python/index.ts';" },
    { filename: feature, code: "import type { Browser } from '#capabilities/browser/index.ts';" },
    { filename: server, code: "import { PROTOCOL_VERSION } from '@minibot/protocol';" },
  ],
  invalid: [
    { filename: runtime, code: "import '#capabilities/browser/index.ts';", errors: 1 },
    { filename: browser, code: "import type { Job } from '#jobs/jobs.ts';", errors: 1 },
    { filename: browser, code: "export * from '#capabilities/office/commands.ts';", errors: 1 },
    { filename: feature, code: "import('#capabilities/browser/adapters/engine.ts');", errors: 1 },
    { filename: feature, code: "export { run } from '#runtime/process.ts';", errors: 1 },
    { filename: server, code: "import '@minibot/runner/skill-files';", errors: 1 },
    { filename: feature, code: "import '@minibot/server';", errors: 1 },
  ],
});
