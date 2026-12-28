/**
 * 只让 esbuild 读取提交的虚拟文件和 miniBot 发布时固定的依赖。
 * 不把项目写入宿主目录，不读取项目的包配置、启动脚本和插件。构建产物在两种托管环境通用。
 */
import { createRequire } from "node:module";
import { posix } from "node:path";
import type { AppProject } from "@minibot/protocol";
import type { Loader, Plugin } from "esbuild";
import { AppError } from "#core/errors.ts";

const require = createRequire(import.meta.url);
const allowed = {
  server: new Map([["hono", () => require.resolve("hono")]]),
  client: new Map([
    ["react", () => require.resolve("react")],
    ["react/jsx-runtime", () => require.resolve("react/jsx-runtime")],
    ["react-dom", () => require.resolve("react-dom")],
    ["react-dom/client", () => require.resolve("react-dom/client")],
  ]),
};
const loaders: Record<string, Loader> = {
  ".js": "js",
  ".ts": "ts",
  ".tsx": "tsx",
  ".jsx": "jsx",
  ".json": "json",
  ".css": "css",
};
const extensions = Object.keys(loaders);
type Target = keyof typeof allowed;
type Sources = Map<string, string>;

function projectFiles(files: Sources, target: Target): Plugin {
  return {
    name: "minibot",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return { path: args.path, namespace: "project" };
        if (args.namespace !== "project") return;
        const dep = allowed[target].get(args.path);
        if (dep) return { path: dep() };
        if (!args.path.startsWith("./") && !args.path.startsWith("../"))
          return { errors: [{ text: "项目未提供依赖 " + args.path }] };
        const source = posix.join(posix.dirname(args.importer), args.path);
        const path = [
          source,
          ...extensions.map((ext) => source + ext),
          ...extensions.map((ext) => source + "/index" + ext),
        ].find((key) => files.has(key));
        if (!path || !loaders[posix.extname(path)])
          return { errors: [{ text: "找不到项目文件 " + args.path }] };
        return { path, namespace: "project" };
      });
      build.onLoad({ filter: /.*/, namespace: "project" }, (args) => ({
        contents: files.get(args.path)!,
        loader: loaders[posix.extname(args.path)]!,
      }));
    },
  };
}

async function bundle(files: Sources, target: Target, entry: string) {
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [entry],
    outdir: "out",
    bundle: true,
    platform: "browser",
    target: "es2022",
    format: target === "server" ? "esm" : "iife",
    jsx: "automatic",
    treeShaking: true,
    write: false,
    logLevel: "silent",
    minify: true,
    metafile: true,
    legalComments: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [projectFiles(files, target)],
  }).catch((error: unknown) => {
    const reason = error instanceof Error ? error.message.split("\n")[1]?.slice(0, 300) : undefined;
    throw new AppError(
      "invalid",
      "应用构建失败，请检查 " + entry + (reason ? "（" + reason + "）" : ""),
    );
  });
  if (
    target === "server" &&
    !Object.values(result.metafile.outputs).some((output) => output.exports.includes("default"))
  )
    throw new AppError("invalid", "server.ts 必须默认导出带 fetch 方法的对象");
  const js = result.outputFiles.find((file) => file.path.endsWith(".js"))?.text;
  if (!js) throw new AppError("invalid", "没有生成 " + entry + " 的代码");
  return { js, css: result.outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "" };
}

/** 返回按文件名排序的全部迁移，预览、上线使用同样的顺序。 */
export function projectMigrations(files: AppProject["files"]) {
  return files
    .filter((f) => /^migrations\/[a-zA-Z0-9_-]+\.sql$/.test(f.path))
    .map((f) => ({ name: f.path, sql: f.content }))
    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** 实现方只做编译，不能带着 Server 的权限运行项目代码。 */
export type AppBuilder = (project: AppProject) => Promise<{ code: string; html: string }>;

/** HTML 只交给隔离的应用页面。构建的前端脚本在 DOM 就绪前加载，后端单模块由执行器接收。 */
export const buildProject: AppBuilder = async (project) => {
  const files = new Map(project.files.map((f) => [f.path, f.content]));
  const server = ["server.ts", "server.js"].find((name) => files.has(name));
  const client = ["client.tsx", "client.ts", "client.jsx", "client.js"].find((name) =>
    files.has(name),
  );
  if (!server || (!client && !files.has("index.html")))
    throw new AppError("invalid", "项目需要 server.ts 和 client.tsx 或 index.html");
  if (
    project.files.some(
      (file) => file.path.endsWith(".sql") && !/^migrations\/[a-zA-Z0-9_-]+\.sql$/.test(file.path),
    )
  )
    throw new AppError("invalid", "SQL 迁移请按 migrations/001_init.sql 命名");
  const { js: code } = await bundle(files, "server", server);
  const ui = client ? await bundle(files, "client", client) : { js: "", css: "" };
  const css = (files.get("style.css") ?? "") + "\n" + ui.css;
  const page = files.get("index.html") ?? '<main id="root"></main>';
  const script = ui.js ? "<script>" + ui.js.replace(/<\/script/gi, "<\\/script") + "</script>" : "";
  const html =
    '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
    css +
    "</style>" +
    page +
    script;
  if (Buffer.byteLength(code) > 2 * 1024 * 1024 || Buffer.byteLength(html) > 2 * 1024 * 1024)
    throw new AppError("too-large", "前端或后端构建结果超过 2 MB");
  return { code, html };
};
