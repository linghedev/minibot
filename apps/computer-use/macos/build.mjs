// 从已固定摘要的 npm 压缩包提取 Swift 源码，与 Minibot 入口一起编译并组装 macOS 应用。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { parseArgs } from "node:util";

const root = import.meta.dirname;
const provenance = join(root, "provenance");
const buildRoot = join(root, ".build");
const dist = join(root, "dist");
const runnerDist = join(root, "../../runner/dist");
const executable = "minibot-computer-use";
const archiveName = `${executable}-darwin-arm64.zip`;
const manifestName = "computer-release.json";

function run(command, args, capture = false) {
  return execFileSync(command, args, { encoding: "utf8", stdio: capture ? "pipe" : "inherit" });
}

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`正式构建需要设置 ${name}`);
  return value;
}

function releaseConfig() {
  const identity = requiredEnv("MINIBOT_MACOS_SIGN_IDENTITY");
  const keychain = requiredEnv("MINIBOT_MACOS_SIGN_KEYCHAIN");
  const teamId = requiredEnv("MINIBOT_MACOS_TEAM_ID");
  const profile = requiredEnv("MINIBOT_MACOS_NOTARY_PROFILE");
  if (!isAbsolute(keychain)) throw new Error("MINIBOT_MACOS_SIGN_KEYCHAIN 必须是绝对路径");
  if (!/^[A-Z0-9]{10}$/.test(teamId))
    throw new Error("MINIBOT_MACOS_TEAM_ID 必须是 10 位 Apple Team ID");

  const identities = run(
    "/usr/bin/security",
    ["find-identity", "-v", "-p", "codesigning", keychain],
    true,
  );
  const match = [
    ...identities.matchAll(/^\s*\d+\) ([A-F0-9]{40}) "(Developer ID Application: .+)"$/gm),
  ].find(
    ([, sha1, name]) =>
      (identity.toUpperCase() === sha1 || identity === name) && name.endsWith(`(${teamId})`),
  );
  if (!match)
    throw new Error("指定钥匙串中找不到匹配签名身份和 Team ID 的 Developer ID Application 证书");
  return { identity: match[1], keychain, teamId, profile };
}

async function extractUpstream(stage, sources) {
  const upstream = JSON.parse(await readFile(join(provenance, "upstream.json"), "utf8"));
  const response = await fetch(upstream.tarball, {
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(`下载 ${upstream.package}@${upstream.version} 失败（HTTP ${response.status}）`);

  const bytes = Buffer.from(await response.arrayBuffer());
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  if (integrity !== upstream.integrity) throw new Error("上游压缩包的 SHA512 与固定值不符");

  const archive = join(stage, "upstream.tgz");
  await writeFile(archive, bytes);
  const prefix = `${upstream.sourceDirectory}/`;
  const entries = run("/usr/bin/tar", ["-tzf", archive], true).split("\n");
  const swiftFiles = entries.filter((entry) => {
    const name = entry.slice(prefix.length);
    return (
      entry.startsWith(prefix) &&
      /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*\.swift$/.test(name) &&
      !upstream.excludedFiles.includes(name)
    );
  });
  if (swiftFiles.length === 0) throw new Error("上游压缩包缺少 CuaNative Swift 源码");
  await mkdir(sources, { recursive: true });
  run("/usr/bin/tar", ["-xzf", archive, "-C", sources, "--strip-components", "4", ...swiftFiles]);
  await rm(archive);
}

async function prepareSwiftPackage(stage, test) {
  const sources = join(stage, "Sources");
  const local = join(root, "Sources", "Minibot");
  if (!(await readdir(local)).some((name) => name.endsWith(".swift"))) {
    throw new Error("Sources/Minibot 缺少 Swift 入口源码");
  }
  await cp(local, join(sources, "Minibot"), { recursive: true });
  if (test) await cp(join(root, "Tests"), join(stage, "Tests"), { recursive: true });
  await extractUpstream(stage, join(sources, "CuaNative"));

  // 两组源码编译进同一个模块，Minibot 可以直接使用上游 internal 类型。
  const testTarget = test
    ? ',\n        .testTarget(name: "MinibotComputerUseTests", dependencies: ["MinibotComputerUse"], path: "Tests")'
    : "";
  await writeFile(
    join(stage, "Package.swift"),
    `// swift-tools-version: 6.0
// 将两组源码编译进同一模块，测试通过该模块读取内部类型。
import PackageDescription

let package = Package(
    name: "MinibotComputerUse",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "${executable}", targets: ["MinibotComputerUse"])],
    targets: [
        .executableTarget(name: "MinibotComputerUse", path: "Sources")${testTarget},
    ],
    swiftLanguageModes: [.v6]
)
`,
  );
}

async function sha256(file) {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
}

async function assemble(stage, version, signing) {
  const numericVersion = version.match(
    /^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
  )?.[1];
  if (!numericVersion) throw new Error("runner 版本必须是 SemVer");
  const swift = ["swift", "build", "--package-path", stage, "--arch", "arm64", "-c", "release"];
  run("/usr/bin/xcrun", swift);
  const bin = run("/usr/bin/xcrun", [...swift, "--show-bin-path"], true).trim();
  const app = join(stage, "Minibot Computer Use.app");
  const contents = join(app, "Contents");
  const resources = join(contents, "Resources", "ThirdParty");
  const binary = join(contents, "MacOS", executable);
  await mkdir(join(contents, "MacOS"), { recursive: true });
  await cp(join(bin, executable), binary);
  if (run("/usr/bin/lipo", ["-archs", binary], true).trim() !== "arm64") {
    throw new Error("原生组件必须是 macOS arm64 可执行文件");
  }
  await cp(provenance, resources, { recursive: true });

  const info = join(contents, "Info.plist");
  const bundleId = signing ? "com.minibot.computer-use" : "com.minibot.computer-use.dev";
  await cp(join(root, "Info.plist"), info);
  for (const [key, value] of Object.entries({
    CFBundleIdentifier: bundleId,
    CFBundleShortVersionString: numericVersion,
    CFBundleVersion: numericVersion,
    MinibotVersion: version,
  })) {
    run("/usr/bin/plutil", ["-insert", key, "-string", value, info]);
  }
  run("/usr/bin/plutil", ["-lint", info]);

  const signingArgs = signing
    ? [
        "--sign",
        signing.identity,
        "--keychain",
        signing.keychain,
        "--options",
        "runtime",
        "--timestamp",
      ]
    : ["--sign", "-", "--timestamp=none"];
  run("/usr/bin/codesign", signingArgs.concat(app));
  const zip = join(stage, archiveName);
  if (signing) {
    const requirement = `anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${signing.teamId}"`;
    run("/usr/bin/codesign", ["--verify", "--strict", "-R", requirement, app]);
    const submittedZip = join(stage, "notarization.zip");
    zipApp(app, submittedZip);
    const result = run(
      "/usr/bin/xcrun",
      [
        "notarytool",
        "submit",
        submittedZip,
        "--wait",
        "--output-format",
        "json",
        "--keychain",
        signing.keychain,
        "--keychain-profile",
        signing.profile,
      ],
      true,
    );
    const { status, id } = JSON.parse(result);
    if (status !== "Accepted") throw new Error(`Apple 公证结果为 ${status}（提交 ID ${id}）`);
    run("/usr/bin/xcrun", ["stapler", "staple", app]);
    run("/usr/bin/xcrun", ["stapler", "validate", app]);
  }
  run("/usr/bin/codesign", ["--verify", "--strict", "--verbose=2", app]);
  zipApp(app, zip);

  const manifest = {
    version,
    repository: process.env.GITHUB_REPOSITORY ?? "linghedev/minibot",
    platform: "darwin",
    arch: "arm64",
    sha256: await sha256(zip),
    executableSha256: await sha256(binary),
    teamId: signing?.teamId ?? null,
  };
  await writeFile(join(stage, manifestName), `${JSON.stringify(manifest, null, 2)}\n`);
}

function zipApp(app, zip) {
  run("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, zip]);
}

function publishArtifacts(stage) {
  const lock = join(buildRoot, "publish");
  // 锁只覆盖本地文件替换，防止两次并行构建交叉写入 ZIP 和清单。
  mkdirSync(lock);
  try {
    mkdirSync(dist, { recursive: true });
    mkdirSync(runnerDist, { recursive: true });
    const runnerStage = mkdtempSync(join(runnerDist, ".computer-release-"));
    try {
      copyFileSync(join(stage, manifestName), join(runnerStage, manifestName));
      // 清单最后发布，避免后续步骤看到与新 ZIP 不一致的旧清单。
      rmSync(join(dist, manifestName), { force: true });
      renameSync(join(stage, archiveName), join(dist, archiveName));
      renameSync(join(stage, manifestName), join(dist, manifestName));
      renameSync(join(runnerStage, manifestName), join(runnerDist, manifestName));
    } finally {
      rmSync(runnerStage, { recursive: true, force: true });
    }
  } finally {
    rmdirSync(lock);
  }
}

async function main() {
  const { values } = parseArgs({
    options: { test: { type: "boolean" }, release: { type: "boolean" } },
  });
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    throw new Error("构建需要在 Apple Silicon Mac 上运行 arm64 Node.js");
  }
  if (values.test && values.release) throw new Error("--test 和 --release 必须分开运行");
  const signing = values.release ? releaseConfig() : null;
  await mkdir(buildRoot, { recursive: true });
  const stage = await mkdtemp(join(buildRoot, "build-"));
  try {
    await prepareSwiftPackage(stage, values.test);
    if (values.test) {
      run("/usr/bin/xcrun", ["swift", "test", "--package-path", stage, "--arch", "arm64"]);
      return;
    }
    const { version } = JSON.parse(await readFile(join(root, "../../runner/package.json"), "utf8"));
    await assemble(stage, version, signing);
    publishArtifacts(stage);
    console.log(join(dist, archiveName));
    console.log(join(dist, manifestName));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
