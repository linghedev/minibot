/**
 * 保留工作环境的旧管理接口，只处理承载 Bot 的机器。新机器加入时由握手鉴权写进 `machines` 表
 * （`machine-auth.service.ts`），之后 runner 每次连上由 `persist.service.ts` 更新。
 *
 * - `online` 和 `running` 来自 hub（内存里的连接和任务），不来自数据库；`lastRun` 来自 `runs` 表（按任务记下的 `machine_id`，
 *   Bot 换过机器也不会算错），机器离线时还没结束的显示成失联。
 * - 移除一台还连着的机器：先让 hub 用 `REJECT_CODE` 断开它（runner 收到后退出、不重连，原因写在它的日志里），
 *   它上面执行中的任务随之标成失败；等这些任务的回复存完，再删数据库里的行，它的机器凭证随行作废，那个 runner 再连会被拒绝。
 * - 移除远端环境不删 Bot。旧设备授权失效，原 Bot 待确认，对话、记忆、例行任务等都保留。
 * - 主机不能移除（PRD D-8）：server 会一直把主机 runner 拉起来，移除了也会马上回来。
 */
import { REJECT_REASON } from "@minibot/protocol";
import type { Machine, RenameMachineBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { revokeDestinations } from "#features/devices/operations.repository.ts";
import { presentMachine } from "./machines.presenter.ts";
import {
  deleteMachine,
  findMachine,
  hasBots,
  lastRuns,
  listMachines,
  lockMachineForRemoval,
  renameMachine,
} from "./machines.repository.ts";
import type { PersistService } from "./persist.service.ts";

/** 机器这一层要用的东西。最后一项是对话那边的 `runs.settled`，由 `app.ts` 交进来。 */
export type MachinesServiceDeps = {
  db: Db;
  /** 机器是否在线、上面执行中的任务、断开机器。 */
  hub: Hub;
  /** 往网页发 `changed` 事件。 */
  events: Events;
  /** runner 上报内容的落库：移除机器前等它排空。 */
  persist: PersistService;
  /** 等被停掉的任务把回复存完（`runs.settled`）。 */
  settled: () => Promise<void>;
  /** 移除和接收新任务、主动更换环境互斥。 */
  exclusive<T>(work: () => Promise<T>): Promise<T>;
};

/** 机器这一层，见 `createMachinesService`。 */
export type MachinesService = ReturnType<typeof createMachinesService>;

/** 创建机器这一层。一个 server 进程只建一个（`app.ts`）。 */
export function createMachinesService(deps: MachinesServiceDeps) {
  const { db, hub, events, persist } = deps;

  async function list(): Promise<Machine[]> {
    const rows = await listMachines(db);
    const catalogs = new Map(hub.machines().map((hello) => [hello.machineId, hello.pi]));
    const last = new Map((await lastRuns(db)).map((run) => [run.machineId, run]));
    const running = new Map<string, number>();
    for (const job of hub.running())
      running.set(job.machineId, (running.get(job.machineId) ?? 0) + 1);
    return rows.map((row) =>
      presentMachine(row, {
        online: hub.isOnline(row.id),
        pi: catalogs.get(row.id),
        running: running.get(row.id) ?? 0,
        lastRun: last.get(row.id),
      }),
    );
  }

  return {
    /** 全部机器：主机排第一，其余按加入的先后。 */
    list,

    /**
     * 给一台机器改名，发 `changed: machines`。主机也可以改名；runner 重连时报的名字不会盖回去。
     * @returns 改完名的机器
     * @throws 没有这台机器时 `not-found`（改完名、重新读出来之前被别人移除了也是）
     */
    async rename(id: string, body: RenameMachineBody): Promise<Machine> {
      if (!(await renameMachine(db, id, body.name)))
        throw new AppError("not-found", "没有这台机器");
      events.publish({ type: "changed", resource: "machines" });
      const machine = (await list()).find((m) => m.id === id);
      // 改完名到重新读出来之间，这台机器被别人移除了。
      if (!machine) throw new AppError("not-found", "没有这台机器");
      return machine;
    },

    /**
     * 移除一台机器（见本文件开头）。发 `changed: machines`；上面有 Bot 时还发 `changed: bots`。
     * @throws 没有这台机器时 `not-found`；是主机时 `conflict`
     */
    async remove(id: string): Promise<void> {
      return deps.exclusive(async () => {
        const machine = await findMachine(db, id);
        if (!machine) throw new AppError("not-found", "没有这台机器");
        if (machine.isHost) throw new AppError("conflict", "主机是 server 自己这台机器，不能移除");

        hub.kick(id, REJECT_REASON.removed);
        // 这台机器的 `hello` 可能刚收到、还排在落库的队列里：等它写完再删，否则删掉之后又被写回来。
        await persist.settled();
        // 刚被标成失败的任务先把回复存下来：Bot 在群聊里说过的话删机器之后还留着。
        await deps.settled();
        const owned = await db.transaction(async (tx) => {
          await lockMachineForRemoval(tx, id);
          const affected = await hasBots(tx, id);
          await deleteMachine(tx, id);
          await revokeDestinations(tx, { machineId: id });
          return affected;
        });
        // 上面等待的时候它可能又用凭证连上了（握手鉴权读到的行还在）：行已经删掉，再断开一次，之后它的凭证不会再被接受。
        hub.kick(id, REJECT_REASON.removed);
        events.publish({ type: "changed", resource: "machines" });
        if (owned) events.publish({ type: "changed", resource: "bots" });
      });
    },
  };
}
