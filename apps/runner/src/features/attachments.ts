/**
 * 成员附件按当前任务凭证下载，保存在各 Bot 独立的只读资源目录。支持图片输入时直接把已验证的内容交给模型。
 * 下载失败写进任务说明。附件缓存按最近使用时间和总大小清理，清理过程也受工作区的文件策略限制。
 */
import { join } from "node:path";
import {
  ATTACHMENT_PATH,
  FILE_MAX_BYTES,
  type JobAttachment,
  type JobModel,
} from "@minibot/protocol";
import type { Feature, FeatureContext, Prepared } from "./features.ts";
import { isSafeId } from "#machine/home.ts";
import {
  changeAttachmentCache,
  listAttachmentCache,
  readWorkspaceFile,
  workspaceResourcesDir,
  prepareWorkspace,
  writeWorkspaceResource,
} from "#machine/workspace.ts";
import { WORKSPACE_UNAVAILABLE, workspaceIsolationAvailable } from "#tools/bash.ts";

/** 单张图片附件超过这么大时只给路径，不作为图片内容交给模型。 */
const IMAGE_TO_MODEL_MAX = 5 * 1024 * 1024;

/** 模型能直接看的图片类型（PRD C-12）。 */
const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** 机器上的消息目录多久没动过就删。 */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** 机器上全部附件最多占这么大，超过时从最旧的消息目录删起。 */
const TOTAL_MAX = 1024 * 1024 * 1024;

/** 两次清理至少隔这么久。 */
const CLEAN_EVERY_MS = 60 * 60 * 1000;

/** 机器上文件名最多几个字节（常见文件系统的上限是 255，留出「 (10)」和临时文件后缀的余量）。 */
const NAME_MAX_BYTES = 200;

// 控制字符和方向控制字符：文件名里不要。
// oxlint-disable-next-line no-control-regex -- 这里就是要匹配并去掉控制字符
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

const byteLength = (text: string) => Buffer.byteLength(text);

// 按字节截断，不截断在一个字符中间。
function clipBytes(text: string, max: number): string {
  let out = "";
  for (const char of text) {
    if (byteLength(out + char) > max) break;
    out += char;
  }
  return out;
}

/**
 * 把一个附件的名字变成本机能用、不会让路径逃出目录的文件名：路径分隔符换成 `_`，去掉控制字符，`.`、`..`、空的换成 `file`，
 * 超过 `NAME_MAX_BYTES` 个字节时截掉主名的末尾、保留扩展名。
 */
export function safeName(raw: string): string {
  let name = raw.replace(UNSAFE, "").replace(/[/\\]/g, "_").trim();
  if (name === "" || /^\.+$/.test(name)) name = "file";
  if (byteLength(name) <= NAME_MAX_BYTES) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && byteLength(name.slice(dot)) <= 20 ? name.slice(dot) : "";
  return clipBytes(name.slice(0, name.length - ext.length), NAME_MAX_BYTES - byteLength(ext)) + ext;
}

/**
 * 一条消息里每个附件在机器上的文件名，和清单的顺序一一对应。先 `safeName`，重名的（不区分大小写，macOS 的文件系统默认如此）
 * 在扩展名前加「 (2)」「 (3)」……，加了之后还重名的接着往上数。
 */
export function localNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((raw) => {
    const name = safeName(raw);
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let candidate = name;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/** 字节数写成给人看的大小，如 `12.3 KB`。 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 一个附件处理完的结果：下载到了哪里，或者为什么没拿到；`image` 是交给模型的图片说明。 */
export type Received = {
  attachment: JobAttachment;
  path: string;
  error?: string;
  /** 图片附件才有：`shown` 是图片内容给了模型；`no-model` 是模型不支持看图；`too-big` 是超过了 `IMAGE_TO_MODEL_MAX`。 */
  image?: "shown" | "no-model" | "too-big";
};

/**
 * 写给模型的那段说明：每个附件一行，写明路径、大小、类型，图片有没有给它看；没拿到的写明原因。
 * @param steer 为真时是插话带来的附件，措辞上不说「这条消息」
 */
export function describeAttachments(list: readonly Received[], steer = false): string {
  if (list.length === 0) return "";
  const lines = list.map(({ attachment: a, path, error, image }) => {
    if (error) return `- 「${a.name}」没有拿到：${error}。需要的话请成员重新发送。`;
    const notes = [formatSize(a.size), a.mime];
    if (image === "shown") notes.push("图片内容已经一并给你看了");
    if (image === "too-big")
      notes.push(`图片超过 ${formatSize(IMAGE_TO_MODEL_MAX)}，没有给你看图片内容`);
    if (image === "no-model") notes.push("你现在用的模型看不了图片，只给了路径");
    return `- ${path || a.name}（${notes.join("，")}）`;
  });
  const lead = steer ? "成员在插话里附了" : "成员随这次的消息附了";
  const blocks = [
    `【附件】${lead} ${list.length} 个文件（有路径的文件可以在 Bot 工作环境读取）：\n${lines.join("\n")}`,
  ];
  if (list.some((r) => r.image === "no-model"))
    blocks.push(
      "你看不了上面的图片。告诉成员你看不了图，请他们在 Bot 的设置里换一个支持图片的模型，或者用文字描述图片里的内容。",
    );
  return blocks.join("\n");
}

/**
 * 决定清理时删哪些消息目录：7 天没动过的，以及总量超过 `TOTAL_MAX` 时最旧的那些。`keep` 里的不删。
 * @returns 要删的目录名
 */
export function planCleanup(
  dirs: readonly { name: string; mtimeMs: number; size: number }[],
  now: number,
  keep: ReadonlySet<string>,
): string[] {
  const removed = new Set<string>();
  for (const dir of dirs)
    if (!keep.has(dir.name) && now - dir.mtimeMs > KEEP_MS) removed.add(dir.name);
  let total = dirs.reduce((sum, dir) => sum + (removed.has(dir.name) ? 0 : dir.size), 0);
  for (const dir of dirs.toSorted((a, b) => a.mtimeMs - b.mtimeMs)) {
    if (total <= TOTAL_MAX) break;
    if (keep.has(dir.name) || removed.has(dir.name)) continue;
    removed.add(dir.name);
    total -= dir.size;
  }
  return [...removed];
}

const lastClean = new Map<string, number>();

async function cleanup(botId: string, keep: ReadonlySet<string>) {
  const now = Date.now();
  if (now - (lastClean.get(botId) ?? 0) < CLEAN_EVERY_MS) return;
  lastClean.set(botId, now);
  try {
    const dirs = await listAttachmentCache(botId);
    await changeAttachmentCache(botId, "remove", planCleanup(dirs, now, keep));
  } catch (error) {
    console.error("runner: 清理附件目录失败：", error);
  }
}

async function load(url: string, token: string, size: number): Promise<Buffer> {
  if (size > FILE_MAX_BYTES) throw new Error("附件超过 20 MB");
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => undefined)) as { error?: unknown } | undefined;
    throw new Error(typeof body?.error === "string" ? body.error : `server 返回 ${res.status}`);
  }
  const buffer = Buffer.alloc(size);
  let got = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (got + chunk.value.length > size) throw new Error("下载到的内容超过了附件声明的大小");
      buffer.set(chunk.value, got);
      got += chunk.value.length;
    }
  } finally {
    await reader.cancel().catch(() => {
      // 响应已结束或连接已断开，读取错误由上层处理。
    });
  }
  if (got !== size) throw new Error(`下载到 ${got} 个字节，和应有的 ${size} 个对不上`);
  return buffer;
}

const inFlight = new Map<string, Promise<Buffer>>();

async function download(
  botId: string,
  local: string,
  url: string,
  token: string,
  size: number,
): Promise<Buffer> {
  const path = join(workspaceResourcesDir(botId), local);
  const cached = await readWorkspaceFile(botId, path, FILE_MAX_BYTES, { kind: "read" }).catch(
    () => undefined,
  );
  if (cached?.data && cached.size === size) return cached.data;
  const running = inFlight.get(path);
  if (running) return running;
  const pending = load(url, token, size)
    .then(async (bytes) => {
      await writeWorkspaceResource(botId, local, bytes);
      return bytes;
    })
    .finally(() => inFlight.delete(path));
  inFlight.set(path, pending);
  return pending;
}

/**
 * 准备这次任务获准访问的附件。隔离不可用时只能交给支持图片的模型直接读取合规图片。
 * @param steer 为真时是插话带来的附件
 */
export async function receiveAttachments(
  botId: string,
  serverUrl: string,
  token: string,
  model: JobModel,
  list: readonly JobAttachment[],
  steer = false,
): Promise<Required<Prepared>> {
  if (!list.length) return { text: "", images: [] };
  const isolated = workspaceIsolationAvailable();
  const seesImages = model.input?.includes("image") ?? false;
  const byMessage = new Map<string, JobAttachment[]>();
  for (const a of list) byMessage.set(a.messageId, [...(byMessage.get(a.messageId) ?? []), a]);
  const received = new Map<JobAttachment, Received>();
  const images = new Map<JobAttachment, Required<Prepared>["images"][number]>();
  const active = new Set([...byMessage.keys()].filter(isSafeId));
  const storage = isolated ? await prepareWorkspace(botId) : undefined;
  if (storage) await cleanup(botId, active);
  for (const [messageId, group] of byMessage) {
    const names = localNames(group.map((a) => a.name));
    for (const [i, a] of group.entries()) {
      const result: Received = { attachment: a, path: "" };
      received.set(a, result);
      try {
        if (!isSafeId(messageId)) throw new Error("消息 id 含有不允许的字符");
        if (!isSafeId(a.id)) throw new Error("附件 id 含有不允许的字符");
        const isImage = IMAGE_MIMES.has(a.mime);
        const showImage = isImage && seesImages && a.size <= IMAGE_TO_MODEL_MAX;
        const url = `${serverUrl}${ATTACHMENT_PATH}/${encodeURIComponent(a.id)}`;
        let bytes: Buffer;
        if (storage) {
          const local = join("attachments", messageId, a.id, names[i]!);
          bytes = await download(botId, local, url, token, a.size);
          result.path = join(storage.resources, local);
        } else {
          if (!showImage) throw new Error(WORKSPACE_UNAVAILABLE);
          bytes = await load(url, token, a.size);
        }
        if (showImage) {
          images.set(a, { mime: a.mime, data: bytes.toString("base64") });
          result.image = "shown";
        } else if (isImage) {
          result.image = seesImages ? "too-big" : "no-model";
        }
      } catch (error) {
        result.error = (error as Error).message;
      }
    }
  }
  if (isolated) {
    await changeAttachmentCache(botId, "touch", [...active]).catch((error: Error) => {
      console.error("runner: 更新附件缓存时间失败：", error.message);
    });
  }
  return {
    text: describeAttachments(
      list.map((a) => received.get(a)!),
      steer,
    ),
    images: list.flatMap((a) => images.get(a) ?? []),
  };
}

/** 附件由准备阶段下载，下载出错时任务仍可以继续。 */
export const attachmentsFeature: Feature = {
  prepare: (ctx: FeatureContext) =>
    receiveAttachments(
      ctx.job.bot.id,
      ctx.serverUrl,
      ctx.job.token,
      ctx.job.model,
      ctx.job.attachments,
    ),
};
