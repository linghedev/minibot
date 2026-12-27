# 参与 minibot 开发

简体中文 · [English](CONTRIBUTING.en.md) · [首页](README.md) · [运行架构](docs/architecture/runtime.md) · [仓库约定](AGENTS.md)

欢迎修复错误、补充文档和测试。第一次参与时，可以从自己遇到的一个问题开始。

## 报告问题

先搜索[已有问题](https://github.com/linghedev/minibot/issues)。请附上系统和芯片、Node.js 版本、Server 与 Runner 版本、最短复现步骤、预期和实际结果。涉及界面时附上浏览器版本和脱敏截图。

请移除 `.env`、数据库连接串、配对码、Webhook 链接、账号凭证、内部地址和对话内容。涉及安全问题时，请勿在公开议题里发布敏感细节。

## 本地开发

从自己的 fork 克隆仓库，创建一个聚焦本次改动的分支。准备 Git、Node.js 22.19+、根目录 [package.json](package.json) 指定的 pnpm 和 PostgreSQL 16+。

1. 在仓库根目录执行 `pnpm install --frozen-lockfile`。
2. [创建独立开发库](docs/deploy.md#13-建用户和库)。在仓库根目录新建已被 Git 忽略的 `.env`。把示例中的账号、密码和库名换成开发环境的值。不要指向团队正在使用的数据库或数据目录。Server 启动时会迁移数据库。
3. 分别在两个终端运行 `pnpm dev:server` 和 `pnpm dev:web`。前者加载 `.env`，默认在 3000 端口启动 Server 和主机 Runner。后者打印 Vite 地址，代理 `/api` 和 `/ws`。打开 Vite 打印的地址，按[首次启动步骤](README.md#快速开始)接入模型。

```dotenv
DATABASE_URL=postgres://minibot_dev:YOUR_PASSWORD@127.0.0.1:5432/minibot_dev
HOST=127.0.0.1
MINIBOT_HOME=/absolute/path/to/minibot-dev
```

用真实模型时可在界面填 API key，或通过服务器环境变量配置。模型可能收费。只看静态界面可运行 `pnpm --filter @minibot/web build --mode design`，详见[静态设计稿](docs/deploy.md#静态设计稿)。

## 代码导航

| 你要修改的内容               | 从这里开始                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| 聊天、设置或文档界面         | [Web](apps/web) · 先读 [Web 开发约定](apps/web/AGENTS.md) 和 [设计规范](DESIGN.md) |
| 鉴权、派单、模型转发或数据库 | [Server](apps/server) · [代码结构](docs/architecture.md)                           |
| Bot 执行、工具或设备策略     | [Runner](apps/runner) · [Mac 应用操作](apps/computer-use)                          |
| 网页接口和 Runner 消息       | [Protocol](packages/protocol) · [Minibot Doc](packages/doc)                        |
| 安装、服务或 macOS 客户端    | [CLI](apps/cli) · [systemd](packages/service) · [桌面端](apps/desktop)             |

Server 和 Runner 只通过 protocol 交换消息。跨包使用包名并声明依赖。用 Zod 在入口处校验不可信数据。代码注释用中文。测试放在被测文件旁，命名为 `*.test.ts`。数据库表结构有变时运行 `pnpm --filter @minibot/server db:generate --name change_name`，连同 SQL 和元数据一起评审。

## 检查改动

```sh
pnpm check
pnpm test
pnpm build
```

- `check` 覆盖格式、lint、未使用的代码和依赖、类型检查。格式问题用 `pnpm fix` 修复，检查自动修复产生的差异。
- `test` 会加载根目录的 `.env`。数据库测试需要能创建临时库的专用测试角色，且能连接 `DATABASE_URL` 指定的库。可以为该命令单独设置 `DATABASE_URL`。未配置时，数据库用例会跳过。测试工具会删除自己创建的临时库和过期的 `minibot_test_` 测试库。请使用独立测试实例。
- `build` 构建 Web 和 CLI。用 `node apps/cli/dist/cli.mjs --version` 核对入口。改了发布依赖时检查 [CLI 打包配置](apps/cli/tsdown.config.ts)。Runner 可执行文件用 `pnpm build:runner` 单独构建，需要 Bun。
- 在 Mac 上用 `pnpm dev:desktop` 连接已有 HTTPS 开发站点。`pnpm build:desktop` 在 `apps/desktop/dist/mac/` 生成应用和 DMG。分发前按[客户端说明](docs/deploy.md#macos-团队客户端)设置 `MINIBOT_MAC_SIGN_IDENTITY` 和 `MINIBOT_MAC_NOTARY_PROFILE`。修改原生电脑操作时运行 `pnpm test:computer`。
- `pnpm eval:prompt` 会调用真实模型并产生费用，仅在需要评测提示词且有相应凭证和预算时运行。

## 提交拉取请求

每份改动聚焦一个问题，说明改动原因、复现方式和验证结果。界面改动附前后截图。列出未运行或跳过的检查、迁移影响和升级方式。请勿提交密钥、构建目录或依赖目录。

提交标题使用 `<动作>(<模块>): <中文描述>`，例如 `fix(web): 恢复群聊切换前的草稿`。完整约定见 [AGENTS.md](AGENTS.md)。命令、环境变量和错误提示变更时，同步更新 [README](README.md)、[部署手册](docs/deploy.md)及其英文版。仓库结构、依赖或命令变化时也请更新 [PRD](docs/prd/v1-prd.md) 第 6.1 节和变更记录。修改架构图时同时检查中英文 SVG 和[离线查看器](docs/architecture/runtime.html)。
