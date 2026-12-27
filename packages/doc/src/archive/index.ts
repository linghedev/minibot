/**
 * .mdoc v1 是只包含已声明 JSON 项的 ZIP。使用存储模式，读取前逐项检查目录、
 * 本地头、路径、类型和大小，任何条目都不会被解压到文件系统。
 */
import { strToU8, zipSync } from "fflate";
import { z } from "zod";
import { loadSnapshot } from "#authoring/compile";
import { DOC_ARCHIVE_MAX_BYTES, keySchema, type DocSnapshot } from "#schema/index";
import { randomKey } from "#model/id";
import { portableDoc } from "#model/portable";

/** 从完整快照导出可在普通 Markdown 阅读器打开的正文。 */
export { markdownDoc } from "./markdown.ts";

const maxFiles = 256;
const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const archiveSchema = z.strictObject({
  format: z.literal("minibot-doc"),
  version: z.literal(1),
  seq: z.int().positive(),
  files: z.record(z.string(), checksum),
});
const decoder = new TextDecoder("utf-8", { fatal: true });
const json = (value: unknown) => strToU8(JSON.stringify(value));
async function hash(content: Uint8Array) {
  const bytes = globalThis.crypto.subtle
    ? await globalThis.crypto.subtle.digest("SHA-256", new Uint8Array(content))
    : (await import("@noble/hashes/sha2.js")).sha256(content);
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 导出不含历史、分享令牌或可执行绑定的可移植副本。 */
export async function packDoc(snapshot: DocSnapshot) {
  const { datasets, components, ...body } = portableDoc(snapshot);
  const files: Record<string, Uint8Array> = { "document.json": json(body) };
  for (const [key, data] of Object.entries(datasets)) files[`datasets/${key}.json`] = json(data);
  for (const [key, spec] of Object.entries(components))
    files[`components/${key}.json`] = json(spec);
  files["components.lock.json"] = json(
    Object.fromEntries(Object.entries(components).map(([name, spec]) => [name, spec.version])),
  );
  const checks: Record<string, string> = {};
  for (const [name, data] of Object.entries(files)) checks[name] = await hash(data);
  files["manifest.json"] = json({
    format: "minibot-doc",
    version: 1,
    seq: body.seq,
    files: checks,
  });
  if (Object.keys(files).length > maxFiles) throw new Error("文档归档条目过多");
  const bytes = zipSync(files, { level: 0 });
  if (bytes.length > DOC_ARCHIVE_MAX_BYTES) throw new Error("文档归档超过 16 MB");
  return bytes;
}

const bad = () => new Error("文档归档的条目或路径无效");
function entries(bytes: Uint8Array) {
  if (bytes.length < 22 || bytes.length > DOC_ARCHIVE_MAX_BYTES) throw bad();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true),
    u32 = (offset: number) => view.getUint32(offset, true);
  const end = bytes.length - 22;
  if (u32(end) !== 0x06054b50 || u16(end + 4) || u16(end + 6) || u16(end + 20)) throw bad();
  const count = u16(end + 10),
    start = u32(end + 16);
  if (count > maxFiles || count !== u16(end + 8) || start + u32(end + 12) !== end) throw bad();
  let at = start,
    expectedOffset = 0;
  const result = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50 || u16(at + 10) !== 0 || u16(at + 8) & ~2048)
      throw bad();
    const size = u32(at + 24),
      len = u16(at + 28),
      local = u32(at + 42);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + len));
    if (
      local !== expectedOffset ||
      size !== u32(at + 20) ||
      result.has(name) ||
      ((u32(at + 38) >>> 16) & 0xf000) === 0xa000
    )
      throw bad();
    if (
      !/^(?:manifest|document|components\.lock|(?:datasets|components)\/[\p{L}\p{N}_-]{1,96})\.json$/u.test(
        name,
      )
    )
      throw bad();
    if (
      local + 30 > start ||
      u32(local) !== 0x04034b50 ||
      u16(local + 6) !== u16(at + 8) ||
      u16(local + 8) !== 0 ||
      u32(local + 18) !== size ||
      u32(local + 22) !== size ||
      u16(local + 26) !== len
    )
      throw bad();
    const offset = local + 30 + len + u16(local + 28);
    if (
      offset + size > start ||
      decoder.decode(bytes.subarray(local + 30, local + 30 + len)) !== name
    )
      throw bad();
    result.set(name, bytes.subarray(offset, offset + size));
    expectedOffset = offset + size;
    at += 46 + len + u16(at + 30) + u16(at + 32);
  }
  if (at !== end || expectedOffset !== start) throw bad();
  return result;
}

/** 验证文件摘要、组件锁和文档引用。导入副本使用新 ID，不能复用原团队的写入权限。 */
export async function unpackDoc(bytes: Uint8Array, id: string = randomKey()) {
  const files = entries(bytes);
  const read = (name: string): unknown => {
    const data = files.get(name);
    if (!data) throw new Error("归档缺少 " + name);
    return JSON.parse(decoder.decode(data));
  };
  const manifest = archiveSchema.parse(read("manifest.json"));
  const lock = z.record(keySchema, z.string()).parse(read("components.lock.json"));
  if (files.size !== Object.keys(manifest.files).length + 1) throw new Error("归档清单不完整");
  const datasets: Record<string, unknown> = {},
    components: Record<string, unknown> = {};
  for (const [name, data] of files) {
    if (name === "manifest.json") continue;
    if ((await hash(data)) !== manifest.files[name]) throw new Error("归档文件摘要不一致");
    if (name.includes("/")) {
      const [kind, file] = name.split("/");
      const key = keySchema.parse(file!.slice(0, -5));
      (kind === "components" ? components : datasets)[key] = read(name);
    }
  }
  const body = z.record(z.string(), z.unknown()).parse(read("document.json"));
  const doc = loadSnapshot({ ...body, components, datasets });
  if (
    doc.seq !== manifest.seq ||
    Object.keys(lock).length !== Object.keys(components).length ||
    Object.entries(doc.components).some(([name, spec]) => spec.version !== lock[name])
  )
    throw new Error("组件锁或发布位置与清单不一致");
  return { ...portableDoc(doc), docId: keySchema.parse(id) };
}

/** 把只读数据嵌进受信任的阅读器模板；标签结束符不能提前结束 JSON 元素。 */
export function offlineHtml(snapshot: DocSnapshot, reader: { script: string; style: string }) {
  const payload = JSON.stringify(portableDoc(snapshot))
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
  const js = reader.script.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
 <title>Minibot Doc</title><style>${reader.style}</style></head>
 <body><main id="reader"></main><script id="doc" type="application/json">${payload}</script><script>${js}</script></body></html>`;
}
