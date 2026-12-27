# Minibot Computer Use（macOS）

在 Apple Silicon Mac 上使用 arm64 Node.js 和带 Swift 6 的 Xcode 工具链。在仓库根目录按顺序运行以下命令。

```sh
pnpm test:computer
pnpm build:computer
pnpm build
pnpm build:runner darwin-arm64
```

构建脚本从 npm 官方仓库下载 [provenance/upstream.json](provenance/upstream.json) 指定的版本，校验 SHA512 后只提取 CuaNative 的 Swift 源码。脚本在 `.build/` 下生成 SwiftPM 工程，将上游源码与 `Sources/Minibot/` 编译为一个名为 `MinibotComputerUse` 的 executable target，最低系统版本为 macOS 14。为排除子窗口，截图、单击、滚动、写控件需要 macOS 14.2 或更新版本。Minibot 的入口取代上游 `Main.swift`。测试命令将 `Tests/` 加入临时工程，测试可用 `@testable import MinibotComputerUse`。

构建使用 `com.minibot.computer-use.dev` 和 ad-hoc 签名。构建结果位于本目录的 `dist/`。

- `minibot-computer-use-darwin-arm64.zip` 的唯一顶层目录为 `Minibot Computer Use.app`。可执行文件位于 `Contents/MacOS/minibot-computer-use`，第三方来源和许可证位于 `Contents/Resources/ThirdParty/`。
- `computer-release.json` 记录 runner 版本、GitHub 仓库、平台、架构、ZIP 和最终可执行文件的 SHA256。开发构建的 `teamId` 为 `null`。

两个 Apple bundle 版本字段使用 runner 版本号的数字部分，如 `0.4.0`。应用的 `MinibotVersion` 字段和清单均保留完整 runner 版本号，如 `0.4.0-rc.2`。构建成功后，`apps/runner/dist/computer-release.json` 也会收到同一份清单，供源码开发读取。CLI 与独立 Runner 构建时把这份清单编入产物。每次重建 ZIP 后都应重新打包两种入口。不要手改清单来复用旧包。基础发布包可以只运行 `pnpm build`，没有清单时电脑组件不可安装。

开发签名版仅支持本地归档。请在这个仓库的根目录使用刚构建好的 Runner。

```sh
apps/runner/dist/minibot-runner-darwin-arm64 components install computer \
  --archive "$PWD/apps/computer-use/macos/dist/minibot-computer-use-darwin-arm64.zip"
apps/runner/dist/minibot-runner-darwin-arm64 components enable computer
apps/runner/dist/minibot-runner-darwin-arm64 components doctor computer
```

自检只检查会话和权限。安装目录必须独立于其他 `.app`。在解锁的本机终端显式运行 `components permissions computer` 后，按 macOS 提示核对 Minibot Computer Use 的辅助功能和屏幕录制权限。请勿为其他程序代授。重新签名后系统可能要求重新授权。完整操作见[部署手册](../../../docs/deploy.md#电脑操作)。

入口从标准输入读取一条有上限的 JSON 请求和 EOF，由 LaunchServices 打开同一应用的新实例。只有双向核对进程身份、权限归属和专用本地通道之后，才把请求交给该实例。每步均由本机用户确认。组件不会启动 DSH 或开放共享服务。详见[能力架构](../../../docs/architecture/17-runner-capabilities.md#原生调用与取消)。

## 正式构建

手动构建时预先准备可访问的签名钥匙串，里面包含 **Developer ID Application** 证书、对应私钥和已配置的 notarytool profile。设置以下环境变量后运行 `node apps/computer-use/macos/build.mjs --release`。

| 变量                           | 值                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `MINIBOT_MACOS_SIGN_IDENTITY`  | 完整 Developer ID Application 证书名称，或证书的 SHA1 指纹（40 位十六进制字符） |
| `MINIBOT_MACOS_SIGN_KEYCHAIN`  | CI 签名钥匙串的绝对路径                                                         |
| `MINIBOT_MACOS_TEAM_ID`        | 签名证书所属的 10 位 Apple Team ID                                              |
| `MINIBOT_MACOS_NOTARY_PROFILE` | 同一钥匙串中已有的 notarytool profile 名称                                      |

正式构建使用 `com.minibot.computer-use`，启用 Hardened Runtime 和安全时间戳。脚本把签名后的临时 ZIP 提交给 Apple 公证，在应用上附加并验证公证票据，验证签名后再生成最终 ZIP 和清单。清单的 `teamId` 对应正式签名证书。发布流程应从这次成功构建读取清单和同目录的 ZIP。`GITHUB_REPOSITORY` 按 `组织/仓库` 指定下载地址中的仓库，默认 `linghedev/minibot`。归档地址始终使用 GitHub 的 `v<完整版本号>` 标签。

## GitHub 发布

[常规 CI](../../../.github/workflows/ci.yml) 在 macOS arm64 上运行合成测试，验证开发签名归档的安装、启停和移除，不需要申请系统权限。[发版流程](../../../.github/workflows/release.yml)默认只发布基础包。手动演练也不会调用 Apple 公证服务。若需要让用户直接运行 `minibot runner components install computer`，在受信任的仓库按以下步骤配置。

1. 创建仅允许受保护版本标签的 `computer-release` 环境，按项目需要开启人工审批。使用 [Developer ID Application 证书](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)和团队的 App Store Connect API 密钥。
2. 将含证书和私钥的 PKCS#12 的 Base64 写入环境密钥 `MINIBOT_MACOS_P12_BASE64`，口令写入 `MINIBOT_MACOS_P12_PASSWORD`。将团队的 .p8 文件的 Base64、密钥 ID 和签发者 ID 分别写入 `MINIBOT_MACOS_NOTARY_KEY_BASE64`、`MINIBOT_MACOS_NOTARY_KEY_ID` 和 `MINIBOT_MACOS_NOTARY_ISSUER`。请勿将这些值写进源码、文档或构建日志。
3. 将证书指纹或名称填入仓库变量 `MINIBOT_MACOS_SIGN_IDENTITY`。最后设置仓库变量 `MINIBOT_MACOS_TEAM_ID` 来启用正式组件发布。该变量须在仓库级设置，因为工作流在进入环境前就会读取它。
4. 推送版本标签时，CI 会在临时钥匙串中导入证书并创建公证凭据，签名完成后清理。发布任务核对仓库、版本、Team ID 和 ZIP 摘要，把同一清单编入 CLI 与 macOS Runner，并将 ZIP 与安装包一起上传。任一校验、签名或公证失败都会停止发布。私有发布页无法匿名下载时，可将匹配的 ZIP 交给设备所有者，用 `--archive` 安装。
