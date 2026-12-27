/**
 * 设备所有者授权具体的接收方和读取范围。定时、手动和外部触发分别校验。
 * 授权表保留失效记录供本人核对。团队只能看到例行任务的授权状态，个人设备不公开名称。
 */
import type { DeviceGrant, DeviceGrantBody, Routine } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { checkDestination } from "./access.service.ts";
import { lockDevice, type DeviceRow } from "./identity.repository.ts";
import {
  activeDevice,
  issueGrant,
  listRules,
  lockGrantDestination,
  routineAttempts,
  routineUses,
  withdrawGrant,
  type GrantRow,
} from "./operations.repository.ts";

const missing = () => new AppError("not-found", "没有这台设备或授权");
const grantDuration = 30 * 24 * 60 * 60 * 1000;
type Summary = NonNullable<Routine["devices"]>[number];

function owned(row: DeviceRow | undefined, memberId: string) {
  if (!row || row.revokedAt || row.ownerId !== memberId) throw missing();
  return row;
}

function present(row: GrantRow, active: boolean): DeviceGrant {
  return { ...row.body, id: row.id, deviceId: row.deviceId, active };
}

/** 设备操作和网页共用同一份策略。撤销的事务完成后立即取消尚在进行的操作。 */
export function createDeviceGrants(
  db: Db,
  events: Events,
  online: (id: string) => boolean,
  revoke: (id: string) => void,
) {
  function changed(memberId: string, row: GrantRow) {
    events.publishToMember(memberId, { type: "changed", resource: "devices" });
    if (row.routineId) events.publish({ type: "changed", resource: "routines", botId: row.botId });
  }

  async function valid(device: DeviceRow | undefined, row: GrantRow) {
    return (
      !!device &&
      !row.revokedAt &&
      row.expiresAt.getTime() > Date.now() &&
      (await checkDestination(db, device, row.body)) === row.machineId
    );
  }

  return {
    async list(memberId: string, deviceId: string) {
      const device = owned(await activeDevice(db, deviceId), memberId);
      return Promise.all(
        (await listRules(db, { deviceId })).map(async (row) =>
          present(row, await valid(device, row)),
        ),
      );
    },
    async issue(memberId: string, deviceId: string, body: DeviceGrantBody) {
      const row = await db.transaction(async (tx) => {
        const device = owned(await lockDevice(tx, deviceId, memberId), memberId);
        if (body.expiresAt > Date.now() + grantDuration)
          throw new AppError("invalid", "授权有效期不能超过 30 天");
        await lockGrantDestination(tx, body.botId, body.chatId);
        const machineId = await checkDestination(tx, device, body);
        if (!machineId)
          throw new AppError(
            "conflict",
            "设备策略、接收方、有效期或例行任务不匹配，请刷新后重新确认",
          );
        return issueGrant(tx, {
          deviceId,
          botId: body.botId,
          chatId: body.chatId,
          machineId,
          body,
          ...(body.kind === "routine"
            ? { routineId: body.routineId }
            : { memberId: body.memberId }),
          expiresAt: new Date(body.expiresAt),
        });
      });
      changed(memberId, row);
      return present(row, true);
    },
    async withdraw(memberId: string, deviceId: string, id: string) {
      const row = await db.transaction(async (tx) => {
        owned(await lockDevice(tx, deviceId, memberId), memberId);
        const found = await withdrawGrant(tx, deviceId, id);
        if (!found) throw missing();
        return found;
      });
      revoke(row.id);
      changed(memberId, row);
    },
    async refreshDevice(deviceId: string) {
      const rules = await listRules(db, { deviceId });
      for (const botId of new Set(rules.filter((row) => row.routineId).map((row) => row.botId)))
        events.publish({ type: "changed", resource: "routines", botId });
    },
    async summarize(botId: string, routines: Routine[]) {
      if (!routines.length) return;
      const [rules, attempts, uses] = await Promise.all([
        listRules(db, { botId }),
        routineAttempts(db, botId),
        routineUses(db, botId),
      ]);
      const byId = new Map(routines.map((item) => [item.id, item]));
      const states = new Map<string, Map<string, Summary>>();
      function mark(routineId: string, deviceId: string, state: Summary) {
        const map = states.get(routineId) ?? new Map<string, Summary>();
        const key = state.via + "/" + deviceId;
        const current = map.get(key);
        if (
          !current ||
          state.status === "unknown" ||
          (current.status === "missing" && state.status !== "missing")
        )
          map.set(key, state);
        states.set(routineId, map);
      }
      for (const row of rules) {
        const { body } = row;
        if (body.kind !== "routine" || !byId.has(body.routineId)) continue;
        const device = await activeDevice(db, row.deviceId);
        const active = await valid(device, row);
        mark(body.routineId, row.deviceId, {
          via: body.via,
          ...(device?.shared && { name: device.name }),
          status: !active ? "missing" : online(row.deviceId) ? "authorized" : "offline",
        });
      }
      for (const attempt of attempts) {
        if (!attempt.routineId || !attempt.via) continue;
        if (attempt.status === "unknown" || attempt.status === "denied")
          mark(attempt.routineId, attempt.deviceId, {
            via: attempt.via,
            status: attempt.status === "unknown" ? "unknown" : "missing",
          });
      }
      for (const { origin } of uses) {
        if (origin?.kind !== "routine" || origin.revision !== byId.get(origin.routineId)?.revision)
          continue;
        if (
          ![...(states.get(origin.routineId)?.values() ?? [])].some(
            (item) => item.via === origin.via,
          )
        )
          mark(origin.routineId, "", { via: origin.via, status: "missing" });
      }
      for (const [id, values] of states) {
        const routine = byId.get(id);
        if (routine) routine.devices = [...values.values()];
      }
    },
  };
}
