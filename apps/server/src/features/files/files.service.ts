/**
 * server 上的文件存储（成果和附件共用，D2、D7）：内容存在 `<数据目录>/files/` 下，元数据登记在 `files` 表（`files.repository.ts`）。
 * 只管存取，不管谁能引用哪个文件：那是 `deliverables.service.ts`、`attachments.service.ts` 的事。
 *
 * - 磁盘上的路径只由 id 决定：`files/<id 的前两个字符>/<id>`。原来的文件名只存在表里，不拼进路径，所以不用担心
 *   文件名里的 `..`、斜杠和不能做文件名的字符；分一层子目录是为了单个目录里的文件不至于太多。
 * - 写入先落到 `files/tmp/` 下的临时文件，边写边数字节，超过上限立即停下、删掉临时文件并抛 `FileTooLargeError`；
 *   写完再改名到正式位置、插入表里的一行。改名之后插入失败时把文件删掉，所以不会留下表里没有的文件。
 *   反过来，表里有、磁盘上没有（被人手动删了）时 `open` 返回 `undefined`，和不存在一样。
 * - 删除先删行再删文件：删文件失败只打印，留下的文件不再被任何行指向，没有坏处。
 * - 不再被 `deliverables`、`message_attachments` 引用的文件由 `sweepOrphans` 清掉，包括对话删除后留下的附件和一直没发出去的附件。
 *   `startSweeping` 定期调用它，由 `main.ts` 开始。
 */
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, type ReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FileRef, FileUsage } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { fileRef } from "./files.presenter.ts";
import {
  deleteFile,
  type FileRow,
  fileUsage,
  findFile,
  insertFile,
  orphanFileIds,
} from "./files.repository.ts";
import { detectMime, SNIFF_BYTES } from "./mime.ts";

/** 文件内容默认存在这里：`<数据目录>/files`，数据目录是环境变量 `MINIBOT_HOME`，默认 `~/.minibot`（和 `core/llm/llm.ts` 的 `piDir` 同一个数据目录）。 */
const filesDir = resolve(process.env.MINIBOT_HOME ?? join(homedir(), ".minibot"), "files");

/** 没有被引用的成果文件建了这么久才清掉，见 `sweepOrphans`。 */
const ORPHAN_GRACE_MS = 10 * 60_000;

/** 成员上传、一直没用在消息里的附件保留这么久（PRD C-9），之后由 `startSweeping` 清掉。 */
export const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 写入的内容超过了上限。是一种 `AppError`（`too-large`，网页接口回 413），原因是「文件超过 N MB 的上限」；
 * 要换一句原因的调用方（交付成果）接住它再抛自己的。`max` 是上限的字节数。
 */
export class FileTooLargeError extends AppError {
  readonly max: number;
  constructor(max: number) {
    super("too-large", `文件超过 ${Math.round(max / 1024 / 1024)} MB 的上限`);
    this.max = max;
  }
}

/** `save` 的参数。 */
export type SaveInput = {
  /** 原来的文件名，只用于显示和下载。内容类型由 server 按内容和它判断（`detectMime`），不收上传方声明的类型。 */
  name: string;
  /** 内容：整块的字节，或者一个流（如请求体 `req.raw.body`）。 */
  body: Uint8Array | ReadableStream<Uint8Array> | Readable;
  /** 最多多少字节，超过时抛 `FileTooLargeError`。 */
  max: number;
  /** 上传附件的成员；成果不写。 */
  uploadedBy?: string;
};

/** 打开的一个文件：接口里的样子，和读内容的流（每调用一次开一个新的流）。 */
export type OpenedFile = { file: FileRef; stream: () => ReadStream };

async function sniff(path: string, name: string, size: number): Promise<string> {
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(Math.min(size, SNIFF_BYTES));
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return detectMime(name, head.subarray(0, bytesRead), size <= SNIFF_BYTES);
  } finally {
    await handle.close();
  }
}

function toReadable(body: SaveInput["body"]): Readable {
  if (body instanceof Readable) return body;
  if (body instanceof Uint8Array) return Readable.from([body]);
  return Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>);
}

/** 文件存储，见 `createFilesService`。 */
export type FilesService = ReturnType<typeof createFilesService>;

/**
 * 创建文件存储。一个 server 进程建一个（`app.ts`）；测试里给一个临时目录。
 * @param deps `dir` 是存内容的目录，不给就是 `<数据目录>/files`；不存在时第一次写入时建
 */
export function createFilesService(deps: { db: Db; dir?: string | undefined }) {
  const { db } = deps;
  const dir = deps.dir ?? filesDir;
  const pathOf = (id: string) => join(dir, id.slice(0, 2), id);

  async function opened(id: string): Promise<OpenedFile | undefined> {
    const row = await findFile(db, id);
    if (!row) return undefined;
    const path = pathOf(row.id);
    const exists = await stat(path).then(
      (s) => s.isFile(),
      () => false,
    );
    if (!exists) return undefined;
    return { file: fileRef(row), stream: () => createReadStream(path) };
  }

  async function remove(id: string): Promise<boolean> {
    if (!(await deleteFile(db, id))) return false;
    await rm(pathOf(id), { force: true }).catch((error: unknown) =>
      console.error(`删除文件 ${id} 的内容失败：`, error),
    );
    return true;
  }

  return {
    /** 只读网页允许预览的文字。查询后被删除的成果按没有正文处理。 */
    async previewText(row: FileRow) {
      const { preview } = fileRef(row);
      if (preview !== "text" && preview !== "markdown" && preview !== "html") return "";
      try {
        return await readFile(pathOf(row.id), "utf8");
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
        throw error;
      }
    },
    /**
     * 存一份内容并登记元数据。
     * @returns 表里新插入的那一行
     * @throws 超过 `max` 时抛 `FileTooLargeError`（什么都不留下）；流本身出错、磁盘写不进去、数据库出错时原样抛出
     */
    async save(input: SaveInput): Promise<FileRow> {
      const id = randomUUID();
      const tmpDir = join(dir, "tmp");
      await mkdir(tmpDir, { recursive: true });
      const tmp = join(tmpDir, id);
      let size = 0;
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length;
          if (size > input.max) return done(new FileTooLargeError(input.max));
          done(null, chunk);
        },
      });
      try {
        await pipeline(toReadable(input.body), counter, createWriteStream(tmp));
        const target = pathOf(id);
        await mkdir(join(dir, id.slice(0, 2)), { recursive: true });
        const mime = await sniff(tmp, input.name, size);
        await rename(tmp, target);
        try {
          return await insertFile(db, {
            id,
            name: input.name,
            mime,
            size,
            uploadedBy: input.uploadedBy,
          });
        } catch (error) {
          await rm(target, { force: true });
          throw error;
        }
      } finally {
        await rm(tmp, { force: true });
      }
    },

    /**
     * 按 id 取一个文件：接口里的 `FileRef` 和一个读内容的流。流由调用方读完或销毁（作为响应体交出去时由 HTTP 层负责）。
     * @returns 表里没有、或磁盘上的内容不在了时返回 `undefined`
     */
    open: opened,

    /**
     * 和 `open` 一样，给网页下载和预览用。
     * @throws 文件不存在或已删除时抛 `AppError("not-found", "文件不存在或已删除")`
     */
    async download(id: string): Promise<OpenedFile> {
      const found = await opened(id);
      if (!found) throw new AppError("not-found", "文件不存在或已删除");
      return found;
    },

    /**
     * 删除一个文件：表里的行（引用它的成果、附件随之级联删除）和磁盘上的内容。
     * @returns 原来有没有这个文件
     */
    remove,

    /**
     * 删掉没有被成果或附件引用的文件：成员上传的（`uploadedBy` 有值）要在 `before` 之前建的，上传了还没发出去的附件也是没被引用的，
     * 所以 `before` 要留出余量（如 24 小时前），不能是现在；不是成员上传的（成果）只要建了超过 `ORPHAN_GRACE_MS`，
     * 留这一点余量是因为交付时先存文件、再登记成果，中间那一刻它也没被引用。
     * @returns 删了几个
     */
    async sweepOrphans(before: Date): Promise<number> {
      const orphans = await orphanFileIds(db, {
        uploadedBefore: before,
        deliveredBefore: new Date(Date.now() - ORPHAN_GRACE_MS),
      });
      let removed = 0;
      for (const id of orphans) if (await remove(id)) removed += 1;
      return removed;
    },

    /** 全部文件（成果、附件、还没发出去的附件）一共几个、占多少字节（PRD F-1：设置页的「团队」里显示）。 */
    async usage(): Promise<FileUsage> {
      return fileUsage(db);
    },
  };
}

/**
 * 定期清掉没人引用的文件（`sweepOrphans`）：现在先清一次，之后每隔 `intervalMs` 一次。
 * 上传了超过 `UPLOAD_TTL_MS` 还没发出去的附件也清掉。出错只打印，下一次照常。
 * @returns 停止的函数；定时器不拦着进程退出
 */
export function startSweeping(files: FilesService, intervalMs = 3600_000): () => void {
  const sweep = () => {
    files
      .sweepOrphans(new Date(Date.now() - UPLOAD_TTL_MS))
      .catch((error: unknown) => console.error("清理没人引用的文件失败：", error));
  };
  sweep();
  const timer = setInterval(sweep, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
