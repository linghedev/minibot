/**
 * 构建 CLI 和独立 Runner 时，把本次 macOS 组件的版本、签名身份和两个摘要一起编入程序。
 * 空构建显式编入 null，发布物不从当前目录、下载地址或安装记录获取信任依据。
 */
import { readFileSync } from "node:fs";
import pkg from "#package.json" with { type: "json" };

/** teamId 为空时只接受开发者明确指定、与本次构建匹配的本地归档。 */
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
