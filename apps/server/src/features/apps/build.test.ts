/** 构建器只解析项目文件和允许的依赖，不加载宿主脚本。两个入口各自生成可独立交付的文本。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildProject, projectMigrations } from "./build.ts";
import { starterProject } from "#testing/app-project.ts";

const project = (source: string, client = "") => ({
  files: [
    { path: "server.ts", content: source },
    { path: "client.tsx", content: client || 'document.body.textContent="hello"' },
  ],
  tools: [],
  summary: "测试项目",
});

test("示例打包 React 和 Hono，应用名不能截断前端脚本", async () => {
  const { html, code } = await buildProject(starterProject("团队</script><script>演示"));
  assert.ok(code.includes("tasks"));
  assert.ok(!code.includes('from"hono"'));
  assert.match(html, /id="root"/);
  assert.equal(html.match(/<\/script>/gi)?.length, 1);
});

test("解析项目相对路径、样式、JSON，构建时不执行用户代码", async () => {
  const sample = project(
    'import {word} from "./lib/text"; throw new Error("只在应用内执行"); export default {fetch(){return new Response(word)}}',
    'import "./page.css"; import data from "./label.json"; document.body.textContent=data.title;',
  );
  sample.files.push(
    { path: "lib/text.ts", content: 'export const word="hello"' },
    { path: "page.css", content: ".hidden{display:none}" },
    { path: "label.json", content: '{"title":"Todo"}' },
  );
  const { html, code } = await buildProject(sample);
  assert.match(html, /\.hidden\{display:none\}/);
  assert.match(html, /Todo/);
  assert.match(code, /hello/);
  assert.deepEqual(
    projectMigrations([
      { path: "migrations/002.sql", content: "select 2" },
      { path: "migrations/001.sql", content: "select 1" },
    ]).map((m) => m.name),
    ["migrations/001.sql", "migrations/002.sql"],
  );
});

test("拒绝文件系统、未声明依赖、跨端引用、缺失入口和错误的迁移目录", async () => {
  const server = 'export default {fetch(){return new Response("OK")}}';
  for (const path of [
    "node:fs",
    "fs",
    "../package.json",
    "/etc/passwd",
    "react",
    "https://example.test/a.js",
  ]) {
    await assert.rejects(buildProject(project("import " + JSON.stringify(path) + ";" + server)), {
      kind: "invalid",
    });
  }
  await assert.rejects(buildProject(project(server, 'import "hono"')), { kind: "invalid" });
  await assert.rejects(buildProject(project("export const x=1;")), { kind: "invalid" });
  await assert.rejects(buildProject({ files: [], tools: [], summary: "" }), { kind: "invalid" });
  const sample = project(server);
  sample.files.push({ path: "init.sql", content: "select 1" });
  await assert.rejects(buildProject(sample), { kind: "invalid" });
});
