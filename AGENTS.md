# minibot

微小企业的机器运维 Bot 平台。需求见 [docs/prd/v1-prd.md](docs/prd/v1-prd.md)（仓库结构在 6.1 节），界面规范见 [DESIGN.md](DESIGN.md)，怎么安装和部署见 [docs/deploy.md](docs/deploy.md)。

代码放在哪个目录、分几层、怎么写（zod 校验、`#` 别名、错误、事务、测试），见 [docs/architecture.md](docs/architecture.md)。写新代码、改结构之前先读它。

改 `apps/web` 之前先读 [apps/web/AGENTS.md](apps/web/AGENTS.md)。

## 命令

| 命令                                             | 作用                                                     |
| ------------------------------------------------ | -------------------------------------------------------- |
| `pnpm dev:server`                                | 启动 server（端口 `PORT`，默认 3000），读根目录的 `.env` |
| `pnpm dev:runner --server http://localhost:3000` | 启动 runner                                              |
| `pnpm dev:web`                                   | 启动 Vite，`/api` 和 `/ws` 代理到 3000                   |
| `pnpm check`                                     | 格式、lint、knip、类型检查                               |
| `pnpm fix`                                       | 自动修复格式和能自动修的 lint 问题                       |
| `pnpm test`                                      | `node --test`，测试写在被测文件旁边，文件名 `*.test.ts`  |
| `pnpm eval:prompt`                               | 用真实模型评测提示词，改提示词前后各跑一次，要花模型的钱 |
| `pnpm icons`                                     | 把全部图标渲染成一页 HTML 并打印路径，画完图标后用来检查 |
| `pnpm build`                                     | 输出 `apps/cli/dist/`，就是发布到 npm 的内容             |
| `pnpm build:runner [平台…]`                      | 用 Bun 编译 runner 的可执行文件到 `apps/runner/dist/`    |
| `pnpm --filter @minibot/server db:generate`      | 改了表定义后重新生成迁移 SQL，和代码一起提交             |

## 验证

改完代码后跑 `pnpm check` 和 `pnpm test`，两条都通过才算完成。格式问题用 `pnpm fix` 修，不要手改。

## 代码在哪

- `apps/cli`：发布的包 `@linghe28322/minibot`，只有入口 `minibot server | runner | auth`。版本号要和 `apps/runner` 的一起改，有测试拦着。
- `apps/server`：HTTP、WebSocket、数据库。只有它连数据库。
- `apps/runner`：每台机器上的常驻进程。
- `apps/web`：React 页面，构建结果由 server 托管。
- 加一种工具或一种消息段落，各在一处登记：由 server 执行的工具在 server 的 `tools.ts`，runner 的工具在 runner 的 `features/features.ts`，通用规则在 `apps/runner/skills/minibot/SKILL.md`，按需读取的说明在同目录的 `references/`，消息里的段落怎么显示在 web 的 `components/chat/part-kinds.tsx`。
- `packages/protocol`：runner ↔ server 的消息和工具参数，写成 zod schema，类型由 schema 推出；网页 ↔ server 的接口类型在 `@minibot/protocol/api`。
- `packages/service`：把进程注册成 systemd 服务，server 和 runner 共用。
- `packages/lint-rules`：本仓库自己的 oxlint 规则。
- `.agents/skills`：给 AI 的技能。`minibot-icons` 是图标的绘制规范，加图标、画图标之前先读。

## 注释

参考 DeepSeek Harness（dsh）的注释规范。前三条由 lint 检查，测试文件不检查第二、三条。

- **只用中文写。** 标识符、命令、专有名词保留原文。
- **每个源文件开头有一段注释**，说明这个模块负责什么、依赖谁、有哪些不明显的设计选择。
- **每个导出前有一段 JSDoc**（`/** … */`），写调用方需要知道、代码又表达不出来的约定：返回值分哪几种情况、什么时候抛错、有什么副作用、先后顺序和取消。参数或返回值的含义从名字和类型看不出来时，加 `@param`、`@returns`。
- **函数内部只注释代码表达不出来的东西**：不变量、先后顺序、谁负责释放、意外的失败行为、为什么这样做。
- **不写这些**：复述代码、叙述控制流、这次改了什么、评审和调试的过程。
- **注释只管眼前这段代码。** 不解释别处的行为，不顺手扩写无关的注释。
- **用直接、具体的词，不用比喻。** 写“响应里的字段”“JSON 校验”，不写“响应的形状”“校验边界”。
- **例外都要写原因**：空的 `catch` 写明忽略的是什么错、为什么可以忽略；用了 `any` 或关掉某条 lint 规则，在旁边写为什么。

## 提交

格式和 `/commit` 命令一致：

```text
<动作>(<模块>): <中文描述改动的业务逻辑>
```

- **动作**：`init`、`feat`、`fix`、`docs`、`build`、`style`、`refactor`、`perf`、`test`、`ci`、`chore`、`revert`、`merge`。
- **模块**：改动所在的包，`cli`、`server`、`runner`、`web`、`protocol`、`service`、`lint-rules`。根目录的配置和工具链写 `repo`，文档写 `prd`、`design` 或 `agents`。
- **描述**写业务上改了什么，不写改了哪些文件。例：`feat(runner): 连上 server 后发送 hello 并校验协议版本`。
- 不相关的改动拆成多个提交，分别暂存。
- 不提交 `.env`、密钥、`dist/`、`node_modules/`。
- 先列出计划的提交（包含哪些文件、提交信息），确认后再执行 `git commit`。不 push。
- 发版：`chore(release): 交付 <版本号> <交付内容>`。合并基线：`merge(<模块>): 合入主分支 <版本号> 最新基线`。

## 反复出现的错误

- **用相对路径引用别的包。** 跨包只能用包名（如 `@minibot/protocol`），并在本包的 `package.json` 里声明。server 和 runner 互相不引用，只通过 protocol 交换消息。oxlint 会报错。
- **依赖加错地方，或者加了不用。** 依赖加到用它的那个包里（`pnpm --filter @minibot/server add …`）。没被引用的依赖 knip 会报错；预装但还没用到的几个列在 `knip.jsonc` 里，写了第一处 import 后要从那里删掉。
- **新加的运行时依赖没进发布包。** 发布的只有 `apps/cli`，其余包和它们的依赖由 tsdown 打进 `dist/`。server、runner 或 protocol 新加运行时依赖后，要把它加进 `apps/cli/tsdown.config.ts` 的 `deps.onlyBundle`，否则构建报错。
- **把 pi SDK 当普通依赖处理。** pi 不打包，版本在 `pnpm-workspace.yaml` 的 `catalog` 里固定，三个包都写 `catalog:`。与 pi 的接触面只放在两处：`apps/runner/src/jobs/pi.ts`（会话与工具）和 `apps/server/src/core/llm/`（模型转发、网页登录）。升级 pi 要单独验证。
- **按源码目录找运行时要读的文件。** 网页的静态文件、迁移 SQL 这类文件，发布后在 `apps/cli/dist/` 里 bundle 的旁边，不在源码目录。用 `fileURLToPath(new URL("./xxx", import.meta.url))` 定位，并在 `tsdown.config.ts` 的 `copy` 里拷进去。不用 `process.cwd()`，也不用 `URL.pathname`（路径里有中文或空格时是错的）。
- **写了 Node 不能直接运行的 TypeScript。** 开发时 Node 直接运行 `.ts`：相对导入写 `.ts` 扩展名，不用 `enum`、参数属性等需要编译的语法。
- **为几行代码加依赖。** 先用 Node 自带的：`node:test`、`util.parseArgs`、`crypto.scrypt`、全局 `WebSocket` 和 `fetch`。
- **直接使用外部传进来的数据。** runner 发来的消息、webhook 的请求、模型的输出都不可信：在入口处用 protocol 里的 zod schema 校验一次（参照 `parseRunnerMessage`），里面只传校验过的类型。事件回调里抛出的异常会让整个进程退出。
- **改了表定义（`apps/server/src/core/db/schema/`）没重新生成迁移。** 跑 `pnpm --filter @minibot/server db:generate --name <说明>`，把生成的 SQL 和 `meta/` 一起提交。不要手改已经提交过的迁移文件。
- **按名称排序随数据库的区域设置变。** macOS 和 Linux 上 PostgreSQL 默认的排序规则不同（Linux 的 `en_US.UTF-8` 忽略大小写和连字符），`order by` 名称、路径排出来不一样，本机测试过了 CI 上失败。要固定顺序的列用 `core/db/client.ts` 的 `byBytes`。
- **测试之间共用数据。** 需要数据库的测试用 `apps/server/src/testing/database.ts` 的 `useTestDatabase()`，每个测试文件一个临时库；同一个文件里的测试共用这个库，数据不会自动清掉，断言不要依赖表是空的。
- **新建的包缺 `version` 字段。** workspace 里的每个包都要有 `version`，否则 `pnpm pack` 失败。
- **验证时起的进程没有结束，或者动了别人的进程。** 不要用 `pnpm dev:*` 做验证，它带 `--watch`，不会退出。直接跑 `PORT=3917 node apps/cli/src/cli.ts server &`，记下 PID，验证完按 PID 结束。不占用 3000 端口，不用 `pkill -f` 按名字结束进程。要看网页时，Vite 用 `MINIBOT_SERVER=http://localhost:3917` 指向验证用的 server；验证用的数据库单独建一个，不用开发库。
- **整篇重写文档。** PRD 和 DESIGN.md 会被多个会话同时修改：改之前重新读一遍，只替换要改的那几处。
- **代码变了，文档没跟上。** 仓库结构、依赖、命令有变化时，同步改 PRD 6.1 节，并在 PRD 的变更记录里加一行。环境变量、命令行参数、启动时打印的文字、报错的原文有变化时，同步改 `docs/deploy.md` 和 `README.md`：它们是用户照着做的，里面引用的都是原文。

## 改这份文件

只写工具查不出来、而且不止一次出现的错误。能写成 lint 规则的，在 `packages/lint-rules` 里写成规则，这里只留一句说明。
