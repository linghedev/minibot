/**
 * skill 读取内置参考资料，通过 server 取用或维护成员技能。打包只读取 Bot 工作区，取用的内容写进 Bot 的只读资源目录。
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  type OwnerArg,
  ownerArgSchema,
  skillNameSchema,
  skillDraftArgsSchema,
  SKILL_FILE_MAX_BYTES,
  SKILL_FILES_MAX,
  SKILL_MAX_BYTES,
  SKILL_PATH,
  SKILL_UPLOAD_PATH,
  type SkillArgs,
  type SkillBundle,
} from "@minibot/protocol";
import type { Feature, FeatureContext } from "./features.ts";
import {
  listWorkspaceDirectory,
  readWorkspaceFile,
  prepareWorkspace,
  writeWorkspaceResource,
} from "#machine/workspace.ts";
import { WORKSPACE_UNAVAILABLE, workspaceIsolationAvailable } from "#tools/bash.ts";
import { readReference, skillBody } from "#skills/builtin.ts";
import type { ToolDef } from "#tools/shared.ts";

const MB = 1024 * 1024;
const ownerText = (owner: OwnerArg) => (owner === "team" ? "团队共享的" : "你自己的");

/** 从机器上读出来的一个技能文件。 */
type LocalFile = { path: string; executable: boolean; content: Buffer };

/**
 * 读出一个技能文件夹里的全部文件（跳过 `.git/`）。路径相对这个文件夹、用 `/` 分隔，按路径排序。
 * @param root 文件夹的绝对路径
 * @throws 不是文件夹、有符号链接或特殊文件、超过文件数或大小的上限时抛错，错误信息是给模型看的
 */
export async function readSkillFolder(
  botId: string,
  root: string,
  signal?: AbortSignal,
): Promise<LocalFile[]> {
  const files: LocalFile[] = [];
  let total = 0;
  let directories = 0;
  async function walk(dir: string, prefix: string, depth: number) {
    if (depth > 64 || directories++ > SKILL_FILES_MAX)
      throw new Error("技能的目录数量或嵌套层数超过上限");
    const entries = await listWorkspaceDirectory(botId, dir, signal);
    for (const { name, kind } of entries) {
      const rel = prefix ? `${prefix}/${name}` : name;
      const full = join(dir, name);
      if (kind === "symlink") throw new Error(`${rel} 是符号链接，技能里不能有符号链接`);
      if (kind === "directory") {
        if (name !== ".git") await walk(full, rel, depth + 1);
        continue;
      }
      if (kind !== "file") throw new Error(`${rel} 不是单链接的普通文件`);
      if (files.length >= SKILL_FILES_MAX)
        throw new Error(`文件超过 ${SKILL_FILES_MAX} 个，一条技能最多这么多`);
      const file = await readWorkspaceFile(botId, full, SKILL_FILE_MAX_BYTES, undefined, signal);
      if (!file.data)
        throw new Error(
          `${rel} 有 ${(file.size / MB).toFixed(1)} MB，单个文件最多 ${SKILL_FILE_MAX_BYTES / MB} MB`,
        );
      total += file.size;
      if (total > SKILL_MAX_BYTES)
        throw new Error(`全部文件合计超过 ${SKILL_MAX_BYTES / MB} MB，一条技能最多这么大`);
      files.push({ path: rel, executable: file.executable, content: file.data });
    }
  }
  await walk(root, "", 0);
  return files.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// 取用时 server 给的内容来自网络，校验字段和路径。路径不合法的整条拒绝，不跳过其中几个。
function parseFetched(body: unknown): LocalFile[] {
  const files = (body as { files?: unknown } | null)?.files;
  if (!Array.isArray(files)) throw new Error("server 返回的技能内容格式不对");
  if (files.length > SKILL_FILES_MAX) throw new Error("server 返回的技能文件过多");
  let bytes = 0;
  const seen = new Set<string>();
  return files.map((raw: unknown) => {
    const f = raw as Record<string, unknown>;
    if (
      typeof f?.path !== "string" ||
      typeof f.data !== "string" ||
      typeof f.executable !== "boolean"
    )
      throw new Error("server 返回的技能内容格式不对");
    const segments = f.path.split("/");
    if (
      f.path.startsWith("/") ||
      f.path.includes("\\") ||
      segments.some((s) => s === "" || s === "." || s === "..")
    )
      throw new Error(`server 返回的技能里有不合法的路径：${f.path}`);
    const key = f.path.normalize("NFC").toLowerCase();
    if (seen.has(key)) throw new Error("server 返回的技能含重名文件");
    seen.add(key);
    const content = Buffer.from(f.data, "base64");
    bytes += content.length;
    if (content.length > SKILL_FILE_MAX_BYTES || bytes > SKILL_MAX_BYTES)
      throw new Error("server 返回的技能内容超过上限");
    return { path: f.path, executable: f.executable, content };
  });
}

/**
 * 把取回的技能写进 `dir`：先写进旁边的临时目录，写完把旧的 `dir` 改名挪开、新的改名过去，再删掉旧的。
 * 可执行的文件权限是 755，别的是 644。
 * 同一台机器上几个任务可能同时取用同一条技能（团队共享的放在同一个目录）：两次改名之间 `dir` 只缺一瞬，
 * 不像先删整个目录再改名那样缺一段时间；改名过去时 `dir` 已经被另一个任务放好了，那是刚从 server 取回的同一份，算成功。
 * @throws 路径会落到 `dir` 外面、写文件失败时抛错；临时目录会被清掉
 */
export async function materialize(dir: string, files: LocalFile[]): Promise<void> {
  const suffix = randomBytes(4).toString("hex");
  const temp = `${dir}.tmp-${suffix}`;
  const old = `${dir}.old-${suffix}`;
  try {
    await mkdir(temp, { recursive: true });
    for (const file of files) {
      const target = resolve(temp, file.path);
      if (!target.startsWith(temp + sep))
        throw new Error(`技能里的路径 ${file.path} 会写到技能目录外面`);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.content, { mode: file.executable ? 0o755 : 0o644 });
    }
    await rename(dir, old).catch((error: NodeJS.ErrnoException) => {
      // 还没有取用过，或者另一个任务刚把它挪开：没有旧的要挪。
      if (error.code !== "ENOENT") throw error;
    });
    await rename(temp, dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
    });
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(old, { recursive: true, force: true });
  }
  // 改名没成功（另一个任务先放好了）时临时目录还在。
  await rm(temp, { recursive: true, force: true });
}

// 模型有时把不用的字段填成空字符串，一律当作没写。
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
// 归属按协议里的 `ownerArgSchema` 认，不是 `team`、`bot` 的当作没写。
const ownerOf = (v: unknown): OwnerArg | undefined => ownerArgSchema.safeParse(v).data;

const parameters = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["reference", "use", "list", "install", "draft", "remove", "move"],
      description:
        "reference 读取内置参考文件；use 取用一条成员技能（取回全部文件，给出 SKILL.md 正文和目录）；list 列出团队和你自己安装的成员技能；install 把当前工作区内的一个文件夹装成技能（同名同归属的已经有了就覆盖，修改技能就是改完再装一次）；draft 把已验证的流程写成待成员确认的文字草案，需 name、description、inputs、steps、exceptions、example；remove 删除一条；move 改归属",
    },
    name: { type: "string", description: "use、draft、remove、move 必填：技能的名称" },
    description: { type: "string", maxLength: 1024 },
    inputs: { type: "string", maxLength: 2000 },
    steps: { type: "string", maxLength: 8000 },
    exceptions: { type: "string", maxLength: 2000 },
    example: { type: "string", maxLength: 3000 },
    path: {
      type: "string",
      description:
        "reference 必填：内置技能列出的 references/ 文件路径；install 必填：技能文件夹在工作区的路径。文件夹名要和 SKILL.md 里的 name 相同，最外层要有 SKILL.md",
    },
    owner: {
      type: "string",
      enum: ["bot", "team"],
      description:
        "install 时是装成谁的：bot 是你自己的（默认，只有你能用），team 是团队共享的（所有 Bot 都能用，成员说要全团队用时才选它）。use、remove、move 时是要操作的那一条的归属，不写时先找你自己的，再找团队共享的",
    },
    to: { type: "string", enum: ["bot", "team"], description: "move 必填：改成的归属" },
  },
  required: ["action"],
};

/** 显式命令和 skill 的 use 都以本次任务的令牌下载技能，不信任磁盘上的旧副本。 */
export async function getMemberSkill(
  ctx: FeatureContext,
  name: string,
  asked?: OwnerArg,
  signal?: AbortSignal,
) {
  if (!workspaceIsolationAvailable()) throw new Error(WORKSPACE_UNAVAILABLE);
  const auth = { authorization: `Bearer ${ctx.job.token}` };
  async function fetchSkill(owner: OwnerArg) {
    const url = `${ctx.serverUrl}${SKILL_PATH}/${encodeURIComponent(name)}?owner=${owner}`;
    const res = await fetch(url, { headers: auth, redirect: "error", signal: signal ?? null });
    if (res.status === 404) return undefined;
    const body: unknown = await res.json().catch(() => undefined);
    if (!res.ok)
      throw new Error(
        `取技能失败：${(body as { error?: string })?.error ?? `server 返回 ${res.status}`}`,
      );
    return parseFetched(body);
  }

  // 名称会拼进缓存目录，必须在落盘前校验。
  if (!skillNameSchema.safeParse(name).success)
    throw new Error(`没有叫 ${name} 的技能：技能名只有小写字母、数字和 -。用 list 看看有哪些`);
  let owner: OwnerArg = asked ?? "bot";
  let files = await fetchSkill(owner);
  if (!files && !asked) {
    owner = "team";
    files = await fetchSkill(owner);
  }
  if (!files)
    throw new Error(`没有${asked ? ownerText(asked) : "你能用的"}技能 ${name}。用 list 看看有哪些`);
  // 同一份技能的路径可复用。不同版本各有目录，旧会话引用的技能不会被并行下载替换。
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(JSON.stringify([file.path, file.executable, file.content.length]));
    hash.update(file.content);
  }
  const local = join("skills", owner, name, hash.digest("hex"));
  const { resources } = await prepareWorkspace(ctx.job.bot.id);
  const dir = join(resources, local);
  for (const file of files)
    await writeWorkspaceResource(
      ctx.job.bot.id,
      join(local, file.path),
      file.content,
      file.executable,
    );
  return { files, dir, owner };
}

/**
 * 生成一个任务用的 `skill` 工具。
 * @param ctx 这次任务：`job` 里有 Bot 的 id 和任务令牌，`serverUrl` 用来上传和取用，`call` 请 server 执行管理动作
 */
export function skillTool(ctx: FeatureContext): ToolDef {
  const auth = { authorization: `Bearer ${ctx.job.token}` };
  async function install(p: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const path = text(p.path);
    if (!path) throw new Error("install 需要 path：技能文件夹在工作区的路径");
    const files = await readSkillFolder(ctx.job.bot.id, path, signal);
    const bundle: SkillBundle = {
      folder: basename(path),
      files: files.map((f) => ({
        path: f.path,
        executable: f.executable,
        data: f.content.toString("base64"),
      })),
    };
    const res = await fetch(`${ctx.serverUrl}${SKILL_UPLOAD_PATH}`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify(bundle),
      signal: signal ?? null,
      redirect: "error",
    });
    const body = (await res.json().catch(() => ({}))) as { uploadId?: string; error?: string };
    if (!res.ok || !body.uploadId)
      throw new Error(`上传技能失败：${body.error ?? `server 返回 ${res.status}`}`);
    const owner = ownerOf(p.owner);
    const args: SkillArgs = { action: "install", uploadId: body.uploadId, ...(owner && { owner }) };
    return (await ctx.call("skill", args, signal)).content;
  }

  async function use(p: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const name = text(p.name);
    if (!name) throw new Error("use 需要 name");
    const { files, dir, owner } = await getMemberSkill(ctx, name, ownerOf(p.owner), signal);
    const md = files.find((f) => f.path === "SKILL.md");
    const list = files
      .map((f) => `- ${f.path}（${f.content.length} 字节${f.executable ? "，可执行" : ""}）`)
      .join("\n");
    return `已取用技能 ${name}（${ownerText(owner)}），文件都在 ${dir}：
${list}

照下面 SKILL.md 的正文去做。正文里提到的文件路径相对上面这个目录，需要时用 read 读；要运行 Bash 脚本可用 Bash 内建命令 source。文件是只读副本，要改技能就先复制到工作区，改完再 install。

---- SKILL.md 正文 ----
${md ? skillBody(md.content.toString("utf8")).trim() : "（没有 SKILL.md）"}`;
  }

  return {
    name: "skill",
    description: "读取内置参考文件，或取用和维护 server 上的成员技能。技能文件由当前 Bot 读取。",
    parameters: workspaceIsolationAvailable()
      ? parameters
      : {
          ...parameters,
          properties: {
            ...parameters.properties,
            action: {
              ...parameters.properties.action,
              enum: ["reference", "list", "draft", "remove", "move"],
            },
          },
        },
    async execute(params, signal, toolCallId) {
      const action = params.action;
      if (action === "draft") {
        const { name, description, inputs, steps, exceptions, example } = params;
        const data = skillDraftArgsSchema.safeParse({
          action,
          toolCallId,
          name,
          description,
          inputs,
          steps,
          exceptions,
          example,
        });
        if (!data.success)
          throw new Error(
            "草案需要小写英文技能名、描述、输入、步骤、例外和验证样例，请检查字段长度。",
          );
        return (await ctx.call("skill", data.data, signal)).content;
      }
      if (action === "reference") return readReference(text(params.path) ?? "");
      if (action === "use") return use(params, signal);
      if (action === "install") return install(params, signal);
      if (action === "list") return (await ctx.call("skill", { action: "list" }, signal)).content;
      const name = text(params.name);
      if (!name) throw new Error(`${String(action)} 需要 name`);
      const owner = ownerOf(params.owner);
      if (action === "remove")
        return (
          await ctx.call("skill", { action: "remove", name, ...(owner && { owner }) }, signal)
        ).content;
      if (action === "move") {
        const to = ownerOf(params.to);
        if (!to) throw new Error("move 需要 to：bot 或 team");
        return (
          await ctx.call("skill", { action: "move", name, to, ...(owner && { owner }) }, signal)
        ).content;
      }
      throw new Error("action 只能是 reference、use、list、install、draft、remove、move");
    },
  };
}

/** 成员技能和内置参考文件共用一个工具，只有成员技能需要访问 server。 */
export const skillFeature: Feature = { tools: (ctx) => [skillTool(ctx)] };
