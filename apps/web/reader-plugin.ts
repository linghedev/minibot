/**
 * 将独立阅读器构建为不依赖外部文件的脚本与样式。主应用只在导出 HTML 时动态加载这个虚拟模块。
 * 使用同一个 Vite 构建 API，开发环境与发布包都不需要在运行时寻找源文件。
 */
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";

async function bundle() {
  const result = await build({
    configFile: false,
    logLevel: "error",
    root: import.meta.dirname,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL("./src/offline.tsx", import.meta.url)),
        formats: ["iife"],
        name: "MinibotDocReader",
      },
      cssCodeSplit: false,
      reportCompressedSize: false,
    },
  });
  const files = Array.isArray(result) ? result[0]!.output : "output" in result ? result.output : [];
  const script = files.find((f) => f.type === "chunk"),
    style = files.find((f) => f.type === "asset" && f.fileName.endsWith(".css"));
  if (!script || script.type !== "chunk" || !style || style.type !== "asset")
    throw new Error("缺少单文件阅读器脚本或样式");
  return "export default " + JSON.stringify({ script: script.code, style: style.source });
}

/** 在首次请求或生产构建时创建可离线交付的阅读器。 */
export function readerPlugin(): Plugin {
  const id = "virtual:minibot-doc-reader";
  let content: Promise<string> | undefined;
  return {
    name: "minibot-doc-reader",
    resolveId(source) {
      if (source === id) return "\0" + id;
    },
    load(name) {
      if (name === "\0" + id) return (content ??= bundle());
    },
  };
}
