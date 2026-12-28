/** 公开填写和团队管理共用同一份题目。提交与关闭在数据库中按顺序生效。 */
import { answersSchema, type Intake, type IntakeResults } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import * as repo from "./intake.repository.ts";

/** 只向管理路由提供带回答的详情。 */
export function createIntakeService(db: Db) {
  return {
    list: () => repo.listForms(db),
    publish: (body: Intake) => repo.publish(db, body),
    read: (id: string) => repo.readForm(db, id),
    close: (id: string) => repo.closeForm(db, id),
    async results(id: string): Promise<IntakeResults> {
      const form = await repo.readForm(db, id);
      const rows = await repo.readEntries(db, id);
      return {
        ...form,
        entries: rows.map(({ id: entryId, createdAt, answers }) => ({
          id: entryId,
          createdAt: createdAt.getTime(),
          answers,
        })),
      };
    },
    async submit(id: string, body: { answers: string[][] }) {
      await db.transaction(async (tx) => {
        const form = await repo.readForm(tx, id, true);
        if (form.closed) throw new AppError("gone", "表单已关闭，无法提交");
        const result = answersSchema(form).safeParse(body);
        if (!result.success) throw new AppError("invalid", result.error.issues[0]!.message);
        await repo.saveEntry(tx, id, result.data.answers);
      });
    },
  };
}
