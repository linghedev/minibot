/**
 * 独立应用使用编译好的 ESM、类型和样式。工作区内继续直接使用 TypeScript 源文件。
 * 输出清单只包含当前包的运行时依赖，不携带构建命令和开发环境。
 */
import { copyFileSync, writeFileSync } from "node:fs";
import manifest from "./package.json" with { type: "json" };
const target = new URL("./dist/package/", import.meta.url);
const path = (name: string) => name.replace(/^\.\/src\//, "./").replace(/\.tsx?$/, ".js");
const imports = Object.fromEntries(
  Object.entries(manifest.imports).map(([key, value]) => [key, path(value)]),
);
const entries = Object.fromEntries(
  Object.entries(manifest.exports).map(([key, value]) => {
    const file = path(typeof value === "string" ? value : value.default);
    const types = (file.endsWith(".js") ? file.slice(0, -3) : file) + ".d.ts";
    return [key, { types, default: file }];
  }),
);
const {
  name,
  version,
  license,
  type,
  dependencies,
  peerDependencies,
  peerDependenciesMeta,
  sideEffects,
} = manifest;
writeFileSync(
  new URL("package.json", target),
  JSON.stringify(
    {
      name,
      version,
      license,
      type,
      private: true,
      sideEffects,
      exports: entries,
      imports,
      dependencies,
      peerDependencies,
      peerDependenciesMeta,
    },
    null,
    2,
  ) + "\n",
);
for (const filename of ["style.css", "diagrams.css", "reports.css", "style.css.d.ts"])
  copyFileSync(
    new URL("./src/react/" + filename, import.meta.url),
    new URL("react/" + filename, target),
  );
copyFileSync(new URL("../../LICENSE", import.meta.url), new URL("LICENSE", target));
copyFileSync(new URL("./README.md", import.meta.url), new URL("README.md", target));
