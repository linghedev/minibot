/**
 * 构建 CLI、独立 Runner 和桌面设备进程时，把本次 macOS 组件的版本、签名身份和两个摘要一起编入程序。
 * 空构建显式编入 null，发布物不从当前目录、下载地址或安装记录获取信任依据。
 */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pkg from "#package.json" with { type: "json" };
import { ComponentError } from "./component-store.ts";

/** teamId 为空时只接受 CLI 显式指定或桌面包随附的匹配归档。 */
export type ComputerRelease = {
  version: string;
  repository: string;
  platform: "darwin";
  arch: "arm64";
  sha256: string;
  executableSha256: string;
  teamId: string | null;
};

const digest = /^[a-f0-9]{64}$/;
declare const MINIBOT_BUNDLED_COMPUTER: ComputerRelease | null;
declare const MINIBOT_DESKTOP_LOCAL_COMPUTER: boolean;

/** 开发时和打包后，归档都与设备进程所在的 app 或 app.asar 同级。 */
export const desktopComputerZip = "minibot-computer-use-darwin-arm64.zip";

/** 桌面构建可以省略电脑操作。随签名包启用电脑操作时必须使用正式清单，绝不附带本地归档。 */
export function desktopComputerBytes(
  release: ComputerRelease | null,
  signed: boolean,
  source: URL,
) {
  if (!release || release.teamId) return;
  if (signed)
    throw new Error(
      "签名桌面包需要含 Apple Team ID 的正式 computer 发布清单。请先构建或下载正式组件清单。",
    );
  let bytes: Buffer;
  try {
    const stat = lstatSync(source);
    if (!stat.isFile() || !stat.size || stat.size > 64 * 1024 * 1024) throw new Error("归档无效");
    bytes = readFileSync(source);
  } catch (error) {
    throw new Error(
      "缺少可用的本地 computer 归档。请依次运行 pnpm build:computer 和 pnpm build:desktop。",
      { cause: error },
    );
  }
  if (createHash("sha256").update(bytes).digest("hex") !== release.sha256)
    throw new Error(
      "本地 computer 归档与本次清单的 SHA256 不一致。请依次运行 pnpm build:computer 和 pnpm build:desktop。",
    );
  return bytes;
}

/** 桌面端确认安装后调用。正式组件由安装器下载，开发组件只读随包归档。未附带清单时说明重新构建步骤。 */
export function desktopComputerArchive(): string | undefined {
  if (typeof MINIBOT_BUNDLED_COMPUTER === "undefined" || !MINIBOT_BUNDLED_COMPUTER)
    throw new ComponentError(
      "当前桌面包缺少 computer 组件清单。请安装含该组件的桌面包，或依次运行 pnpm build:computer 和 pnpm build:desktop。",
    );
  if (MINIBOT_BUNDLED_COMPUTER.teamId) return;
  if (typeof MINIBOT_DESKTOP_LOCAL_COMPUTER === "undefined" || !MINIBOT_DESKTOP_LOCAL_COMPUTER)
    throw new ComponentError("当前桌面包未包含本地 computer 开发归档。请重新构建桌面包。");
  const file = fileURLToPath(new URL("../" + desktopComputerZip, import.meta.url));
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile())
    throw new ComponentError("当前桌面包的 computer 开发归档缺失或损坏。请重新构建桌面包。");
  return file;
}

/** 仅供源码入口和打包工具读取。缺少清单时普通构建照常进行，残缺或跨版本的清单会阻止打包。 */
export function loadComputerRelease(
  source = new URL("../../dist/computer-release.json", import.meta.url),
): ComputerRelease | null {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(source, "utf8")) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("无法读取电脑操作组件清单。请重新运行 pnpm build:computer。", { cause: error });
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const { version, repository, platform, arch, sha256, executableSha256, teamId } =
      data as Record<string, unknown>;
    if (
      version === pkg.version &&
      typeof repository === "string" &&
      /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) &&
      !/^\.{1,2}$/.test(repository.split("/")[1] ?? "") &&
      platform === "darwin" &&
      arch === "arm64" &&
      typeof sha256 === "string" &&
      digest.test(sha256) &&
      typeof executableSha256 === "string" &&
      digest.test(executableSha256) &&
      (teamId === null || (typeof teamId === "string" && /^[A-Z0-9]{10}$/.test(teamId)))
    )
      return { version, repository, platform, arch, sha256, executableSha256, teamId };
  }
  throw new Error("电脑操作组件清单无效或与 Runner 版本不一致。请重新运行 pnpm build:computer。");
}

/** 运行已打包的程序只用内嵌清单。源码开发时，缺失或损坏的本地构建不能启用电脑操作。 */
export async function computerRelease(): Promise<ComputerRelease | undefined> {
  if (typeof MINIBOT_BUNDLED_COMPUTER !== "undefined") return MINIBOT_BUNDLED_COMPUTER ?? undefined;
  try {
    return loadComputerRelease() ?? undefined;
  } catch {
    // 源码目录里的组件可能正在重建。其余命令和已安装的其他组件仍应可用。
    return undefined;
  }
}
