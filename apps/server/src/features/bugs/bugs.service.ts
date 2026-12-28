/** 全团队共用缺陷列表，写入成功后通知在线成员刷新。 */
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { listBugs, saveBug } from "./bugs.repository.ts";
import { presentBug } from "./bugs.presenter.ts";

/** 失败的写入不广播。 */
export function createBugService(db: Db, events: Events) {
  return {
    list: async () => (await listBugs(db)).map(presentBug),
    async save(change: Parameters<typeof saveBug>[1]) {
      await saveBug(db, change);
      events.publish({ type: "changed", resource: "bugs" });
    },
  };
}
