/**
 * 技能（D4）的数据库查询：`skills`、`skill_files` 两张表。本功能的 `skills.service.ts` 用。
 * 名称按字节排序（`byBytes`），不随数据库的区域设置变。名称和归属的唯一约束冲突（`23505`）在这里换成 `AppError`。
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { byBytes, type Executor, pgErrorCode } from "#core/db/client.ts";
import { bots, skillFiles, skills } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** `skills` 表的一行。 */
export type SkillRow = typeof skills.$inferSelect;

/** `skill_files` 表的一行。 */
export type SkillFileRow = typeof skillFiles.$inferSelect;

/** 一个 Bot 能看到的一条技能：名称、说明、归属（`ownerBotId` 为空是团队共享的）和全部文件的字节数。 */
export type UsableSkillRow = Pick<SkillRow, "name" | "description" | "ownerBotId" | "size">;

/** 技能里一个文件的开头：`head` 是前若干字节，`size` 是整个文件的字节数。 */
export type SkillFileHead = { path: string; size: number; head: Buffer };

/** 装一条技能时写的内容。`ownerBotId` 为空是团队共享的；`updatedBy` 是装它的 Bot。 */
export type SkillInstall = {
  name: string;
  ownerBotId: string | null;
  description: string;
  size: number;
  updatedBy: string;
  updatedAt: Date;
  revision?: number;
  version?: string;
  expected?: string | null;
  files: { path: string; executable: boolean; content: Buffer }[];
};

// 这个 Bot 能看到的技能行：团队共享的加它自己的。
const usableBy = (botId: string) => or(isNull(skills.ownerBotId), eq(skills.ownerBotId, botId));

/** 这个 Bot 能看到的全部技能（团队共享的加它自己的，同名的两条都在），按名称排。 */
export async function listUsableSkills(db: Executor, botId: string): Promise<UsableSkillRow[]> {
  return db
    .select({
      name: skills.name,
      description: skills.description,
      ownerBotId: skills.ownerBotId,
      size: skills.size,
    })
    .from(skills)
    .where(usableBy(botId))
    .orderBy(byBytes(skills.name));
}

/** 这个 Bot 能看到的、叫这个名字的技能：团队共享的和它自己的，最多两条，先后不定。 */
export async function findUsableSkills(
  db: Executor,
  botId: string,
  name: string,
): Promise<SkillRow[]> {
  return db
    .select()
    .from(skills)
    .where(and(eq(skills.name, name), usableBy(botId)));
}

/** 一条技能的全部文件（含内容），按路径排。 */
export async function listBundleFiles(db: Executor, skillId: string): Promise<SkillFileRow[]> {
  return db
    .select()
    .from(skillFiles)
    .where(eq(skillFiles.skillId, skillId))
    .orderBy(byBytes(skillFiles.path));
}

/**
 * 网页列表里的技能：先团队共享的，再按 Bot 新建的先后，同一归属内按名称排。
 * @param id 只要这一条时给它的 id
 */
export async function listSkillRows(db: Executor, id?: string): Promise<SkillRow[]> {
  const rows = await db
    .select({ skill: skills })
    .from(skills)
    .leftJoin(bots, eq(bots.id, skills.ownerBotId))
    .where(id ? eq(skills.id, id) : undefined)
    .orderBy(
      sql`${skills.ownerBotId} is not null`,
      asc(bots.createdAt),
      asc(skills.ownerBotId),
      byBytes(skills.name),
    );
  return rows.map((row) => row.skill);
}

/**
 * 这几条技能的全部文件的开头，按路径排。只读前 `bytes` 个字节，不把整个文件读出来。
 * @param skillIds 不能是空的
 */
export async function listFileHeads(
  db: Executor,
  skillIds: string[],
  bytes: number,
): Promise<(SkillFileHead & { skillId: string })[]> {
  return db
    .select({
      skillId: skillFiles.skillId,
      path: skillFiles.path,
      size: skillFiles.size,
      head: sql<Buffer>`substring(${skillFiles.content} from 1 for ${bytes})`,
    })
    .from(skillFiles)
    .where(inArray(skillFiles.skillId, skillIds))
    .orderBy(byBytes(skillFiles.path));
}

/**
 * 一条技能的 `SKILL.md` 的全部内容。
 * @returns 没有这条技能（或它没有 `SKILL.md`）时是 `undefined`
 */
export async function findSkillMd(db: Executor, skillId: string): Promise<Buffer | undefined> {
  const [md] = await db
    .select({ content: skillFiles.content })
    .from(skillFiles)
    .where(and(eq(skillFiles.skillId, skillId), eq(skillFiles.path, "SKILL.md")));
  return md?.content;
}

/**
 * 技能里一个文件的开头（前 `bytes` 个字节）和大小。
 * @returns 没有这条技能或这个文件时是 `undefined`
 */
export async function findFileHead(
  db: Executor,
  skillId: string,
  path: string,
  bytes: number,
): Promise<SkillFileHead | undefined> {
  const [file] = await db
    .select({
      path: skillFiles.path,
      size: skillFiles.size,
      head: sql<Buffer>`substring(${skillFiles.content} from 1 for ${bytes})`,
    })
    .from(skillFiles)
    .where(and(eq(skillFiles.skillId, skillId), eq(skillFiles.path, path)));
  return file;
}

/**
 * 装一条技能（一个事务）：同名同归属的已经有了就覆盖它的说明、大小和全部文件，没有就新建。
 * 先锁住同名同归属的那一行（有的话），两个任务同时装同一个名字时一个接一个来。
 * @returns 是不是覆盖了已有的
 * @throws 两个任务同时新装同一个名字、后插入的违反唯一约束时抛 `AppError("conflict", …)`，整个事务回滚；
 *   这时那一行已经有了，调用方再调一次就是覆盖
 */
export async function installSkill(db: Executor, skill: SkillInstall): Promise<boolean> {
  return db.transaction(async (tx) => {
    const ownerIs = skill.ownerBotId
      ? eq(skills.ownerBotId, skill.ownerBotId)
      : isNull(skills.ownerBotId);
    const [existing] = await tx
      .select({ id: skills.id, revision: skills.revision, version: skills.version })
      .from(skills)
      .where(and(eq(skills.name, skill.name), ownerIs))
      .for("update");
    if (skill.expected !== undefined && skill.expected !== (existing ? versionKey(existing) : null))
      throw new AppError("conflict", "技能已发生变化，请重新查看草案。");
    const meta = {
      revision: skill.revision ?? (existing?.revision ?? 0) + 1,
      version: skill.version ?? randomUUID(),
      description: skill.description,
      size: skill.size,
      updatedBy: skill.updatedBy,
      updatedAt: skill.updatedAt,
    };
    let skillId = existing?.id;
    if (skillId) {
      await tx.update(skills).set(meta).where(eq(skills.id, skillId));
      await tx.delete(skillFiles).where(eq(skillFiles.skillId, skillId));
    } else {
      const [row] = await tx
        .insert(skills)
        .values({ ownerBotId: skill.ownerBotId, name: skill.name, ...meta })
        .returning({ id: skills.id })
        .catch((error: unknown) => {
          if (pgErrorCode(error) === "23505")
            throw new AppError("conflict", `技能 ${skill.name} 刚刚被别的任务装上了，再装一次`);
          throw error;
        });
      // `insert … returning` 插一行就返回一行。
      skillId = row!.id;
    }
    const id = skillId;
    await tx.insert(skillFiles).values(
      skill.files.map((file) => ({
        skillId: id,
        path: file.path,
        size: file.content.length,
        executable: file.executable,
        content: file.content,
      })),
    );
    return existing !== undefined;
  });
}

/**
 * 改一条技能的归属，记下改它的 Bot 和时间。
 * @param change `ownerBotId` 为空是改成团队共享的；`name` 是这条技能的名称，只用在报错里
 * @throws 新归属下刚好有了同名的（唯一约束）时抛 `AppError("conflict", …)`，原因是给模型看的
 */
export async function moveSkill(
  db: Executor,
  id: string,
  change: { name: string; ownerBotId: string | null; updatedBy: string },
): Promise<void> {
  await db
    .update(skills)
    .set({
      ownerBotId: change.ownerBotId,
      updatedBy: change.updatedBy,
      updatedAt: new Date(),
      version: randomUUID(),
      revision: sql`${skills.revision}+1`,
    })
    .where(eq(skills.id, id))
    .catch((error: unknown) => {
      if (pgErrorCode(error) === "23505")
        throw new AppError(
          "conflict",
          `${change.ownerBotId === null ? "团队共享的" : "你自己的"}技能里刚刚有了一条叫 ${change.name} 的，不能改过去`,
        );
      throw error;
    });
}

/** 删掉一条技能，它的文件由外键级联删除。 */
export async function deleteSkill(db: Executor, id: string): Promise<void> {
  await db.delete(skills).where(eq(skills.id, id));
}

/** 版本标识连同技能 id 一起校验，删除后重建的同名技能不能沿用原确认。 */
export function versionKey(row: Pick<SkillRow, "id" | "version">) {
  return row.id + "." + row.version;
}
