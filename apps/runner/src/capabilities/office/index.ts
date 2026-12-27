/** Office 能力负责工作区授权、文件检查和成果导入。适配器只收到当前调用的临时文件。 */
import { writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import {
  FILE_MAX_BYTES,
  officeExtension,
  type OfficeArgs,
  type OfficeFormat,
} from "@minibot/protocol";
import { isSafeId } from "#machine/home.ts";
import {
  prepareWorkspace,
  readWorkspaceFile,
  storeWorkspaceOutput,
  workspaceResourcesDir,
} from "#machine/workspace.ts";
import { workspaceIsolationAvailable } from "#tools/bash.ts";
import { checkDocuments, checkRecalculation, checkRendering } from "./doctor.ts";
import { createLibreOffice } from "./dsoffice.ts";
import { inspectOfficeArchive, readOfficeOutput } from "./files.ts";
import { createPythonOffice } from "./python.ts";
import { withOfficeScratch, type OfficeScratch } from "./sandbox.ts";

type OfficeOutput = { text: string; images?: { mime: string; data: string }[] };

/** 当前任务的 Office 接口。调用方先按协议校验参数；成果路径相对于当前 Bot 工作区。 */
export type Office = {
  execute(args: OfficeArgs, signal?: AbortSignal): Promise<OfficeOutput>;
};

const documentName: Record<OfficeFormat, string> = {
  docx: "文档",
  xlsx: "工作簿",
  pptx: "演示文稿",
};
const exportMimes = {
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
};

async function sourceBytes(botId: string, path: string, signal?: AbortSignal): Promise<Buffer> {
  let resources = false;
  if (isAbsolute(path)) {
    const canonical = (await prepareWorkspace(botId)).resources;
    resources = [canonical, resolve(workspaceResourcesDir(botId))].some((root) =>
      resolve(path).startsWith(root + sep),
    );
  }
  const file = await readWorkspaceFile(
    botId,
    path,
    FILE_MAX_BYTES,
    resources ? { kind: "read" } : undefined,
    signal,
  );
  if (!file.data) throw new Error("Office 文件不能超过 20 MB");
  return file.data;
}

async function checkedInput(
  scratch: OfficeScratch,
  bytes: Buffer,
  format: OfficeFormat,
  signal?: AbortSignal,
): Promise<string> {
  const input = join(scratch.incoming, `source.${format}`);
  await writeFile(input, bytes, { flag: "wx", mode: 0o400, signal });
  await inspectOfficeArchive(scratch, { path: input, format }, signal);
  return input;
}

/** 在 Office 隔离器里摘要已授权的文件快照，最多读取前二十个段落或幻灯片，或首张工作表的 A1:H20。 */
export async function readOfficeSummary(
  bytes: Buffer,
  format: OfficeFormat,
  python: string,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  const office = createPythonOffice(python);
  if (!office) throw new Error("当前设备未启用 Office 的 Python 读取能力");
  return withOfficeScratch(async (scratch) => {
    const input = await checkedInput(scratch, bytes, format, signal);
    const value = await office.read({ scratch, input, format, selection: {}, signal });
    signal?.throwIfAborted();
    if (!value || typeof value !== "object") throw new Error("Office 读取结果无效");
    return JSON.stringify(value);
  });
}

function exportFormat(bytes: Buffer, format: keyof typeof exportMimes | "pdf"): void {
  const mime = format === "pdf" ? undefined : exportMimes[format];
  const valid =
    mime === undefined
      ? bytes.subarray(0, 5).toString() === "%PDF-"
      : bytes.length > 38 &&
        bytes.readUInt32LE(0) === 0x04034b50 &&
        bytes.readUInt16LE(8) === 0 &&
        bytes.readUInt16LE(26) === 8 &&
        bytes.subarray(30, 38).toString() === "mimetype" &&
        bytes
          .subarray(
            38 + bytes.readUInt16LE(28),
            38 + bytes.readUInt16LE(28) + bytes.readUInt32LE(18),
          )
          .toString() === mime;
  if (!valid) throw new Error("Office 转换成果与目标格式不符");
}

async function probe<T>(
  check: () => Promise<T> | undefined,
  signal?: AbortSignal,
): Promise<T | undefined> {
  try {
    return await check();
  } catch {
    // 能力检测只报告可用项。任务取消仍应结束工具调用。
    signal?.throwIfAborted();
    return undefined;
  }
}

/** 仅自检已启用的引擎，不读写工作区。失败和取消返回固定诊断，返回前清理临时文件。 */
export async function checkOffice(
  options: {
    python?: string | undefined;
    node?: string | undefined;
    dsoffice?: string | undefined;
  },
  signal?: AbortSignal,
): Promise<{ ok: boolean; lines: string[] }> {
  const lines: string[] = [];
  try {
    signal?.throwIfAborted();
    if (options.python === undefined && options.dsoffice === undefined)
      return { ok: false, lines: ["请先安装并启用 office 或 office-render 组件。"] };
    if (!workspaceIsolationAvailable())
      return { ok: false, lines: ["请在支持系统隔离的 macOS 上运行 Office 自检。"] };

    const office = createPythonOffice(options.python);
    const layout = createLibreOffice(options.node, options.dsoffice);
    const ok = await withOfficeScratch(async (scratch) => {
      signal?.throwIfAborted();
      let documentsPassed = false;
      let renderPassed = false;
      let recalculated = false;
      if (options.python !== undefined) {
        documentsPassed =
          (await probe(
            () => office && checkDocuments(office, scratch, signal).then(() => true),
            signal,
          )) === true;
        lines.push(
          documentsPassed
            ? "Office 读写通过（DOCX、XLSX、PPTX）。"
            : "Office 读写失败。请检查或重新安装 office 组件。",
        );
      }
      if (options.dsoffice !== undefined) {
        renderPassed =
          (await probe(
            () =>
              layout && checkRendering(layout, scratch, documentsPassed, signal).then(() => true),
            signal,
          )) === true;
        lines.push(
          renderPassed
            ? "Office 渲染通过。"
            : "Office 渲染失败。请检查或重新安装 office-render 组件。",
        );
      }
      if (office && layout && documentsPassed) {
        recalculated =
          (await probe(
            () => checkRecalculation(office, layout, scratch, signal).then(() => true),
            signal,
          )) === true;
        lines.push(
          recalculated
            ? "Office 公式重算通过（21 × 2 = 42）。"
            : "Office 公式重算失败。请检查 office 和 office-render 组件。",
        );
      }
      if (options.python === undefined) return renderPassed;
      if (options.dsoffice === undefined) return documentsPassed;
      return renderPassed && recalculated;
    });
    signal?.throwIfAborted();
    return { ok, lines };
  } catch {
    return {
      ok: false,
      lines: [
        signal?.aborted
          ? "Office 自检已取消。"
          : "无法完成 Office 自检。请检查系统隔离和临时目录后重试。",
      ],
    };
  }
}

/** 有可用隔离和至少一个配置过的引擎时同步返回能力。实际引擎支持的操作按次检测。 */
export function createOffice(options: {
  botId: string;
  sessionId: string;
  python?: string | undefined;
  dsoffice?: string | undefined;
  node?: string | undefined;
}): Office | undefined {
  const { botId, sessionId } = options;
  if (!workspaceIsolationAvailable() || !isSafeId(botId) || !isSafeId(sessionId)) return;
  const office = createPythonOffice(options.python);
  const layout = createLibreOffice(options.node, options.dsoffice);
  if (!office && !layout) return;

  return {
    async execute(args, signal) {
      signal?.throwIfAborted();
      return withOfficeScratch(async (scratch) => {
        if (args.op === "capabilities") {
          const checked = await probe(
            () => inspectOfficeArchive(scratch, undefined, signal).then(() => true),
            signal,
          );
          const formats = checked
            ? await probe(() => office?.formats(scratch, signal), signal)
            : undefined;
          const supported = checked
            ? await probe(() => layout?.support(scratch, signal), signal)
            : undefined;
          return {
            text: JSON.stringify({
              read: formats ?? [],
              create: formats ?? [],
              edit: formats ?? [],
              convert: supported?.convert ?? {},
              render: supported?.render ?? [],
              recalculate: supported?.recalculate ? ["xlsx"] : [],
            }),
          };
        }

        const edits = args.op === "read" || args.op === "create" || args.op === "edit";
        if (edits && !office) throw new Error("当前工作环境未启用 Office 的 Python 读写能力");
        if (!edits && !layout)
          throw new Error("当前工作环境未启用 LibreOffice 转换、渲染或重算能力");
        const format =
          args.op === "create" ? args.format : (officeExtension(args.path) as OfficeFormat);
        let input: string | undefined;
        if (args.op !== "create") {
          const bytes = await sourceBytes(botId, args.path, signal);
          input = await checkedInput(scratch, bytes, format, signal);
        }
        if (args.op === "read" && office && input) {
          const { offset, limit, sheet, range, cached } = args;
          const value = await office.read({
            scratch,
            input,
            format,
            selection: { offset, limit, sheet, range, cached },
            signal,
          });
          if (!value || typeof value !== "object") throw new Error("Office 读取结果无效");
          return { text: JSON.stringify(value) };
        }
        if (args.op === "render" && layout && input) {
          const supported = await layout.support(scratch, signal);
          if (!supported.render.includes(format))
            throw new Error("当前 LibreOffice 引擎不支持该格式的渲染");
          const selection =
            args.sheet && args.range
              ? { sheet: args.sheet, range: args.range.toUpperCase() }
              : { pages: args.pages ?? [1] };
          const rendered = await layout.render({ scratch, input, selection, signal });
          signal?.throwIfAborted();
          const images = [];
          const files = [];
          for (const image of rendered) {
            const path = await storeWorkspaceOutput(botId, image.file, image.bytes);
            files.push({ path, label: image.label });
            images.push({ mime: "image/png", data: image.bytes.toString("base64") });
          }
          return { text: JSON.stringify({ images: files }), images };
        }

        const writing = args.op === "create" || args.op === "edit";
        const target = args.op === "convert" ? args.format : format;
        const output = join(scratch.outgoing, `result.${target}`);
        if (writing && office) {
          await office.write({
            scratch,
            input,
            output,
            format,
            changes: args.changes ?? [],
            signal,
          });
        } else if ((args.op === "convert" || args.op === "recalculate") && layout && input) {
          const supported = await layout.support(scratch, signal);
          if (
            args.op === "recalculate"
              ? !supported.recalculate
              : !supported.convert[format]?.includes(target)
          )
            throw new Error("当前 LibreOffice 引擎不支持这项操作");
          await layout.write({ scratch, input, output, op: args.op, signal });
        } else {
          throw new Error("当前 Office 能力无法完成该操作");
        }
        const bytes = await readOfficeOutput(output);
        if (args.op === "convert") exportFormat(bytes, args.format);
        else await inspectOfficeArchive(scratch, { path: output, format }, signal);
        signal?.throwIfAborted();
        const base = "name" in args ? args.name : undefined;
        const name =
          base && officeExtension(base) ? base : `${base ?? documentName[format]}.${target}`;
        const path = await storeWorkspaceOutput(botId, name, bytes);
        return { text: JSON.stringify({ path, format: target, size: bytes.length }) };
      });
    },
  };
}
