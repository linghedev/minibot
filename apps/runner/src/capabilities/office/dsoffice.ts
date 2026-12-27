/** DeepSeek LibreOffice Kit 的命令行适配器。固定版本、参数、渲染预算和系统字体范围。 */
import { constants, readFileSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import {
  FILE_MAX_BYTES,
  officeConversions,
  officeFormats,
  officeMaxImages,
  type OfficeFormat,
} from "@minibot/protocol";
import { readOfficeOutput } from "./files.ts";
import { officeArchiveLimits } from "./inspect.ts";
import type { LayoutImage, LayoutSupport, OfficeLayout } from "./ports.ts";
import { installedFile, installedPath, runOfficeProcess, type OfficeScratch } from "./sandbox.ts";

const PACKAGE = "@deepseek-ai/libreoffice-kit";
const VERSION = "0.2.5";
const PNG_BYTES = 2 * 1024 * 1024;
const PIXELS = 2_500_000;
const DIMENSION = 2048;
const FONT_PATH = "/System/Library/Fonts/Supplemental";
const lim = [
  "--timeout-ms=26000",
  `--max-input-bytes=${FILE_MAX_BYTES}`,
  `--max-output-bytes=${FILE_MAX_BYTES}`,
  `--max-archive-entries=${officeArchiveLimits.entries}`,
  `--max-uncompressed-bytes=${officeArchiveLimits.expandedBytes}`,
  "--max-image-resolution=96",
  "--max-font-files=350",
  "--max-font-file-bytes=33554432",
  "--max-loaded-font-bytes=67108864",
  `--font-directory=${FONT_PATH}`,
];

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function result(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    if (object(parsed)) return parsed;
  } catch {
    // CLI 的诊断可能含临时目录和原文，统一返回固定错误。
  }
  throw new Error("dsoffice 返回的结果无效");
}

function kitPaths(node: string | undefined, dsoffice: string | undefined) {
  const program = installedFile(node);
  const cli = installedFile(dsoffice, constants.R_OK, "office-render");
  if (!program || !cli || basename(cli) !== "cli.js" || basename(dirname(cli)) !== "lib") return;
  const kit = dirname(dirname(cli));
  const modules = dirname(dirname(kit));
  if (join(modules, PACKAGE) !== kit || basename(modules) !== "node_modules") return;
  const manifest = installedFile(join(kit, "package.json"), constants.R_OK, "office-render");
  if (!manifest) return;
  const { name, version } = result(readFileSync(manifest, "utf8"));
  if (name !== PACKAGE || version !== VERSION) return;
  const require = createRequire(cli);
  const helpers = ["arm64", "x64"].flatMap((arch) => {
    try {
      const engine = dirname(require.resolve(`${PACKAGE}-darwin-${arch}/package.json`));
      const executable = installedFile(
        join(engine, "bin", "dsoffice"),
        constants.X_OK,
        "office-render",
      );
      return executable ? [executable] : [];
    } catch {
      // 一个安装通常只带当前架构的原生引擎。
      return [];
    }
  });
  if (!helpers.length) return;
  const store = dirname(dirname(modules));
  const readDirs = [basename(store) === ".pnpm" ? dirname(store) : modules].map((path) =>
    installedPath(path, "office-render"),
  );
  return { program, cli, helpers, readDirs };
}

function supportOf(response: Record<string, unknown>, cli: string): LayoutSupport {
  const { runtime, conversions, imageRendering, recalculation } = response;
  if (
    !object(runtime) ||
    runtime.version !== VERSION ||
    runtime.backend !== "native" ||
    runtime.cliPath !== cli
  )
    throw new Error("需要兼容的 DeepSeek LibreOffice Kit 0.2.5 原生引擎");
  const convert: Partial<Record<OfficeFormat, string[]>> = {};
  if (Array.isArray(conversions)) {
    for (const row of conversions) {
      if (!object(row) || !Array.isArray(row.inputs) || !Array.isArray(row.outputs)) continue;
      const outputs = row.outputs;
      for (const format of officeFormats) {
        if (row.inputs.includes(format))
          convert[format] = officeConversions[format].filter((target) => outputs.includes(target));
      }
    }
  }
  const render =
    object(imageRendering) &&
    imageRendering.output === "png" &&
    Array.isArray(imageRendering.inputs)
      ? imageRendering.inputs
      : [];
  return {
    convert,
    render: officeFormats.filter((format) => render.includes(format)),
    recalculate:
      object(recalculation) &&
      recalculation.preservesFormulas === true &&
      Array.isArray(recalculation.inputs) &&
      recalculation.inputs.includes("xlsx") &&
      Array.isArray(recalculation.outputs) &&
      recalculation.outputs.includes("xlsx"),
  };
}

const PNG_HEADER = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);

async function renderedImage(item: unknown, dir: string): Promise<Omit<LayoutImage, "label">> {
  if (!object(item) || typeof item.path !== "string")
    throw new Error("dsoffice 返回了无效的图片信息");
  const file = basename(item.path);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.png$/.test(file) || item.path !== join(dir, file))
    throw new Error("dsoffice 图片路径超出临时目录");
  const bytes = await readOfficeOutput(item.path, PNG_BYTES);
  if (
    bytes.length !== item.byteLength ||
    bytes.length < 33 ||
    !bytes.subarray(0, 16).equals(PNG_HEADER)
  )
    throw new Error("dsoffice 返回了无效的 PNG");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (
    !width ||
    !height ||
    width !== item.width ||
    height !== item.height ||
    width > DIMENSION ||
    height > DIMENSION ||
    width * height > PIXELS
  )
    throw new Error("dsoffice 图片尺寸无效或超过上限");
  return { file, bytes };
}

/** 只接受官方 npm 包的 JavaScript 入口和原生助手。安装不可用时不影响文档编辑。 */
export function createLibreOffice(
  node: string | undefined,
  dsoffice: string | undefined,
): OfficeLayout | undefined {
  let installation: ReturnType<typeof kitPaths>;
  try {
    installation = kitPaths(node, dsoffice);
  } catch {
    // 配置缺失或安装目录不符合要求时，该引擎保持停用。
    return undefined;
  }
  if (!installation) return;
  const paths = installation;

  async function execute(scratch: OfficeScratch, args: readonly string[], signal?: AbortSignal) {
    const output = await runOfficeProcess({
      ...paths,
      readDirs: [...paths.readDirs, FONT_PATH],
      scratch,
      args: ["--max-old-space-size=256", paths.cli, ...args],
      timeoutMs: 30_000,
      maxBytes: 128 * 1024,
      signal,
    });
    return result(output);
  }

  let support: LayoutSupport | undefined;
  return {
    async support(scratch, signal) {
      support ??= supportOf(await execute(scratch, ["capabilities", "--json"], signal), paths.cli);
      return support;
    },
    async write({ scratch, input, output, op, signal }) {
      const response = await execute(
        scratch,
        [op, `--input=${input}`, `--output=${output}`, ...lim],
        signal,
      );
      if (response.backend !== "native" || response.outputPath !== output)
        throw new Error("dsoffice 返回了无效的成果信息");
    },
    async render({ scratch, input, selection, signal }) {
      const dir = join(scratch.outgoing, "images");
      const target =
        "pages" in selection
          ? [`--pages=${selection.pages.join(",")}`]
          : [`--sheet=${selection.sheet}`, `--range=${selection.range}`];
      const response = await execute(
        scratch,
        [
          "render",
          `--input=${input}`,
          `--output-dir=${dir}`,
          ...target,
          "--dpi=96",
          `--max-pages=${officeMaxImages}`,
          `--max-pixels=${PIXELS}`,
          `--max-dimension=${DIMENSION}`,
          ...lim,
        ],
        signal,
      );
      const { images } = response;
      if (
        response.schemaVersion !== 1 ||
        response.backend !== "native" ||
        response.rasterEngine !== "libreoffice" ||
        response.inputPath !== input ||
        !Array.isArray(images) ||
        !images.length ||
        images.length > officeMaxImages ||
        !(await lstat(dir)).isDirectory()
      )
        throw new Error("dsoffice 返回了无效的渲染结果");
      const rendered: LayoutImage[] = [];
      for (const image of images) {
        if (!object(image)) throw new Error("dsoffice 返回了无效的图片信息");
        let label: string;
        if ("pages" in selection) {
          if (typeof image.page !== "number" || !selection.pages.includes(image.page))
            throw new Error("dsoffice 返回了未请求的页");
          label = `第 ${image.page} 页`;
        } else {
          if (image.sheet !== selection.sheet) throw new Error("dsoffice 返回了未请求的工作表");
          label = `${selection.sheet} ${selection.range}`;
        }
        rendered.push({ ...(await renderedImage(image, dir)), label });
      }
      if (
        new Set(rendered.map((image) => image.file)).size !== rendered.length ||
        ("pages" in selection &&
          new Set(rendered.map((image) => image.label)).size !== selection.pages.length)
      )
        throw new Error("dsoffice 返回的图片与请求不一致");
      return rendered;
    },
  };
}
