/**
 * 主机 Bot（PRD D-4、D-8）：首次访问完成初始化时，自动在主机那台机器上建一个叫「团队助手」的 Bot，只建这一次。
 * 建过之后它就是普通 Bot，可以改名、删除，删了不会再建：是否建过记在 `settings.host_bot_created`。
 *
 * 要同时满足两个条件才建：已经有第一个账号，主机 runner 已经连上过（`machines` 表里有主机）。哪个先发生不一定，
 * 所以两处各调用一次 `ensure`：建第一个账号之后（`features/account/account.service.ts`），主机的 `hello` 落库之后
 * （`features/machines/persist.service.ts`）。
 */
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import {
  findHostMachineId,
  hasMember,
  insertBot,
  insertBotChat,
  lockHostBotCreated,
  lowercaseBotNames,
  markHostBotCreated,
} from "./bots.repository.ts";

const HOST_BOT_NAME = "团队助手";

/** 主机 Bot 这一层，见 `createHostBotService`。 */
export type HostBotService = ReturnType<typeof createHostBotService>;

/**
 * 创建主机 Bot 这一层。一个 server 进程只建一个（`app.ts`）。
 * @param deps `events` 用来在建好之后发 `changed: bots` 和 `changed: chats`
 */
export function createHostBotService({ db, events }: { db: Db; events: Events }) {
  return {
    /**
     * 条件满足而且还没建过时，建主机 Bot 和它自己的对话，建了就发 `changed: bots` 和 `changed: chats`。
     * 可以重复调用、同时调用：整个过程在一个事务里，先锁住 `settings` 那一行，后到的调用等前一个结束后看到「已经建过」，所以不会建出两个。
     * @returns 这一次调用是否建了 Bot。条件还不满足、已经建过、`settings` 那一行还没有时返回 `false`
     * @throws 数据库出错时抛出，这时什么都没建，下次调用会再试
     */
    async ensure(): Promise<boolean> {
      const created = await db.transaction(async (tx) => {
        if ((await lockHostBotCreated(tx)) !== false) return false;
        if (!(await hasMember(tx))) return false;
        const hostId = await findHostMachineId(tx);
        if (hostId === undefined) return false;

        // 「团队助手」这个名字可能已经被成员建的 Bot 占了（账号先建好、主机 runner 过了很久才第一次连上），这时在后面加序号。
        const names = await lowercaseBotNames(tx);
        let name = HOST_BOT_NAME;
        for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `${HOST_BOT_NAME} ${n}`;

        const botId = await insertBot(tx, {
          name,
          machineId: hostId,
          workspaceAssignment: "assigned",
        });
        await insertBotChat(tx, botId);
        await markHostBotCreated(tx);
        return true;
      });
      if (created) {
        events.publish({ type: "changed", resource: "bots" });
        events.publish({ type: "changed", resource: "chats" });
      }
      return created;
    },
  };
}
