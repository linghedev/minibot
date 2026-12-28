/** 团队成员共同评估需求，写入提交后通知其他页面。 */
import type { CreateRequest, UpdateRequest } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { presentRequest } from "./requests.presenter.ts";
import { insertRequest, readRequests, saveRequest } from "./requests.repository.ts";

async function detail(db: Executor, id: string) {
  const [row] = await readRequests(db, id);
  if (!row) throw new AppError("not-found", "没有这条需求");
  return presentRequest(row);
}

/** 只有采纳后才能安排后续动作，之前的决定在切换状态后仍可回看。 */
export function createRequestsService(db: Db, events: Events) {
  async function write(change: (tx: Executor) => Promise<string>) {
    const result = await db.transaction(async (tx) => detail(tx, await change(tx)));
    events.publish({ type: "changed", resource: "requests" });
    return result;
  }
  return {
    list: async () => (await readRequests(db)).map(presentRequest),
    create: (body: CreateRequest) => write((tx) => insertRequest(tx, body)),
    update: (id: string, body: UpdateRequest) =>
      write(async (tx) => {
        const previous = await detail(tx, id);
        const changes = {
          ...body,
          followUp: body.status === "已采纳" ? body.followUp : previous.followUp,
          reason: body.status === "不做" ? body.reason : previous.reason,
        };
        if (!(await saveRequest(tx, id, changes)))
          throw new AppError("conflict", "需求已更新，请重新打开后再保存");
        return id;
      }),
  };
}
