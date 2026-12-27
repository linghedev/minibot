/**
 * 任务检查点的文件加密。每行独立认证，进程退出后仍能丢弃没写完的末行。
 * Pi 的主记录、sidecar 和回收用的临时文件共用这些读写规则。
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import {
  appendFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  truncate,
  writeFile,
} from "node:fs/promises";
import { basename, join, resolve } from "node:path";

const SEALED = "sealed-v1";
const HEAD = ".main-head";
const FILE = /^(?:main|(?:doc|task)-\d+)\.jsonl$/;
const RECLAIM = /^(?:doc|task)-\d+\.jsonl\.reclaim$/;
const NONCE_SIZE = 12;
const TAG_SIZE = 16;
const ENVELOPE = /^[\w-]+$/;
const invalid = () => new Error("无法验证任务检查点");
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

// 回收的临时文件会原子替换同名 sidecar。它与替换后的文件使用相同的关联数据。
const associatedData = (path: string, offset: number) =>
  Buffer.from(`${basename(path, ".reclaim")}\0${offset}`);

function fileCodec(token: string, jobId: string) {
  const key = Buffer.from(hkdfSync("sha256", token, "minibot/pi-durable/v1", jobId, 32));
  function seal(path: string, offset: number, content: Uint8Array): string {
    const nonce = randomBytes(NONCE_SIZE);
    const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(associatedData(path, offset));
    const encrypted = Buffer.concat([cipher.update(content), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url") + "\n";
  }
  function unseal(path: string, offset: number, line: Uint8Array): Buffer {
    const text = Buffer.from(line).toString("latin1");
    const bytes = Buffer.from(text, "base64url");
    if (bytes.length <= NONCE_SIZE + TAG_SIZE || bytes.toString("base64url") !== text)
      throw invalid();
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, NONCE_SIZE))
        .setAAD(associatedData(path, offset))
        .setAuthTag(bytes.subarray(NONCE_SIZE, NONCE_SIZE + TAG_SIZE));
      return Buffer.concat([
        decipher.update(bytes.subarray(NONCE_SIZE + TAG_SIZE)),
        decipher.final(),
      ]);
    } catch {
      throw invalid();
    }
  }
  function encode(path: string, content: string | Uint8Array, start = 0): string {
    const bytes = Buffer.from(content);
    const records: string[] = [];
    let offset = start;
    for (let from = 0; from < bytes.length;) {
      const end = bytes.indexOf(0x0a, from);
      if (end <= from) throw invalid();
      const record = seal(path, offset, bytes.subarray(from, end + 1));
      records.push(record);
      offset += record.length;
      from = end + 1;
    }
    return records.join("");
  }
  return { encode, unseal };
}

async function sizeOf(path: string): Promise<number | undefined> {
  const stat = await lstat(path).catch((error: unknown) => {
    if (!missing(error)) throw error;
  });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw invalid();
  return stat?.size;
}

/**
 * 用原任务令牌打开检查点。旧版明文记录先写到独立的加密目录，整体换名后再清理旧文件。
 * 对外读写仍以未加密的 JSONL 字节计数，截断只能落在已读过的完整行之后。
 */
export async function checkpointFiles(
  root: string,
  token: string,
  jobId: string,
  recovering: boolean,
) {
  const base = resolve(root);
  const directory = join(base, SEALED);
  const main = join(directory, "main.jsonl");
  const head = join(directory, HEAD);
  const codec = fileCodec(token, jobId);
  await mkdir(base, { recursive: true, mode: 0o700 });
  const files = await readdir(base, { withFileTypes: true });
  const legacy = files.filter(({ name }) => FILE.test(name) || RECLAIM.test(name));
  const sealed = files.find(({ name }) => name === SEALED);
  if (sealed && !sealed.isDirectory()) throw invalid();
  if (!sealed) {
    if (recovering && !legacy.some(({ name }) => name === "main.jsonl")) throw invalid();
    const staging = await mkdtemp(join(base, ".checkpoint-"));
    try {
      let size = 0;
      for (const { name } of legacy) {
        if (!FILE.test(name)) continue;
        const old = join(base, name);
        if ((await sizeOf(old)) === undefined) throw invalid();
        const raw = await readFile(old);
        const target = join(staging, name);
        const complete = raw.subarray(0, raw.lastIndexOf(0x0a) + 1);
        const encoded = codec.encode(target, complete);
        await writeFile(target, encoded, { mode: 0o600 });
        if (name === "main.jsonl") size = encoded.length;
      }
      const marker = join(staging, HEAD);
      await writeFile(marker, codec.encode(marker, `${size}\n`), { mode: 0o600 });
      await rename(staging, directory);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  if ((await sizeOf(head)) === undefined) throw invalid();
  const marker = await readFile(head);
  if (marker.indexOf(0x0a) !== marker.length - 1) throw invalid();
  const recorded = codec.unseal(head, 0, marker.subarray(0, -1)).toString();
  let committed = Number(recorded);
  if (!/^\d+\n$/.test(recorded) || !Number.isSafeInteger(committed)) throw invalid();
  const mainSize = (await sizeOf(main)) ?? 0;
  if (mainSize < committed || (recovering && mainSize === 0)) throw invalid();
  for (const { name } of legacy) await rm(join(base, name), { force: true });

  const boundaries = new Map<string, Map<number, number>>();
  return {
    directory,
    async read(path: string): Promise<Uint8Array> {
      await sizeOf(path);
      const raw = await readFile(path);
      if (path === main && raw.length < committed) throw invalid();
      const lines: Buffer[] = [];
      const offsets = new Map([[0, 0]]);
      let start = 0;
      let size = 0;
      while (start < raw.length) {
        const end = raw.indexOf(0x0a, start);
        if (end < 0) {
          // 密文的末行也可能写到一半。完整行认证失败则中止，不会当成未写完的数据丢弃。
          if (
            (path === main && start < committed) ||
            !ENVELOPE.test(raw.subarray(start).toString("latin1"))
          )
            throw invalid();
          await truncate(path, start);
          break;
        }
        const line = codec.unseal(path, start, raw.subarray(start, end));
        if (line.indexOf(0x0a) !== line.length - 1) throw invalid();
        lines.push(line);
        size += line.length;
        start = end + 1;
        offsets.set(size, start);
      }
      boundaries.set(path, offsets);
      return Buffer.concat(lines, size);
    },
    async append(path: string, content: string | Uint8Array) {
      const offset = (await sizeOf(path)) ?? 0;
      if (path === main && offset < committed) throw invalid();
      const encoded = codec.encode(path, content, offset);
      await appendFile(path, encoded, { mode: 0o600 });
      if (path === main && encoded.length !== 0) {
        // 主记录可在更新确认长度前写完，但已确认的部分被截短时不能重新执行工具。
        const next = head + ".next";
        await sizeOf(next);
        const size = offset + encoded.length;
        await writeFile(next, codec.encode(head, `${size}\n`), { mode: 0o600 });
        await rename(next, head);
        committed = size;
      }
    },
    async write(path: string, content: string | Uint8Array) {
      await sizeOf(path);
      await writeFile(path, codec.encode(path, content), { mode: 0o600 });
    },
    async truncate(path: string, size: number) {
      const offset = boundaries.get(path)?.get(size);
      if (offset === undefined) throw invalid();
      await truncate(path, offset);
    },
    finishRecovery() {
      boundaries.clear();
    },
  };
}
