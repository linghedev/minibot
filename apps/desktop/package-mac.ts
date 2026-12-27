/**
 * 单团队 macOS 安装包。只收录 build.ts 生成的桌面客户端，团队页面由目标站点提供。
 * 默认本机临时签名。仅在明确指定 Developer ID 和钥匙串公证配置时才提交 DMG。
 */
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { flipFuses, FuseV1Options, FuseVersion } from "@electron/fuses";
import { packager } from "@electron/packager";
import {
  desktopComputerBytes,
  desktopComputerZip,
  loadComputerRelease,
} from "@minibot/runner/computer-release";
import checksums from "electron/checksums.json" with { type: "json" };
import electron from "electron/package.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };

const app = fileURLToPath(new URL("./dist/app", import.meta.url));
const output = fileURLToPath(new URL("./dist/mac", import.meta.url));
const identity = process.env.MINIBOT_MAC_SIGN_IDENTITY?.trim();
const profile = process.env.MINIBOT_MAC_NOTARY_PROFILE?.trim();
const arch = process.arch;
if (process.platform !== "darwin" || (arch !== "arm64" && arch !== "x64"))
  throw new Error("请在 Apple 芯片或 Intel Mac 上构建 macOS 安装包。");
if (identity && !/^Developer ID Application: .+ \([A-Z0-9]{10}\)$/.test(identity))
  throw new Error("MINIBOT_MAC_SIGN_IDENTITY 需要完整的 Developer ID Application 证书名称。");
if (profile && !identity)
  throw new Error("指定 MINIBOT_MAC_NOTARY_PROFILE 时必须同时设置 MINIBOT_MAC_SIGN_IDENTITY。");

const component = loadComputerRelease(new URL("./dist/computer-release.json", import.meta.url));
const archive = new URL("./dist/" + desktopComputerZip, import.meta.url);
const includeComputer = Boolean(desktopComputerBytes(component, Boolean(identity), archive));

function makeIcon(temp: string): string {
  const source = join(temp, "minibot.svg");
  const icons = join(temp, "minibot.iconset");
  const icon = join(temp, "minibot.icns");
  // 复用网页标志的浅色版本，加白色圆角底板。在 60 个单位的画布中，底板占 48，标志占 32。
  const svg = readFileSync(join(app, "shell", "logo.svg"), "utf8")
    .replace(/@media[^<]+/, "")
    .replace('viewBox="0 0 32 32"', 'viewBox="-14 -14 60 60"')
    .replace(
      "</style>",
      '</style><rect x="-8" y="-8" width="48" height="48" rx="11" fill="white"/>',
    );
  writeFileSync(source, svg);
  mkdirSync(icons);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      execFileSync("/usr/bin/sips", [
        "-s",
        "format",
        "png",
        "-z",
        pixels,
        pixels,
        source,
        "--out",
        join(icons, name),
      ]);
    }
  }
  execFileSync("/usr/bin/iconutil", ["-c", "icns", icons, "-o", icon]);
  return icon;
}

// 先修改 Electron 的运行选项，再由 packager 写入 ASAR 摘要并签名。签名后不改包内任何文件。
async function prepareElectron({ buildPath }: { buildPath: string }) {
  const bundle = join(buildPath, "Electron.app");
  const resources = join(bundle, "Contents", "Resources");
  for (const name of ["LICENSE", "LICENSES.chromium.html"])
    copyFileSync(join(buildPath, name), join(resources, name));
  await flipFuses(bundle, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  });
}

function notarize(dmg: string, keychainProfile: string) {
  // notarytool 的进程正常结束并不保证 Apple 已接受该安装包。
  const result: unknown = JSON.parse(
    execFileSync(
      "/usr/bin/xcrun",
      [
        "notarytool",
        "submit",
        dmg,
        "--keychain-profile",
        keychainProfile,
        "--wait",
        "--output-format",
        "json",
      ],
      { encoding: "utf8" },
    ),
  );
  if (
    !result ||
    typeof result !== "object" ||
    !("status" in result) ||
    result.status !== "Accepted"
  )
    throw new Error("Apple 未接受安装包公证，请在 notarytool 中查看提交记录。");
  execFileSync("/usr/bin/xcrun", ["stapler", "staple", dmg], { stdio: "inherit" });
  execFileSync("/usr/bin/xcrun", ["stapler", "validate", dmg], { stdio: "inherit" });
}

mkdirSync(output, { recursive: true });
const temp = mkdtempSync(join(output, ".pack-"));
try {
  // 复用两份权限文件，避免签名工具给每个二进制各留一个临时目录。只有应用和辅助进程需要执行 JIT 代码。
  const jit = join(temp, "jit.plist");
  const empty = join(temp, "empty.plist");
  execFileSync("/usr/bin/plutil", ["-convert", "xml1", "-o", jit, "-"], {
    input: '{"com.apple.security.cs.allow-jit":true}',
  });
  execFileSync("/usr/bin/plutil", ["-create", "xml1", empty]);
  const cacheRoot = process.env.electron_config_cache;
  const [built] = await packager({
    name: "minibot",
    appBundleId: "dev.linghe.minibot",
    appCategoryType: "public.app-category.productivity",
    electronVersion: electron.version,
    download: { checksums, ...(cacheRoot ? { cacheRoot } : {}) },
    platform: "darwin",
    arch,
    dir: app,
    out: temp,
    tmpdir: temp,
    icon: makeIcon(temp),
    asar: true,
    ...(includeComputer && { extraResource: [fileURLToPath(archive)] }),
    prune: false,
    afterExtract: [prepareElectron],
    osxSign: {
      identity: identity || "-",
      identityValidation: Boolean(identity),
      continueOnError: false,
      preEmbedProvisioningProfile: false,
      preAutoEntitlements: false,
      // 临时签名没有团队标识，不能开启依赖团队标识的库验证。正式分发启用强化运行时。
      optionsForFile: (file) => ({
        hardenedRuntime: Boolean(identity),
        entitlements: file.endsWith(".app") ? jit : empty,
        ...(identity ? {} : { timestamp: "none" }),
      }),
    },
  });
  if (!built) throw new Error("没有生成 minibot.app。");
  const image = join(temp, "image");
  const bundle = join(image, "minibot.app");
  const filename = `minibot-${pkg.version}-${arch}.dmg`;
  const dmg = join(temp, filename);
  mkdirSync(image);
  renameSync(join(built, "minibot.app"), bundle);
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
  symlinkSync("/Applications", join(image, "Applications"));
  execFileSync(
    "/usr/bin/hdiutil",
    ["create", "-volname", "minibot", "-format", "UDZO", "-fs", "HFS+", "-srcfolder", image, dmg],
    { stdio: "inherit" },
  );
  if (identity) {
    execFileSync("/usr/bin/codesign", ["--sign", identity, "--timestamp", dmg]);
    if (profile) notarize(dmg, profile);
    execFileSync("/usr/bin/codesign", ["--verify", "--strict", dmg]);
  }
  execFileSync("/usr/bin/hdiutil", ["verify", dmg]);

  // 所有检查成功后才替换前一次构建，失败时仍可使用原安装包。
  const target = join(output, "minibot.app");
  rmSync(target, { recursive: true, force: true });
  renameSync(bundle, target);
  renameSync(dmg, join(output, filename));
  console.log(`macOS 安装包：${join(output, filename)}${identity ? "" : "（仅本机临时签名）"}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
