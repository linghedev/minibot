/** 设备身份与配对码的数据库查询。设备授权版本在持有设备行锁时更新，账号删除通过外键同时清除配对码和设备。 */
import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { byBytes, type Executor } from "#core/db/client.ts";
import { users } from "#core/db/schema/account.ts";
import { deviceGrants, devicePairs, devices } from "#core/db/schema/devices.ts";

/** 包含仅供身份校验使用的凭证摘要。对外响应需要单独选取字段。 */
export type DeviceRow = typeof devices.$inferSelect;

const now = sql`clock_timestamp()`;
const ownerFields = { id: users.id, name: users.name, email: users.email };

/** 查成员。持锁时串行化该成员签发和消费配对码，直至调用方的事务提交。 */
export async function findOwner(db: Executor, ownerId: string, lock = false) {
  const query = db.select(ownerFields).from(users).where(eq(users.id, ownerId));
  const [owner] = await (lock ? query.for("no key update") : query);
  return owner;
}

/** 清除该成员过期的配对码。调用方持有成员行锁。 */
export async function clearExpiredPairs(db: Executor, ownerId: string): Promise<void> {
  await db
    .delete(devicePairs)
    .where(and(eq(devicePairs.ownerId, ownerId), lte(devicePairs.expiresAt, now)));
}

/** 判断该成员的未消费码是否达到上限。调用方已清除过期码并持有成员行锁。 */
export async function hasPairLimit(db: Executor, ownerId: string, limit: number): Promise<boolean> {
  const rows = await db
    .select({ codeHash: devicePairs.codeHash })
    .from(devicePairs)
    .where(eq(devicePairs.ownerId, ownerId))
    .limit(limit);
  return rows.length === limit;
}

/** 只写入配对码的哈希和有效期。调用方持有成员行锁。 */
export async function insertPair(
  db: Executor,
  pair: typeof devicePairs.$inferInsert,
): Promise<void> {
  await db.insert(devicePairs).values(pair);
}

/** 配对预览读取成员并持锁至事务结束，使连接能在账号被删除前记下原所有者。 */
export async function findPair(db: Executor, codeHash: string) {
  const [pair] = await db
    .select({ owner: ownerFields, expiresAt: devicePairs.expiresAt })
    .from(devicePairs)
    .innerJoin(users, eq(devicePairs.ownerId, users.id))
    .where(and(eq(devicePairs.codeHash, codeHash), gt(devicePairs.expiresAt, now)))
    .for("key share", { of: users });
  return pair;
}

/** 删除有效配对码。设备登记须使用同一事务，失败时回滚，只有一次删除能成功。 */
export async function consumePair(
  db: Executor,
  ownerId: string,
  codeHash: string,
): Promise<boolean> {
  const [pair] = await db
    .delete(devicePairs)
    .where(
      and(
        eq(devicePairs.ownerId, ownerId),
        eq(devicePairs.codeHash, codeHash),
        gt(devicePairs.expiresAt, now),
      ),
    )
    .returning({ codeHash: devicePairs.codeHash });
  return pair !== undefined;
}

/** 插入新设备。已占用的 ID 返回 undefined，包括已撤销的身份。 */
export async function insertDevice(
  db: Executor,
  device: typeof devices.$inferInsert,
): Promise<DeviceRow | undefined> {
  const [row] = await db.insert(devices).values(device).onConflictDoNothing().returning();
  return row;
}

/** 通过行锁串行化策略变更与认证。管理请求只锁自己的设备。 */
export async function lockDevice(
  db: Executor,
  deviceId: string,
  ownerId?: string,
): Promise<DeviceRow | undefined> {
  const [row] = await db
    .select()
    .from(devices)
    .where(
      and(
        eq(devices.id, deviceId),
        ownerId === undefined ? undefined : eq(devices.ownerId, ownerId),
      ),
    )
    .for("update");
  return row;
}

type DeviceChanges = Partial<
  Pick<
    DeviceRow,
    "name" | "os" | "policy" | "enabled" | "shared" | "paused" | "version" | "revokedAt"
  >
>;

/** 修改调用方已加锁的设备，返回写入后的行。 */
export async function saveDevice(
  db: Executor,
  id: string,
  changes: DeviceChanges,
): Promise<DeviceRow> {
  const [row] = await db.update(devices).set(changes).where(eq(devices.id, id)).returning();
  if (!row) throw new Error("设备行已不存在");
  return row;
}

/** 用成员表确认调用者仍在团队里后，只返回自己的设备和团队共享设备。 */
export function listVisibleDevices(db: Executor, memberId: string): Promise<DeviceRow[]> {
  return db
    .select({ device: devices })
    .from(devices)
    .innerJoin(users, eq(users.id, memberId))
    .where(
      and(isNull(devices.revokedAt), or(eq(devices.ownerId, users.id), eq(devices.shared, true))),
    )
    .orderBy(devices.createdAt, byBytes(devices.id))
    .then((rows) => rows.map(({ device }) => device));
}

/** 团队中的其他成员可以生成密码重置链接。持有链接不足以继承本机配对或别人授予原成员的权限。 */
export async function disarmResetAccount(tx: Executor, memberId: string) {
  await tx.delete(devicePairs).where(eq(devicePairs.ownerId, memberId));
  await tx
    .update(devices)
    .set({ revokedAt: new Date(), version: sql`${devices.version} + 1` })
    .where(and(eq(devices.ownerId, memberId), isNull(devices.revokedAt)));
  await tx
    .update(deviceGrants)
    .set({ revokedAt: new Date() })
    .where(and(eq(deviceGrants.memberId, memberId), isNull(deviceGrants.revokedAt)));
}
