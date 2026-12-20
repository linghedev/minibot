/**
 * D2 成果：`deliver` 工具，把机器上的一个文件交付给团队。runner 读出文件，经 HTTP 上传给 server（`@minibot/protocol` 的
 * `DELIVER_PATH`，任务令牌鉴权，上限 `FILE_MAX_BYTES`）；server 存下并在回复里加一张成果卡片。系统提示词里说明什么时候用它。
 *
 * 能在本地判断的错误（不是普通文件、读不了、超过上限）不发给 server，直接抛给模型，并写明怎么办（目录先打包、太大的压缩或拆开）。
 * 文件整个读进内存再上传：上限只有 20 MB，读进来之后按实际读到的字节数再判断一次，文件在 `stat` 之后变大也拦得住。
 * 请求头里的文件名和说明用 `encodeURIComponent` 编码（HTTP 头只能放 ASCII）。
 * 交付成功后按 server 给的预览方式写工具结果：图片给出把它放进回复正文的那一行 Markdown（网页只显示这种地址的图片）。
 */
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import {
  DELIVER_PATH,
  type DeliverResponse,
  FILE_MAX_BYTES,
  fileImageSrc,
} from "@minibot/protocol";
import type { Feature, FeatureContext } from "./features.ts";
import { botDir } from "#machine/home.ts";
import type { ToolDef } from "#tools/shared.ts";

/** 说明最多几个字符，和 server 的限制一致（`X-Note`）。 */
const NOTE_MAX = 500;

/** 文件名最多几个字符，和 server 的限制一致（`X-File-Name`）。 */
const NAME_MAX = 255;

// 按扩展名猜内容类型，只是给 server 的参考：server 按内容和文件名自己再判断一次，不信这里给的。
const MIME_BY_EXT: Record<string, string> = {
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".html": "text/html",
  ".htm": "text/html",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tgz": "application/gzip",
  ".tar": "application/x-tar",
};

/**
 * 把字节数写成给人看的大小，如 `512 B`、`12.3 KB`、`4.0 MB`。
 * @param bytes 字节数
 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// 交付成功后给模型的话。图片写明怎么放进回复正文，网页写明成员能直接用；旧版本的 server 不给 `fileId`、`preview`，照旧只说交付了。
function deliveredText(done: DeliverResponse): string {
  const head = `已交付 ${done.name}（${formatSize(done.size)}）。`;
  if (done.preview === "image" && done.fileId)
    return `${head}这是一张图片，对话里已经出现它的文件卡片。要让图直接显示在回复正文里，在正文里要放图的地方单独写一行（把「一句说明」换成你的话）：\n![一句说明](${fileImageSrc(done.fileId)})\n写进正文之后不再单独显示卡片。`;
  if (done.preview === "html")
    return `${head}对话里已经出现这个文件的卡片，成员点开就能在网页里使用这个页面（脚本会运行），回复里不用再贴它的内容。`;
  return `${head}对话里已经出现这个文件的卡片，成员可以预览和下载，回复里不用再贴它的内容。`;
}

const tooLarge = (size: number) =>
  `文件有 ${formatSize(size)}，超过了 ${formatSize(FILE_MAX_BYTES)} 的上限。可以先压缩（如 gzip、zip），或者拆成几个文件分别交付，也可以只交付其中要紧的部分`;

/**
 * 读出要交付的文件。
 * @param path 模型给的路径，相对路径相对于用户主目录，可以用 `~`
 * @returns 绝对路径和内容
 * @throws 不存在、是目录或别的不是普通文件的东西、读不了、超过 `FILE_MAX_BYTES` 时抛错，错误信息是给模型看的
 */
export async function readDeliverable(path: string): Promise<{ path: string; data: Buffer }> {
  const full = resolve(homedir(), path.replace(/^~(?=$|\/)/, homedir()));
  let handle;
  try {
    handle = await open(full, "r");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Error(`${full} 不存在`, { cause: error });
    if (code === "EACCES" || code === "EPERM")
      throw new Error(`没有权限读取 ${full}`, { cause: error });
    throw new Error(`读不了 ${full}：${(error as Error).message}`, { cause: error });
  }
  try {
    const info = await handle.stat();
    if (info.isDirectory())
      throw new Error(
        `${full} 是一个目录，不能直接交付。先打包成一个文件（如 tar czf 名称.tar.gz -C 上级目录 目录名，或 zip -r），再交付打包后的文件`,
      );
    if (!info.isFile())
      throw new Error(`${full} 不是普通文件（可能是设备、管道或套接字），不能交付`);
    if (info.size > FILE_MAX_BYTES) throw new Error(tooLarge(info.size));
    // 多读一个字节：读到的超过上限，说明文件在 stat 之后变大了。
    const buffer = Buffer.alloc(FILE_MAX_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > FILE_MAX_BYTES) throw new Error(tooLarge(length));
    return { path: full, data: buffer.subarray(0, length) };
  } catch (error) {
    if (error instanceof Error && !("code" in error)) throw error;
    throw new Error(`读不了 ${full}：${(error as Error).message}`, { cause: error });
  } finally {
    await handle.close();
  }
}

const parameters = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description:
        "要交付的文件在本机上的路径。相对路径相对于用户主目录。必须是一个普通文件：目录要先打包成一个文件",
    },
    note: {
      type: "string",
      description: `可选，一句话说明这是什么文件（如「本周巡检报告」），显示在文件卡片上，最多 ${NOTE_MAX} 个字符`,
    },
  },
  required: ["path"],
};

/**
 * 生成一个任务用的 `deliver` 工具：读出文件，带着任务令牌上传给 server。
 * @param ctx 这次任务：`serverUrl` 和 `job.token` 用来上传
 */
export function deliverTool(ctx: Pick<FeatureContext, "serverUrl" | "job">): ToolDef {
  return {
    name: "deliver",
    description: `把本机上的一个文件交付给团队：文件会上传到 server，在对话里显示成一张文件卡片，成员可以直接预览（文本、Markdown、图片、网页）和下载，之后也能在「成果」里找到。适合报告、导出的数据、日志片段、写好的脚本、图表和截图、能交互的网页。成员要一份文件、报告或者比较长的结果时，先用 write 把内容写成文件（报告用 Markdown，.md），再用这个工具交付，回复里只说结论。交付图片后，工具结果里会给出把它放进回复正文的那一行。单个文件最多 ${formatSize(FILE_MAX_BYTES)}；目录要先打包成一个文件，太大的先压缩或拆开。一次任务里可以交付多个文件，每个文件调用一次。`,
    parameters,
    async execute(params, signal, toolCallId) {
      const path = typeof params.path === "string" ? params.path.trim() : "";
      if (!path) throw new Error("请写要交付的文件路径 path");
      const note = typeof params.note === "string" ? params.note.trim() : "";
      if (note.length > NOTE_MAX) throw new Error(`说明 note 最多 ${NOTE_MAX} 个字符，写成一句话`);
      const file = await readDeliverable(path);
      const name = basename(file.path).slice(0, NAME_MAX);
      const headers: Record<string, string> = {
        authorization: `Bearer ${ctx.job.token}`,
        "content-type": MIME_BY_EXT[extname(name).toLowerCase()] ?? "application/octet-stream",
        "x-file-name": encodeURIComponent(name),
        "x-tool-call-id": toolCallId ?? "",
      };
      if (note) headers["x-note"] = encodeURIComponent(note);
      let response: Response;
      try {
        response = await fetch(`${ctx.serverUrl}${DELIVER_PATH}`, {
          method: "POST",
          headers,
          body: new Uint8Array(file.data),
          signal: signal ?? null,
        });
      } catch (error) {
        if (signal?.aborted) throw new Error("任务被停止，没有交付", { cause: error });
        throw new Error(`连不上 server，没有交付：${(error as Error).message}`, { cause: error });
      }
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const reason =
          typeof body === "object" && body !== null && "error" in body
            ? String((body as { error: unknown }).error)
            : `server 返回 ${response.status}`;
        throw new Error(`交付失败：${reason}`);
      }
      return deliveredText(body as DeliverResponse);
    },
  };
}

/** 系统提示词里成果的那一段。 */
const prompt = (botId: string) => `## 交付文件（deliver）

- 成员要一份文件、报告、导出的数据，或者结果比较长（超过二三十行、是表格或清单、以后还要翻看）时，先用 write 写成文件（报告用 Markdown），再用 deliver 交付。回复里只写结论和要紧的几点，不要把文件的内容再贴一遍，也不要把大段内容直接贴在回复里。
- 要交付的文件写在 ${join(botDir(botId), "outputs")}/ 下（没有就先建），文件名写清楚是什么、哪天的，如 disk-report-2026-12-18.md。
- 要给成员看图（监控曲线、统计图、截图）时，把图存成 PNG、JPEG、GIF 或 WebP 文件，用 deliver 交付，再把工具结果里给的那一行 \`![说明](/api/files/…)\` 写进回复正文里要放图的位置，图就直接显示在正文里。正文里只有这种地址的图片显示得出来，网上的图片链接、本机路径都不会显示。
- 要成员动手操作的内容（能筛选、排序的表格，能切换的图表，小计算器），写成一个 .html 文件交付：成员点开卡片，页面在网页里打开，脚本照常运行。页面和 minibot 隔离：拿不到登录状态，localStorage、alert 这类弹窗、下载文件都用不了；脚本和样式尽量写在文件里，引用外部的脚本库要成员的浏览器能访问到；超过 1 MB 的 HTML 在网页里打不开，只能下载。
- 目录要先打包成一个文件再交付；单个文件最多 ${formatSize(FILE_MAX_BYTES)}，太大的先压缩或拆开。这些规则每次任务都会写在这里，不用记进你的记忆。`;

/** 成果这条功能：每个任务一个 `deliver` 工具，加上系统提示词里的说明。 */
export const deliverFeature: Feature = {
  tools: (ctx) => [deliverTool(ctx)],
  prompt: (ctx) => prompt(ctx.job.bot.id),
};
