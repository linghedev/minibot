/**
 * 单团队配置只记录站点和浏览器分区标识。读取时重新核对两者，配置异常就回到连接页，
 * 不猜测上次的团队。浏览器数据由主进程另行管理。
 */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { normalizeOrigin } from "./team.ts";

const fileName = "team.json";
const profileSchema = z.strictObject({
  origin: z.string().refine((value) => normalizeOrigin(value) === value),
  id: z.uuidv4().lowercase(),
});

/** 站点是 HTTPS 根地址，分区标识只在这个团队的登录周期内复用。 */
export type Profile = z.infer<typeof profileSchema>;

/** 每次建立新配置都分配独立分区，包括重新添加曾经使用过的团队。 */
export function newProfile(origin: string): Profile {
  const site = normalizeOrigin(origin);
  if (!site) throw new Error("请填写团队的 HTTPS 根地址。");
  return { origin: site, id: randomUUID() };
}

/** 只有文件不存在才返回 undefined。文件异常时抛错，用户可重新连接以覆盖旧配置。 */
export async function readProfile(directory: string): Promise<Profile | undefined> {
  try {
    const file = await open(
      join(directory, fileName),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!file) return undefined;
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.size > 4096 ||
        stat.nlink !== 1 ||
        (process.getuid && stat.uid !== process.getuid()) ||
        (stat.mode & 0o022) !== 0
      )
        throw new Error("团队配置文件不安全。");
      return profileSchema.parse(JSON.parse(await file.readFile("utf8")));
    } finally {
      await file.close();
    }
  } catch {
    throw new Error("无法读取已保存的团队，请重新填写团队地址。");
  }
}

/** 写入前校验全部字段，临时文件同步到磁盘后才替换旧配置。 */
export async function writeProfile(directory: string, profile: Profile): Promise<void> {
  const target = join(directory, fileName);
  const temp = target + "." + randomUUID() + ".tmp";
  try {
    const data = profileSchema.parse(profile);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = await open(temp, "wx", 0o600);
    try {
      try {
        await file.writeFile(JSON.stringify(data));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  } catch {
    throw new Error("无法保存团队地址，请检查磁盘空间和文件权限。");
  }
}

/** 移除本机站点配置，文件已不存在视为成功。调用方负责清除对应分区。 */
export async function removeProfile(directory: string): Promise<void> {
  try {
    await rm(join(directory, fileName), { force: true });
  } catch {
    throw new Error("无法移除团队配置，请检查文件权限后重试。");
  }
}
