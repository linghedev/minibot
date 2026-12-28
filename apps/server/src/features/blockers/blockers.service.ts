/** 阻塞由全团队共同维护，每次写入成功后通知所有在线成员。 */
import type { CreateBlocker } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import { presentBlocker } from "./blockers.presenter.ts";
import { addBlocker, listBlockers, resolveBlocker } from "./blockers.repository.ts";

/** 列表包含已解除的记录，供成员回查结果。 */
export function createBlockersService({ db, events }: { db: Db; events: Events }) {
  const changed = () => events.publish({ type: "changed", resource: "blockers" });
  return {
    async list() {
      return (await listBlockers(db)).map(presentBlocker);
    },
    async create(body: CreateBlocker) {
      await addBlocker(db, body);
      changed();
    },
    async resolve(id: string, result?: string) {
      await resolveBlocker(db, id, result || null);
      changed();
    },
  };
}
