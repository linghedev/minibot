/** 团队成员共享片段，每次成功写入后通知所有在线成员。 */
import type { CreateSnippetBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { AppError } from "#core/errors.ts";
import { listSnippets, addSnippet, editSnippet, removeSnippet } from "./snippets.repository.ts";
import { presentSnippet } from "./snippets.presenter.ts";

/** 修改和删除不存在的片段时不广播。 */
export function createSnippetsService({ db, events }: { db: Db; events: Events }) {
  function changed(count = 1) {
    if (!count) throw new AppError("not-found", "代码片段已不存在");
    events.publish({ type: "changed", resource: "snippets" });
  }
  return {
    async list() {
      return (await listSnippets(db)).map(presentSnippet);
    },
    async create(body: CreateSnippetBody) {
      await addSnippet(db, body);
      changed();
    },
    async update(id: string, body: Omit<CreateSnippetBody, "messageId">) {
      changed(await editSnippet(db, id, body));
    },
    async remove(id: string) {
      changed(await removeSnippet(db, id));
    },
  };
}
/** 登录后的片段接口使用。 */
export type SnippetsService = ReturnType<typeof createSnippetsService>;
