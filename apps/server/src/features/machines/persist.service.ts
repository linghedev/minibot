/**
 * 把 runner 报上来的事写进数据库，并通知网页：机器连上和断开（`machines` 表）、任务结束时带回的 Bot 记忆（主本在 server，D1）。
 * 返回的回调直接填进 `createHub` 的 `HubOptions`（`app.ts`）；任务（`runs`）和消息的落库不在这里。
 *
 * 回调都立即返回，真正的写库排进一条队列，按 runner 消息到达的先后一条一条执行：这样「连上」一定先于它之后的「断开」写完，
 * hub 处理 runner 的消息也不用等数据库。某一条失败时只打印，不影响后面的，也不会让进程退出。
 *
 * 机器表里的行由握手鉴权（`machine-auth.service.ts`）在新机器加入时插入，这里只更新已有的行：机器在连上之后被移除了，就不再写回来。
 */
import type { Hello } from "@minibot/protocol";
import type { Db } from "#core/db/client.ts";
import type { Events } from "#core/ws/events.ts";
import type { HostBotService } from "#features/bots/host-bot.service.ts";
import { presentPresence } from "./machines.presenter.ts";
import {
  findMachine,
  type MachineFacts,
  saveBotMemory,
  saveJobBotMemory,
  updateMachine,
} from "./machines.repository.ts";

/** runner 上报内容的落库，见 `createPersistService`。 */
export type PersistService = ReturnType<typeof createPersistService>;

/**
 * 创建落库的回调。一个 server 进程只建一个（`app.ts`）。
 * @param deps `events` 用来在写完之后往网页发 `machine` 和 `changed` 事件；`hostBot` 用来在主机的 `hello` 落库之后检查要不要建主机 Bot
 */
export function createPersistService(deps: { db: Db; events: Events; hostBot: HostBotService }) {
  const { db, events, hostBot } = deps;
  let tail: Promise<void> = Promise.resolve();
  const enqueue = (what: string, work: () => Promise<void>) => {
    tail = tail.then(work).catch((error: unknown) => console.error(`${what}失败：`, error));
  };

  async function saveHello(hello: Hello, at: Date) {
    const id = hello.machineId;
    const facts: MachineFacts = {
      os: hello.os,
      arch: hello.arch,
      runnerVersion: hello.version,
      lastSeenAt: at,
    };
    const listChanged = await db.transaction(async (tx) => {
      const known = await findMachine(tx, id);
      if (!known) return undefined;
      await updateMachine(tx, id, facts);
      return !(
        known.os === facts.os &&
        known.arch === facts.arch &&
        known.runnerVersion === facts.runnerVersion
      );
    });
    // 这台机器在握手之后、写库之前被移除了：不再写回来，也不通知上线。
    if (listChanged === undefined) return;
    if (listChanged) events.publish({ type: "changed", resource: "machines" });
    events.publish(presentPresence(id, true, at));
  }

  return {
    /**
     * 填给 `HubOptions.onConnect`：更新这台机器报上来的系统、版本和在线时间，发 `machine` 上线事件；是主机时顺带检查要不要建主机 Bot。
     * `hello.host` 要是握手鉴权核对过的（hub 交出来的就是）。
     */
    connected(hello: Hello): void {
      const at = new Date();
      enqueue(`登记机器 ${hello.machineId} `, () => saveHello(hello, at));
      if (!hello.host) return;
      enqueue("建主机 Bot ", async () => {
        await hostBot.ensure();
      });
    },

    /** 填给 `HubOptions.onDisconnect`：更新最后在线时间，发 `machine` 下线事件。机器已经被移除时什么都不做。 */
    disconnected(machineId: string): void {
      const at = new Date();
      enqueue(`记录机器 ${machineId} 断开`, async () => {
        if (await updateMachine(db, machineId, { lastSeenAt: at }))
          events.publish(presentPresence(machineId, false, at));
      });
    },

    /** 填给 `HubOptions.onMemory`：保存 Bot 记忆全文和改动时间，发 `changed: bots`。Bot 已经被删除时什么都不做。 */
    memory(botId: string, memory: string): void {
      const at = new Date();
      enqueue(`保存 Bot ${botId} 的记忆`, async () => {
        if (await saveBotMemory(db, botId, memory, at))
          events.publish({ type: "changed", resource: "bots" });
      });
    },

    /**
     * 填给 `HubOptions.onLateMemory`：按任务 id 找到它的 Bot，保存带回的记忆，同 `memory`。
     * 任务或 Bot 已经被删除、任务不是在 `machineId` 这台机器上执行的时候什么都不做。
     */
    lateMemory(jobId: string, memory: string, machineId: string): void {
      const at = new Date();
      enqueue(`保存任务 ${jobId} 带回的 Bot 记忆`, async () => {
        if (await saveJobBotMemory(db, jobId, machineId, memory, at))
          events.publish({ type: "changed", resource: "bots" });
      });
    },

    /**
     * 等到调用这一刻已经排进队列的写库都执行完。移除机器前用它，免得删掉之后又被排在前面的「连上」写回来；测试里用它等落库完成。
     * 不会失败：队列里某一条出错只打印。
     */
    settled: (): Promise<void> => tail,
  };
}
