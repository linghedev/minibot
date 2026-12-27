/**
 * 技能（D4）的业务规则：Bot 用 `skill` 工具装上、列出、删除、改归属；runner 上传和取用技能文件夹；任务下发时这个 Bot 能用的技能清单；
 * 网页的只读查询。存在 `skills`、`skill_files` 两张表里（`skills.repository.ts`），规则的检查在 `rules.ts`。
 * 改了技能之后往网页发 `changed: skills`。
 *
 * 几个不明显的选择：
 * - 上传（`upload`）和安装（`install`）是两步：上传的内容先放在进程内存里，只认上传它的那个任务，
 *   装上或过了 `UPLOAD_TTL` 就丢掉；server 重启后自然失效，Bot 重新 `install` 一次即可。
 *   一个进程只建一个这一层（`app.ts`），上传的 HTTP 接口和 `install` 的 `call` 用的是同一份。
 * - 同名时 Bot 自己的优先（S-3），`jobSkills`、`usable`、取用、`remove`、`move` 不写归属时都按这个顺序找。
 * - 一个 Bot 只能碰团队共享的和它自己的：所有查询都带着它的 id，别的 Bot 自己的技能它连名字都查不到。
 */
import { randomUUID } from "node:crypto";
import type { JobSkill, OwnerArg, SkillBundle } from "@minibot/protocol";
import type { Owner, Skill, SkillDetail, SkillFileContent } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { createDrafts } from "./drafts.service.ts";
import { checkSkill, ownerText, type SkillUpload } from "./rules.ts";
import {
  presentBundle,
  presentJobSkill,
  presentOwner,
  presentOwnerArg,
  presentSkill,
  presentSkillDetail,
  presentSkillFile,
  presentSkillFileContent,
} from "./skills.presenter.ts";
import {
  deleteSkill,
  findFileHead,
  findSkillMd,
  findUsableSkills,
  installSkill,
  listBundleFiles,
  listFileHeads,
  listSkillRows,
  listUsableSkills,
  moveSkill,
  type SkillRow,
} from "./skills.repository.ts";

// 网页上看一个文件最多给多少字节（`SkillFileContent` 的约定）。
const PREVIEW_MAX = 1024 * 1024;
// 列表里判断「是不是文本」只看开头这么多字节，不把整个文件读出来。
const SNIFF_BYTES = 4096;

const UPLOAD_TTL = 3600_000;
// 内存里最多同时放这么多字节的上传，超过时丢掉最早的。
const UPLOADS_MAX_BYTES = 64 * 1024 * 1024;

type Pending = { jobId: string; upload: SkillUpload; bytes: number; at: number };

/** Bot 能用的一条技能：名称、说明、从它的角度说的归属、全部文件的字节数。 */
export type UsableSkill = { name: string; description: string; owner: OwnerArg; size: number };

/** 装好一条技能的结果。 */
export type InstalledSkill = {
  name: string;
  /** 装成的归属。 */
  owner: OwnerArg;
  /** 是不是覆盖了同名同归属的那一条。 */
  replaced: boolean;
  /** 文件数和全部文件的字节数。 */
  files: number;
  size: number;
  /** 只提醒、不拒绝的问题（`checkSkill` 的 `warnings`）。 */
  warnings: string[];
  /** 另一种归属下也有一条同名的、这个 Bot 能用的技能。 */
  sameName: boolean;
};

// 找不到要操作的那条技能时给模型的原因。
const missing = (name: string, owner?: OwnerArg) =>
  owner
    ? `没有${ownerText(owner)}技能 ${name}。用 list 看看你能用哪些`
    : `没有叫 ${name} 的技能（只能操作团队共享的和你自己的）。用 list 看看你能用哪些`;

// 同名时只留 Bot 自己的（S-3）。`rows` 按名称排好。
function preferOwn<T extends { name: string; ownerBotId: string | null }>(rows: T[]): T[] {
  const byName = new Map<string, T>();
  for (const row of rows) {
    const had = byName.get(row.name);
    if (!had || (row.ownerBotId && !had.ownerBotId)) byName.set(row.name, row);
  }
  return [...byName.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

/** 技能这一层，见 `createSkillsService`。 */
export type SkillsService = ReturnType<typeof createSkillsService>;

/**
 * 创建技能这一层。一个 server 进程只建一个（`app.ts`）。
 * @param deps `events` 用来在技能变了之后通知网页（`changed: skills`）
 */
export function createSkillsService({ db, events }: { db: Db; events: Events }) {
  // 上传上来还没装上的技能，按上传 id 存。
  const uploads = new Map<string, Pending>();
  const changed = () => events.publish({ type: "changed", resource: "skills" });

  // 按名称找一条这个 Bot 能碰的技能。`owner` 不写时先找它自己的，再找团队的。
  async function findUsable(
    botId: string,
    name: string,
    owner?: OwnerArg,
  ): Promise<SkillRow | undefined> {
    const rows = await findUsableSkills(db, botId, name);
    if (owner === "team") return rows.find((row) => !row.ownerBotId);
    if (owner === "bot") return rows.find((row) => row.ownerBotId === botId);
    return rows.find((row) => row.ownerBotId === botId) ?? rows.find((row) => !row.ownerBotId);
  }

  // 网页列表里的技能，`id` 给了时只要这一条。
  async function listSkills(id?: string): Promise<Skill[]> {
    const rows = await listSkillRows(db, id);
    if (rows.length === 0) return [];
    const heads = await listFileHeads(
      db,
      rows.map((row) => row.id),
      SNIFF_BYTES,
    );
    const bySkill = new Map<string, ReturnType<typeof presentSkillFile>[]>();
    for (const head of heads) {
      const list = bySkill.get(head.skillId) ?? [];
      bySkill.set(head.skillId, list);
      list.push(presentSkillFile(head, SNIFF_BYTES));
    }
    return rows.map((row) => presentSkill(row, bySkill.get(row.id) ?? []));
  }

  return {
    drafts: createDrafts(db, changed),
    /**
     * 存下 runner 的一次上传，等 `install` 来取。过期的和超出总量的旧上传顺带丢掉。
     * @param jobId 上传它的任务；只有这个任务的 `install` 能用它
     * @returns 上传 id
     */
    upload(jobId: string, upload: SkillUpload, now = Date.now()): string {
      for (const [id, entry] of uploads) if (now - entry.at > UPLOAD_TTL) uploads.delete(id);
      const bytes = upload.files.reduce((sum, file) => sum + file.content.length, 0);
      let held = [...uploads.values()].reduce((sum, entry) => sum + entry.bytes, 0);
      // Map 按插入顺序遍历，先丢最早的。
      for (const [id, entry] of uploads) {
        if (held + bytes <= UPLOADS_MAX_BYTES) break;
        uploads.delete(id);
        held -= entry.bytes;
      }
      const id = randomUUID();
      uploads.set(id, { jobId, upload, bytes, at: now });
      return id;
    },

    /**
     * 把这次任务上传的技能文件夹按 Agent Skills 的规则检查后装上：同名同归属的已经有了就覆盖。装好后发 `changed: skills`。
     * @param owner 装成团队共享的还是发起调用的 Bot 自己的
     * @throws 找不到这次上传（别的任务的、已过期的、已经装过的）时 `not-found`；不合规时 `invalid`，原因逐条列出违反的规则
     */
    async install(source: CallSource, uploadId: string, owner: OwnerArg): Promise<InstalledSkill> {
      const pending = uploads.get(uploadId);
      if (!pending || pending.jobId !== source.jobId)
        throw new AppError(
          "not-found",
          "找不到这次上传：上传的内容只在上传它的那次任务里有效，可能已经过期。重新调用 install",
        );
      const checked = checkSkill(pending.upload);
      if (!checked.ok)
        throw new AppError(
          "invalid",
          `这条技能不符合 Agent Skills 的规则，没有安装。要改的地方：\n${checked.problems.map((p, i) => `${i + 1}. ${p}`).join("\n")}\n改好后再 install 一次。`,
        );
      uploads.delete(uploadId);
      const { name, description, warnings } = checked;
      const size = pending.upload.files.reduce((sum, file) => sum + file.content.length, 0);
      const skill = {
        name,
        ownerBotId: owner === "team" ? null : source.botId,
        description,
        size,
        updatedBy: source.botId,
        updatedAt: new Date(),
        files: pending.upload.files,
      };
      let replaced: boolean;
      try {
        replaced = await installSkill(db, skill);
      } catch (error) {
        // 两个任务同时新装同一个名字：后插入的整个回滚，这时那一行已经有了，再来一次就是覆盖。
        if (!(error instanceof AppError && error.kind === "conflict")) throw error;
        replaced = await installSkill(db, skill);
      }
      changed();
      const other = await findUsable(source.botId, name, owner === "team" ? "bot" : "team");
      return {
        name,
        owner,
        replaced,
        files: pending.upload.files.length,
        size,
        warnings,
        sameName: other !== undefined,
      };
    },

    /**
     * 这个 Bot 能用的技能，`skill` 的 `list` 用：同名时只留它自己的（`usable`，按名称排），
     * 被它自己的同名技能盖住的团队共享的另外列出名称（`shadowed`）。
     */
    async usable(botId: string): Promise<{ usable: UsableSkill[]; shadowed: string[] }> {
      const rows = await listUsableSkills(db, botId);
      const usable = preferOwn(rows);
      return {
        usable: usable.map((row) => ({
          name: row.name,
          description: row.description,
          owner: presentOwnerArg(row.ownerBotId),
          size: row.size,
        })),
        shadowed: rows.filter((row) => !usable.includes(row)).map((row) => row.name),
      };
    },

    /**
     * 删掉一条这个 Bot 能碰的技能，发 `changed: skills`。
     * @param owner 不写时先找它自己的，再找团队的
     * @returns 删掉的那条原来的归属：从 Bot 的角度说（`was`）和接口里的写法（`owner`）
     * @throws 找不到时 `not-found`
     */
    async remove(
      source: CallSource,
      name: string,
      owner?: OwnerArg,
    ): Promise<{ was: OwnerArg; owner: Owner }> {
      const row = await findUsable(source.botId, name, owner);
      if (!row) throw new AppError("not-found", missing(name, owner));
      await deleteSkill(db, row.id);
      changed();
      return { was: presentOwnerArg(row.ownerBotId), owner: presentOwner(row.ownerBotId) };
    },

    /**
     * 改一条这个 Bot 能碰的技能的归属，发 `changed: skills`。
     * @param owner 要改的那一条现在的归属，不写时先找它自己的，再找团队的
     * @param to 新的归属
     * @returns 原来的归属（`from`）和新归属在接口里的写法（`owner`）
     * @throws 找不到时 `not-found`；已经是这个归属时 `invalid`；新归属下已经有同名的时 `conflict`
     */
    async move(
      source: CallSource,
      name: string,
      owner: OwnerArg | undefined,
      to: OwnerArg,
    ): Promise<{ from: OwnerArg; owner: Owner }> {
      const row = await findUsable(source.botId, name, owner);
      if (!row) throw new AppError("not-found", missing(name, owner));
      const from = presentOwnerArg(row.ownerBotId);
      if (from === to) throw new AppError("invalid", `技能 ${name} 已经是${ownerText(to)}，不用改`);
      if (await findUsable(source.botId, name, to))
        throw new AppError(
          "conflict",
          `${ownerText(to)}技能里已经有一条叫 ${name} 的，不能改过去。先删掉或改名其中一条`,
        );
      const ownerBotId = to === "team" ? null : source.botId;
      await moveSkill(db, row.id, { name, ownerBotId, updatedBy: source.botId });
      changed();
      return { from, owner: presentOwner(ownerBotId) };
    },

    /**
     * 这个 Bot 能用的全部技能的名称和说明，放进 `job.skills`：团队共享的加它自己的，同名时只留它自己的。按名称排。
     * @param botId 被唤醒的 Bot
     */
    async jobSkills(botId: string): Promise<JobSkill[]> {
      return preferOwn(await listUsableSkills(db, botId)).map(presentJobSkill);
    },

    /**
     * runner 取用一条技能时给的全部文件（`GET SKILL_PATH/<name>`）。
     * @param owner 不写时按同名时的优先级（先这个 Bot 自己的）
     * @throws 这个 Bot 用不到这条技能时 `not-found`
     */
    async bundle(botId: string, name: string, owner?: OwnerArg): Promise<SkillBundle> {
      const row = await findUsable(botId, name, owner);
      if (!row) throw new AppError("not-found", `没有你能用的技能 ${name}`);
      return presentBundle(await listBundleFiles(db, row.id));
    },

    /** 网页的技能列表（`GET /api/skills`）：先团队共享的，再按 Bot 新建的先后，同一归属内按名称排。 */
    list(): Promise<Skill[]> {
      return listSkills();
    },

    /**
     * 一条技能的详情（`GET /api/skills/:id`）：列表里的内容加上 `SKILL.md` 的 frontmatter 原文和正文。
     * @throws 没有这条技能时 `not-found`
     */
    async detail(id: string): Promise<SkillDetail> {
      const [skill] = await listSkills(id);
      if (!skill) throw new AppError("not-found", "没有这条技能");
      return presentSkillDetail(skill, await findSkillMd(db, id));
    },

    /**
     * 技能里一个文件的内容（`GET /api/skills/:id/file`）。文本文件超过 1 MB 的只给前 1 MB。
     * @throws 没有这条技能或这个文件时 `not-found`
     */
    async file(id: string, path: string): Promise<SkillFileContent> {
      const head = await findFileHead(db, id, path, PREVIEW_MAX);
      if (!head) throw new AppError("not-found", "没有这条技能或这个文件");
      return presentSkillFileContent(head, PREVIEW_MAX);
    },
  };
}
