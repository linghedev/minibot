/**
 * 对话技能草案的身份核对、版本锁和文件回滚。先锁草案再锁技能；后者原本不存在时，
 * 安装仍通过唯一约束和预期版本拦住两个并发的新建。
 */
import { and, eq, isNull, isNotNull } from "drizzle-orm";
import type { Db, Executor } from "#core/db/client.ts";
import { runs, skills, skillDrafts, imInputs } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource } from "#core/hub/hub.ts";
import type { DraftDecision } from "@minibot/protocol/api";
import { installSkill, listBundleFiles, versionKey, deleteSkill } from "./skills.repository.ts";

type Draft = typeof skillDrafts.$inferSelect;

/** 只接受成员从网页发起的任务，创建时绑定真实发起人，不能由工具指定。 */
export async function addDraft(
  db: Db,
  source: CallSource,
  body: Pick<Draft, "callId" | "name" | "description" | "content">,
) {
  return db.transaction(async (tx) => {
    const [task] = await tx
      .select({ origin: runs.origin })
      .from(runs)
      .where(
        and(
          eq(runs.id, source.jobId),
          eq(runs.botId, source.botId),
          eq(runs.sessionId, source.sessionId),
          eq(runs.status, "running"),
        ),
      )
      .for("update");
    const [external] = await tx
      .select({ message: imInputs.messageId })
      .from(imInputs)
      .where(and(eq(imInputs.runId, source.jobId), isNotNull(imInputs.placeId)))
      .limit(1);
    if (task?.origin?.kind !== "member" || external)
      throw new AppError("conflict", "请由成员在网页对话里发起技能草案。");
    const [draft] = await tx
      .insert(skillDrafts)
      .values({ ...body, botId: source.botId, runId: source.jobId, memberId: task.origin.memberId })
      .onConflictDoNothing()
      .returning();
    if (!draft) throw new AppError("conflict", "这一步已有一份技能草案，请查看原消息。");
    return draft;
  });
}

/** 草案只对发起成员可见，提交决定的事务同时取得行锁。 */
export async function findDraft(db: Executor, id: string, memberId: string, lock = false) {
  const query = db
    .select()
    .from(skillDrafts)
    .where(and(eq(skillDrafts.id, id), eq(skillDrafts.memberId, memberId)));
  const [draft] = await (lock ? query.for("update") : query);
  if (!draft) throw new AppError("not-found", "没有可供你确认的技能草案。");
  return draft;
}

/** 保存、放弃和撤销均按当前状态执行一次。撤销只恢复这次替换前的文件，不影响后续变更。 */
export async function decideDraft(db: Db, id: string, memberId: string, decision: DraftDecision) {
  await db.transaction(async (tx) => {
    const draft = await findDraft(tx, id, memberId, true);
    if (decision.action === "undo" ? draft.state !== "saved" : draft.state !== "pending")
      throw new AppError("conflict", "这份草案已处理，请查看最新状态。");
    const decidedAt = new Date();
    const key = eq(skillDrafts.id, id);
    if (decision.action === "discard") {
      await tx.update(skillDrafts).set({ state: "discarded", decidedAt }).where(key);
      return;
    }
    const owner = decision.action === "save" ? decision.owner : draft.owner;
    const ownerBotId = owner === "bot" ? draft.botId : null;
    const [existing] = await tx
      .select()
      .from(skills)
      .where(
        and(
          eq(skills.name, draft.name),
          ownerBotId === null ? isNull(skills.ownerBotId) : eq(skills.ownerBotId, ownerBotId),
        ),
      )
      .for("update");
    const base = { ownerBotId, name: draft.name, updatedBy: draft.botId, updatedAt: decidedAt };
    if (decision.action === "undo") {
      if (!existing || existing.version !== id)
        throw new AppError("conflict", "技能已被其他操作修改，不能撤销这个版本。");
      if (!draft.previous) await deleteSkill(tx, existing.id);
      else {
        const previous = draft.previous;
        const files = previous.files.map((file) => ({
          path: file.path,
          executable: file.executable,
          content: Buffer.from(file.data, "base64"),
        }));
        await installSkill(tx, {
          ...base,
          description: previous.description,
          version: previous.version,
          revision: previous.revision,
          files,
          size: files.reduce((n, f) => n + f.content.length, 0),
          expected: versionKey(existing),
        });
      }
      await tx.update(skillDrafts).set({ state: "undone", decidedAt, previous: null }).where(key);
      return;
    }
    if ((existing ? versionKey(existing) : null) !== decision.expected)
      throw new AppError("conflict", "同名技能已发生变化，请核对最新版本后再保存。");
    const previous = existing
      ? {
          description: existing.description,
          version: existing.version,
          revision: existing.revision,
          files: (await listBundleFiles(tx, existing.id)).map((file) => ({
            path: file.path,
            executable: file.executable,
            data: file.content.toString("base64"),
          })),
        }
      : null;
    const content = Buffer.from(draft.content, "utf8");
    const revision = (existing?.revision ?? 0) + 1;
    await installSkill(tx, {
      ...base,
      version: id,
      revision,
      description: draft.description,
      size: content.length,
      files: [{ path: "SKILL.md", content, executable: false }],
      expected: decision.expected,
    });
    await tx
      .update(skillDrafts)
      .set({ state: "saved", decidedAt, owner, previous, revision })
      .where(key);
  });
}
