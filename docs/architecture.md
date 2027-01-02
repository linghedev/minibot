# 代码结构与写法

要了解一次请求从哪里进入、在哪里执行、数据存在哪里，请先看[运行架构](architecture/runtime.md) · [English](architecture/runtime.en.md)。

![minibot 的客户端、Server、工作环境、设备及外部依赖](architecture/runtime/overview.svg)

这份文件规定代码放在哪个目录、分几层、每层写什么，以及所有包通用的写法。仓库现在有哪些文件、各管什么，见 [PRD 6.1 节](prd/v1-prd.md)；工具查不出来的、反复出现的错误，见 [AGENTS.md](../AGENTS.md)。

规定来自 2026-12 对一批高 star 开源仓库的研究：

- 后端分层：immich、n8n、outline、lobehub、Dokploy。
- 「中心 server 加每台机器上的 agent」：t3code、pi、n8n 的 task runner、gemini-cli、woodpecker、coder。
- 前端：bulletproof-react、twenty。
- 写法：Hono 官方的 Best Practices、nodebestpractices、Google TypeScript Style Guide、Matt Pocock 的 tsconfig 速查表、TanStack Query 的官方文档和 TkDodo 的博客。

每条规定后面括号里写着出处。

## 1. 包和依赖方向

```text
apps/cli         发布的包，只有命令行入口
apps/server      HTTP、WebSocket、数据库；只有它连数据库
apps/runner      工作环境和设备两种常驻进程，分别启动并鉴权
apps/computer-use/macos  可选的 Mac 原生应用，只由设备 Runner 按需调用
apps/web         React 页面
apps/desktop     macOS 单团队客户端，使用团队站点的 Web 和登录会话
packages/doc       独立文档包，提供格式、编译、增量更新、React 阅读器、SDK 和归档
packages/protocol  runner ↔ server 的消息、网页 ↔ server 的接口：zod schema 和由它得到的类型
packages/service   注册 systemd 服务，筛选工作环境的引擎配置
packages/lint-rules  本仓库自己的 oxlint 规则
```

- server、runner、web 都依赖 protocol。
- desktop 的连接页只加载本包资源，构建时复用 web 的标志。团队窗口直接加载所选站点，按同源 `/api` 和 `/ws` 通信。桌面端通过 `@minibot/runner/device` 在独立的 Electron utilityProcess 中运行设备，构建时用 `@minibot/runner/computer-release` 校验电脑组件清单。团队网页不能直接调用本机设备接口。
- protocol 只从 `@minibot/doc/schema` 引入文档格式。server 使用无界面的根入口，web 另用阅读器、SDK 和归档。doc 不依赖 minibot 的协议、页面、身份或持久化。独立接入见[包说明](../packages/doc/README.md)和[架构说明](architecture/11-minibot-doc.md)。
- server 和 runner 互相不引用（woodpecker 用 depguard 禁止 agent 和 server 互相引用）。
- web 从 protocol 引用类型和常量；表单校验也用 protocol 里的 schema，和 server 用同一份规则，不在网页里另写一份。网页不校验 server 返回的数据。

## 2. 所有包通用的写法

### TypeScript

- `tsconfig.base.json` 开着这些选项：
  - `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`
  - `noImplicitOverride`、`noFallthroughCasesInSwitch`
  - `verbatimModuleSyntax`、`erasableSyntaxOnly`

  严格选项的出处是 t3code 和 Matt Pocock 的速查表。
- 开发时 Node 直接运行 `.ts`，所以不用 enum、namespace、类的参数属性和 decorator（`erasableSyntaxOnly` 会报错；Google 的规范也禁止 namespace 和新定义 decorator）。
- 外部传进来的数据在校验之前是 `unknown`，不写 `any`。确实要用 `any` 时，在旁边写原因。

### 文件和导出

- 文件名用 kebab-case，React 组件文件也一样。
- 一种角色一个后缀（n8n、immich 的写法）：

  | 后缀 | 放什么 | 在哪个包 |
  |---|---|---|
  | `.routes.ts` | 一个资源的 Hono 子应用 | server |
  | `.tool.ts` | 一种 Bot 工具在 server 这边的处理函数 | server |
  | `.service.ts` | 业务规则、事务、发事件 | server |
  | `.repository.ts` | 数据库查询 | server |
  | `.presenter.ts` | 把数据库的行转成 protocol 里的类型 | server |
  | `.logic.ts` | 只给同目录里一个组件用的纯逻辑 | web |
  | `.test.ts` | 测试 | 全部 |

  不带后缀的文件是不碰数据库的普通模块，比如纯函数、客户端、常量。
- 只用具名导出（Google 的规范）。`default export` 只用在工具要求的地方，比如 `vite.config.ts`、oxlint 插件的入口，并在旁边写原因。
- 不写只用来汇总导出的 `index.ts`（twenty、t3code 的做法）。例外只有两种：包的入口（`package.json` 的 `exports` 指向的文件），以及 `core/db/schema/index.ts`（Drizzle 要一个包含全部表的对象）。

### 导入

- 同一目录里的文件：`./x.ts`。
- 本包里跨目录：用 `#` 别名，不写 `../`。别名在本包 `package.json` 的 `imports` 里定义，一个顶层目录一项。Node、tsc、Vite、tsdown、Bun 都能直接解析；做法来自 Matt Pocock 对「Node 直接跑 `.ts`」的建议。

  | 包 | 别名 |
  |---|---|
  | cli | `#package.json`（命令行版本） |
  | server | `#core/*`、`#features/*`、`#testing/*`，以及精确别名 `#app.ts` |
  | runner | `#connection/*`、`#jobs/*`、`#tools/*`、`#features/*`、`#capabilities/*`、`#runtime/*`、`#machine/*`、`#skills/*`、`#cli/*` |
  | web | `#pages/*`、`#views/*`、`#components/*`、`#lib/*`、`#design/*` |
  | desktop | `#bridge.ts` 指向本地连接页和预加载脚本共用的接口类型 |
  | protocol | `#common/*`、`#runner/*` |

  写法示例：`import { presentBot } from "#features/bots/bots.presenter.ts"`，扩展名照常写 `.ts`。

  server 的 `cli/` 只放终端子命令的入口，由 `package.json` 的 `exports` 指向，没有别处引用，所以不设别名。
  `src` 根目录的 `main.ts`、`app.ts`、`tools.ts`、`job-context.ts` 是进程入口和装配，不设目录别名：`core/`、`features/` 不引用它们，它们之间用 `./`。
  `#app.ts` 是只对应根目录 `app.ts` 一个文件的精确别名，给 `testing/app.ts` 引用 `app.ts`（调用 `assemble`）用，这样 `testing/` 也不写 `../`。
- 跨包用包名，并在本包的 `package.json` 里声明依赖。

### 校验外部数据（zod）

- 外部传进来的数据在入口用 zod 校验一次，里面只传校验过的类型。这里的外部数据包括：
  - runner 和 server 之间的消息；
  - 网页的请求体、路径参数和查询参数；
  - webhook 的请求；
  - 模型给工具填的参数。

  出处：immich、n8n、outline、lobehub、trigger.dev 都这样做；Hono 也推荐用第三方 validator。
- schema 写在 `packages/protocol` 里，两端共用。类型用 `z.infer` 从 schema 得到，不再另写一份 TypeScript 类型。
- 给人看的报错写在 schema 里，用中文，和现在接口返回的原文一字不差。测试、`docs/deploy.md` 和 README 里引用的是这些原文。

### 错误

- server 的业务错误是 `core/errors.ts` 里的 `AppError`。它带一个种类，不带 HTTP 状态码，因为 server 有两种入口：网页的 HTTP 接口，和 Bot 的工具调用。

  | 种类 | 什么时候用 | 网页接口返回的状态码 |
  |---|---|---|
  | `invalid` | 请求或参数不合法 | 400 |
  | `unauthenticated` | 没登录，或者凭证不对 | 401 |
  | `not-found` | 要找的东西不存在 | 404 |
  | `conflict` | 和现在的状态冲突，比如重名、正在执行 | 409 |
  | `gone` | 链接已经用过或者过期了 | 410 |
  | `too-large` | 超过大小上限 | 413 |
  | `too-many` | 超过个数上限，比如一次任务交付的文件超过 50 个 | 429 |

  种类定义在 `core/errors.ts` 的 `AppErrorKind`，对应的状态码在 `core/http/errors.ts` 的 `STATUS`。
- 用法：service 和 repository 里 `throw new AppError("not-found", "没有这个 Bot")`，routes 和工具的处理函数不接住。
- 这些错误在一处统一转换（Hono 的 `app.onError`、nodebestpractices 2.4）：
  - 网页接口的 `onError` 是 `core/http/errors.ts` 的 `handleError`：把 `AppError` 转成状态码和 `{ error: 原因 }`。其余错误先打日志，再返回 500「server 出错了，请看 server 的日志」。
  - 工具的处理函数把 `AppError` 的原因写进失败的结果，交给模型。
- 数据库的错误码（`23505` 重名、`23503` 外键）在 repository 里换成 `AppError`，service 和 routes 不认识 PostgreSQL 的错误码。

### 测试

- 网页（`apps/web`）不写自动测试，改完手动验证。下面几条说的是其余的包。
- 测试放在被测文件旁边，文件名是 `<被测文件名>.test.ts`，不建 `__tests__` 目录（t3code、outline 的做法）。
  一个被测文件的测试按场景分成几个文件时，场景名写在 `.test.ts` 前面，如 `bots.routes.thinking.test.ts`。
- 需要数据库的测试用 `testing/database.ts` 的 `useTestDatabase()`，每个测试文件一个临时库。
- 要整套 server 的测试用 `testing/app.ts` 的 `testDeps(db)`：它调用 `app.ts` 的 `assemble`，和 `main.ts` 是同一套接线，
  只把模型、加入密钥、文件目录这几项换成测试的。返回值的 `http` 交给 `testing/client.ts` 的 `testClient` 调接口。
- 接口的测试经 HTTP 调接口，断言外部行为。这样拆层、改函数时测试不用跟着改（practica 和 nodebestpractices 推荐的写法）。
- presenter、校验、提示词这类纯函数直接写单元测试。
- server 的每个功能有一个契约测试 `<功能>.contract.test.ts`，放在功能目录里：
  - 只经网页接口、`/ws` 事件、假 runner（`testing/runner.ts`）和任务令牌接口来测，不直接调用 service 和 repository；
  - 逐字断言报错原文、几处校验的先后和发出的事件，把对外的行为固定下来；
  - 改内部结构（拆文件、换分层、挪函数）时用它确认行为没变：改完它还通过，对外的行为就没变。

  bots 最先拆，没有单独的契约测试，它的接口测试（`bots.routes*.test.ts`）起同样的作用。
- 端到端测试起真的 runner 进程，模型用 pi 的 faux 模型，不需要网络和凭证：
  - 文件名是 `*.e2e.test.ts`，放在对应的功能目录里，如 `features/skills/skills.e2e.test.ts`、`features/files/deliverables.e2e.test.ts`；
  - 跨多个功能的（如 `m0.test.ts`）放在 `testing/`。

### 注释

沿用 AGENTS.md 的「注释」一节：只用中文，每个源文件开头写模块说明，每个导出前写 JSDoc。

## 3. server

### 目录

```text
apps/server/src/
├── main.ts              进程入口：读配置、连数据库、启动 HTTP 和 WebSocket、开始和停止后台的工作、拉起本机 runner
├── app.ts               装配：assemble 按依赖顺序建好各功能的 service，createApi 挂上 routes，把工具登记表交给 hub。
│                        main.ts 和测试（testing/app.ts 的 testDeps）共用 assemble，测试不自己再拼一遍
├── tools.ts             由 server 执行的 Bot 工具的登记表，一种一行；处理函数在各功能的 *.tool.ts 里
├── job-context.ts       下发任务时由各功能提供的字段，一种一行。由 app.ts 交给 runs，功能不 import 它
├── core/                不认识任何具体功能；需要业务能力时（比如用 cookie 认成员），由 app.ts 把函数传进来
│   ├── db/
│   │   ├── client.ts    连接、检查版本、执行迁移；Db、Executor（Db 或事务对象）类型；byBytes（按字节排序）、
│   │   │                pgErrorCode（按错误码认数据库错误）、pgConstraint（按约束名认数据库错误，一张表有几个外键时分清是哪一个）
│   │   └── schema/      表定义，一组相关的表一个文件：account、machines、bots、chats、routines、settings、files、skills、connections；
│   │                    columns.ts 是这些文件共用的列写法；index.ts 汇总，给 Drizzle 和 drizzle-kit 用
│   ├── http/            env.ts（ApiEnv、当前成员）、cookie.ts（登录会话的 cookie）、server-url.ts（server 地址的推断）、
│   │                    body.ts（请求体和查询参数的 zod 校验：parseBody、parseQuery）、errors.ts（handleError：AppError 转状态码）、
│   │                    runner-job.ts（任务令牌鉴权）
│   ├── ws/              sockets.ts（/ws 和 /ws/runner 两个入口）、events.ts（推给网页的事件）
│   ├── hub/             hub.ts：runner 的连接、任务下发与事件汇总、任务令牌、按 tools.ts 的表分发 call
│   ├── llm/             llm.ts：和 pi 打交道的代码只在这里：凭证和模型目录、模型转发、网页登录，
│   │                    以及 runPiAuth（minibot auth 经它调 pi 自己的 auth 命令）
│   └── errors.ts        AppError
├── features/            一个功能一个目录（见下面两张表）
├── cli/                 终端子命令：auth.ts（minibot auth：用法和参数检查，调 pi 的一步在 core/llm 的 runPiAuth）、
│                        reset-password.ts（minibot reset-password）、service.ts（--install-service）
└── testing/             只给测试用：database.ts（临时数据库）、client.ts（测试客户端）、runner.ts（假 runner、假的 WebSocket）、
                         models.ts（假模型）、app.ts（testDeps）、mcp-fake.ts（假 MCP 服务），和跨多个功能的端到端测试 m0.test.ts
```

### 分层

一个功能目录的样子（照 n8n 的 `modules/favorites/`）：

```text
features/bots/
├── bots.routes.ts       Hono 子应用：校验请求，调 service，回 JSON
├── bots.service.ts      业务规则、开事务、发事件
├── bots.repository.ts   Drizzle 查询，接收 Executor，返回行
├── bots.presenter.ts    把行转成 protocol 的 Bot
└── *.test.ts
```

| 层 | 负责 | 不做 |
|---|---|---|
| routes | 用 schema 校验请求体、路径参数和查询参数，调 service，用 `c.json()` 回结果。处理函数直接写在路径后面，这样参数类型能推断出来（Hono 的 Best Practices） | 查库、拼返回类型、判断业务规则 |
| tool | 拿到已经校验过的工具参数，调 service，把结果写成给模型看的文字 | 同上 |
| service | 要查库或看 hub 才能判断的规则（重名、机器在不在、有没有任务在跑）；事务的范围；和 hub、事件、别的功能协调；写成功后发事件 | import `hono`、`drizzle-orm`、表定义；写状态码 |
| repository | Drizzle 查询，返回行或计数；把数据库错误码换成 `AppError` | 业务规则、发事件、拼 protocol 类型 |
| presenter | 把行（以及 hub 里的实时状态这类额外参数）转成 protocol 的类型。`Date` 转毫秒只在这里做 | 查库、调 service |

依赖只往一个方向走：

```text
main.ts → app.ts → routes、tool → service → repository、presenter → core
```

- `core/` 不 import `features/`。
- 功能之间可以调用别的功能的 service 和 presenter，比如 bots 用 chats 的 service 替 Bot 发一条消息、用 `presentMessage`。不能调用别的功能的 repository：repository 可以查任何表，但只能被本功能的 service 调用。
- 跨功能的写入要和本功能的写入在同一个事务里时，别的功能的 service 提供收 `tx` 的函数：只写库、不发事件，调用方在事务提交之后再发。
  比如 Bot 更换工作环境时改 `bots` 表和插那条消息在一个事务里：bots 的 service 开事务，自己的 `updateBot(tx, …)` 和 chats 的 `messages.write(tx, …)` 都收这个 `tx`，提交后再 `messages.publish(message)`。
- 功能之间 import 的只有别的功能的类型、presenter 和纯函数模块（如 machines 用 chats 的 `shownStatus`、routines 用 settings 的 `parseTimezone`）。
  别的功能的 service 实例由 `app.ts` 交进来；只用到它一两个动作时只交函数，比如 bots 的 `exclusive: runs.exclusive`。

### 各层的写法

- **repository**：
  - 模块里导出 async 函数，第一个参数是 `db: Executor`（`core/db/client.ts`：`Db` 或事务对象），不写成类。返回 Drizzle 推断出的行类型，或者只选几列的对象。
  - 行的类型在 repository 里导出（如 `BotRow = typeof bots.$inferSelect`），presenter 从这里引类型。
  - 数据库的错误码在查询后面接 `.catch` 换掉，别的错原样抛出：

    ```ts
    function rejected(error: unknown, name: string | undefined): never {
      const code = pgErrorCode(error);
      if (code === "23505") throw new AppError("conflict", `已经有一个叫「${name}」的 Bot 了，换一个名称`);
      if (code === "23503") throw new AppError("not-found", "没有这台机器");
      throw error;
    }

    export async function updateBot(db: Executor, id: string, changes: BotChanges): Promise<boolean> {
      const updated = await db
        .update(bots)
        .set(changes)
        .where(eq(bots.id, id))
        .returning({ id: bots.id })
        .catch((error: unknown) => rejected(error, changes.name));
      return updated.length > 0;
    }
    ```

- **service**：
  - 用工厂函数 `createBotsService(deps)` 返回一个对象，`deps` 里显式列出要用的东西，比如 `db`、`hub`、`events`、别的 service，以及 `app.ts` 交进来的别的功能的函数。类型写成 `BotsService = ReturnType<typeof createBotsService>`。
  - 不用 DI 容器，也不用类（lobehub、outline、practica、pi 都是手工接线）。
  - 要看模型目录、查库才能判断的规则在这里，抛 `AppError`。
  - 事务在 service 里开，事务对象传给各个 repository 函数（immich、n8n 的做法）；事件等事务提交之后再发：

    ```ts
    const note = await db.transaction(async (tx) => {
      if (!(await updateBot(tx, id, changes))) throw new AppError("not-found", "没有这个 Bot");
      if (!moving) return undefined;
      return messages.write(tx, { chatId: current.chatId, botId: id, part });
    });
    events.publish({ type: "changed", resource: "bots" });
    if (note) messages.publish(note);
    ```

- **presenter**：
  - 写成 `presentBot(row, extra)` 这样的纯函数。一种 protocol 类型只有一个 presenter，HTTP 响应、`/ws` 事件、工具结果都用它（outline 的 presenters、immich 的 `mapXxx`）。
  - 行里没有的东西作为参数传进来：`presentBot(row, { chatId, running })` 的 `running` 来自 hub；`presentMessage(row, { parts, run, attachments })` 里执行中的回复在 `features/chats/live-runs.ts` 的内存里。
  - 同一种类型的几种变体，用参数或组合来区分，不复制一份。
- **routes**：
  - 写成 `createBotsRoutes(bots)` 这样的函数，返回 `new Hono<ApiEnv>()`，处理函数链式写在路径后面。参数只有它用得到的 service，没有包含一切的依赖对象。
    任务令牌接口（`/api/runner/…`）的 routes 另收 `hub`，处理函数第一步用 `core/http/runner-job.ts` 的 `runnerJob(c, hub)` 认出是哪个任务。
  - 请求体用 `core/http/body.ts` 的 `parseBody(c, schema)`，查询参数用 `parseQuery(c, schema)`，schema 来自 `@minibot/protocol/api`；当前成员用 `core/http/env.ts` 的 `currentMember(c)`。
  - 一个功能有几种资源时，一种资源一个 routes 文件（settings 有 `settings.routes.ts` 和 `providers.routes.ts`）。

    ```ts
    export function createBotsRoutes(bots: BotsService) {
      return new Hono<ApiEnv>()
        .get("/bots", async (c) => c.json((await bots.list()) satisfies Bot[]))
        .patch("/bots/:id", async (c) => {
          const memberId = currentMember(c).id;
          const body = await parseBody(c, updateBotBodySchema);
          return c.json((await bots.update(c.req.param("id"), body, memberId)) satisfies Bot);
        });
    }
    ```

- **请求体和查询参数的校验**：`parseBody` 读 JSON，不是一个对象时 400「请求体必须是一个 JSON 对象」；`parseQuery` 读查询参数，值都是字符串，要数字时由 schema 自己转。
  两者都用 schema 校验，不通过时抛 `AppError("invalid", 原因)`。
  原因是第一个不合格的字段的第一条原因，按 schema 里字段的先后，所以 schema 里字段的先后就是报错的先后：调换字段的顺序会改变报错，契约测试固定着几处校验的先后。
  只看请求体就能判断的写进 schema；要看模型目录或查库的（模型接入了没有、机器在不在、重名）不写进 schema，由 service 判断。
  因此同一个请求体里 schema 能查出的错和 service 才查得出的错同时存在时，先报 schema 的。
- **tool**：写成 `routineTool(routines)` 这样的函数，返回处理函数，在 `tools.ts` 里登记。

### 装配（`app.ts`）

- `assemble(config)` 按依赖顺序建好全部模块，返回 `App`：
  - 装配出来的模块 `Modules`：各功能的 service，以及 `db`、`hub`、`events`、`serverUrl`；
  - `/ws` 认网页连接的 `authenticate`；
  - 挂好全部路由的 HTTP 应用 `http`。

  它只建对象，不开始后台的工作，也不监听端口。依赖的先后写在 `app.ts` 开头。
- `main.ts` 读配置后调用 `assemble`，关闭上次中断的任务和设备操作，排定时、连接 MCP、恢复聊天软件收发、清理文件。启动 HTTP 和三个独立的 WebSocket 通道，再拉起主机工作环境。主机与额外工作环境分别登记，旧团队加入密钥没有登记权限。
  测试的 `testDeps` 调用同一个 `assemble`，只换 `AppConfig` 里的几项。
- `createApi(deps)` 在 `/api/*` 下按 cookie 认登录会话。例行任务的 `/hook/:token` 校验随机串，聊天软件的 `/im-hook/:bot/:platform` 按平台校验签名或令牌。
  每个功能的 routes 只收自己的 service，如 `createBotsRoutes(deps.bots)`。
- 加一个功能：在 `assemble` 里建它的 service（`deps` 里显式列出依赖），放进 `Modules`，在 `createApi` 的 `routes` 里加一项。
- `core/` 要用业务能力时由这里把函数传进去，比如 `/ws` 握手时按 cookie 认成员要查账号，`assemble` 给出 `authenticate`，`main.ts` 把它交给 `mountSockets`。

### 功能目录

| 功能 | routes | tool | service | repository | presenter | 不碰数据库的模块 |
|---|---|---|---|---|---|---|
| `account/` | session、invites、members、password | — | account | account | account | passwords（密码哈希和随机串） |
| `bots/` | bots | — | bots、host-bot、workspace | bots | bots | — |
| `chats/` | chats、messages、reads | — | chats、messages、reads、runs、dispatch、delegation、history、streaming、finish | chats、messages、reads、runs、history | chats、messages、runs | prompt（提示词的拼法）、live-runs（执行中的任务和写库队列） |
| `im/` | im（含平台回调入口） | im | im、scan、inbox、delivery | im、queue | im | channels、adapter、transport、各平台适配器及扫码授权 |
| `machines/` | machines | — | machines、machine-auth、persist | machines | machines | host-runner（主机工作环境的参数和环境变量） |
| `devices/` | devices | — | identity、operations、access、grants、transfer | identity、operations | operations | 配对与策略、按次决定、回执和短期中转 |
| `files/` | files、deliverables、uploads | — | files、deliverables、attachments | files、deliverables | files、deliverables | mime（按内容判断类型）、file-name（附件文件名的清洗） |
| `skills/` | skills | skill | skills | skills | skills | rules（按 Agent Skills 规范校验、解析上传的请求体） |
| `connections/` | connections | mcp、mcp-tool | connections、pool（进程里和 MCP 服务的连接） | connections | connections | mcp-client（MCP 客户端）、rules（名称和设置的检查、`${secret:…}` 的展开） |
| `routines/` | routines（含 webhook 入口 `/hook/:token`） | routine | routines、scheduler（定时和触发） | routines | routines | schedule（cron 和时区换算）、webhook（请求内容和发进对话的文字） |
| `team-memory/` | team-memory | team-memory | team-memory | team-memory | team-memory | — |
| `settings/` | settings、providers | — | settings、join-key、providers | settings | settings | timezone（时区名的校验） |

表里只写了文件名的前半部分：分层的文件是 `<名字>.<层>.ts`，例如 `features/chats/runs.service.ts`；不碰数据库的模块是 `<名字>.ts`，例如 `features/chats/prompt.ts`。
- 一个文件太大时按职责再拆，只要遵守上面的分层就行。chats 的任务就拆成了几个 service：`runs` 是对外的那一层，`dispatch` 唤醒和派发，`history` 找背景，`streaming` 流式推送，`finish` 结束时落库，每个文件开头写着自己的规则。
- [群聊和协作](architecture/20-group-chat.md)里，`group-selection` 判断接收人，`group-delivery` 逐群排序并复核设置，`launch` 统一创建执行、回复和首条输入。`delegation` 检查双方资格、派发和去重，`handoffs` 处理公开交接与后续汇总。判断模型和同事工作期间都不持有全局派发锁。
- `sources` 读取固定业务来源，复用飞书应用凭证。`routines` 负责调度、发生记录与补跑。网络请求在事务外进行，需要派发时把 `prepareWatch` 返回的 `commit(tx)` 与发生记录放在同一事务，领取失败一起回滚。
- `im` 在事务中核对草稿版本、目的地、接入与绑定，确认后走原投递队列。`usage` 记录接话判断、聚合模型用量并在删除时保留计量。`briefing` 只读，各模块通过 `app.ts` 传入待处理摘要。详情和操作都交回原模块。
- 功能目录里还有测试：每个功能的契约测试 `<功能>.contract.test.ts`（bots 除外，见第 2 节「测试」），chats、connections、files、routines、skills、team-memory 有端到端测试 `*.e2e.test.ts`。

## 4. runner

完整调用图、引擎替换、权限和恢复规则见 [Runner 可选能力架构](architecture/17-runner-capabilities.md)。组件由部署者在运行它的机器上管理，[安装步骤](deploy.md#410-可选组件)与设备配对分开。

```text
apps/runner/src/
├── main.ts          按子命令选择工作环境、设备或组件管理入口
├── workspace-main.ts 读工作环境凭证、装配可选能力、连接 Server，退出前停止任务
├── device/          设备身份、策略、目标核对、浏览器登录与摘录确认、Git 与 Office 读取、回执
├── bin.ts           可执行文件 minibot-runner 的入口
├── connection/      和 server 的连接
│   ├── connection.ts  握手、断线重连、收到 welcome 后补发发件箱、按种类分派 server 发来的消息
│   └── calls.ts       由 server 执行的工具调用：call/result，重连后重发
├── jobs/            一次任务
│   ├── job-state.ts   并发任务的状态和各自的发件箱，状态怎么变写在文件开头
│   ├── jobs.ts        处理 job、steer、abort、ack：准备、交给 pi 执行、报回 done
│   ├── pi.ts          Pi Durable 循环、模型转发、重试、工具和压缩，唯一的 Pi SDK 接入点
│   ├── context.ts     逐次估算窗口和记录真实用量
│   ├── progress.ts    比较公开工具的调用和结果，识别重复轮次
│   ├── recovery.ts    按站点和原身份保存待确认事件与可恢复任务
│   ├── durable-events.ts  协调检查点与发件箱，防止补发时重复展示步骤
│   ├── sessions.ts    会话文件和上下文压缩
│   └── prompt.ts      把内置技能正文和本次任务的资料拼在一起；prompt.snapshot.txt 是测试样例
├── skills/          files.ts 读 Markdown，builtin.ts 提供内置技能和压缩提示词
├── tools/           文件、命令和公开网页索引查询
│   ├── bash.ts  read.ts  write.ts  edit.ts
│   ├── results.ts     按会话存取网页和本地原文，目录在工作区之外
│   ├── shared.ts      共用的零件：ToolDef、截断过长的输出、解析路径、同一个文件上的写入排队
│   └── tools.ts       登记处
├── features/        每条功能的工具和开始前的准备，一条功能一个文件；features.ts 是登记处
│                    office.ts  browser.ts  computer.ts  device.ts  doc.ts  deliver.ts  im.ts
│                    mcp.ts  history.ts  results.ts  team-memory.ts  skill.ts 等
├── capabilities/    模型工具和底层引擎之间的接口、操作规则与适配器
│   ├── index.ts       逐任务创建可用能力
│   ├── office/         Office 文档编辑、渲染、转换与公式重算
│   ├── browser/        Browser Use 独立会话、元素引用与站点限制
│   └── computer/       ComputerDriver 接口、原生程序调用和单窗口结果校验
├── runtime/         通用子进程、stdio MCP、生命周期和公网地址检查
├── machine/         本机的数据：home.ts（数据目录、机器凭证）、
│                    memory.ts（Bot 记忆同步）、workspace.ts（工作区、下载的资源和设备文件副本）
└── cli/             运行入口参数、服务安装、组件管理和启动状态检查
    ├── component-doctor.ts  只在本机显式调用 Office 或 Mac 设备的自检、授权引导
    ├── computer-component.ts  安装、验证和定位受管理的 Mac 原生应用
    └── computer-release.ts    构建时固定可选组件清单
```

- `connection/` 和 `jobs/` 互相不 import。`workspace-main.ts` 先建连接，把 `send`、`calls.request` 和能力工厂交给 `createJobs`，再把任务处理函数交给 `connect`。
- 并发任务的状态集中写在 `jobs/job-state.ts`（n8n 的 `task-state.ts`）：一个任务从收到 `job` 到收到 `ack` 经过哪几步、发件箱怎么编号和补发，写在这个文件的开头。
- 一个工具一个文件，导出参数 schema、说明文字和执行函数（合在一个 `ToolDef` 里），再在一处登记（pi 的 `core/tools/`）。
- `features/` 里的功能之间不互相引用。Bot 记忆（`machine/memory.ts`）不是一条 `Feature`：由 `jobs/jobs.ts` 在任务开始和结束时同步。`features/team-memory.ts` 还提供 `memory_search`，按关键词读取 Bot 和团队的完整记忆。
- 可选工具从 `FeatureContext` 取得任务实例。能力的 `index.ts` 实际装配驱动并公开接口，跨能力只引用这个入口。具体引擎的 SDK 与参数只出现在适配器中。不要把模型参数当成本地程序、启动选项或脚本。
- `ToolDef.policy` 声明顺序、重放和可见性。默认不自动重放。共享记录的可见性还受协议包中 `tool-metadata.ts` 的约束。新增工具同时测试正向流程、无权限、取消、恢复和清理。
- Bot 的命令由 `tools/bash.ts` 直接启动，设备文件和命令使用 `device/process.ts`，可选组件使用 `runtime/process.ts`。本地 MCP 只接收已选定的程序与参数，团队远程 MCP 连接仍归 Server 管理。
- 文件、交付、技能打包和文档都经 `machine/workspace.ts` 定位路径，相对路径从 Bot 工作区开始，绝对路径不限制。设备文件副本放在工作区旁边的 `device/`，不要移进工作区，否则搜索命令会把个人设备的内容带进共享记录。Office 的系统隔离由 `runtime/isolation.ts` 判断。设备只接收指定操作，执行前复核本机策略与实际目标，无法确认结果时查询回执，禁止自动重做。
- Server 在派发和每次设备操作时校验当前来源、工作环境、模型和接收对话。成员、例行任务和分派分别处理。共享消息只存可公开的设备状态，审批详情按所有者查询。文件内容使用独立的受限上传和任务下载接口。
- 电脑工具从工作环境经 Server 到成员设备。只有设备端能调用 `ComputerDriver`。`apps/computer-use/macos` 自己构建 Minibot Computer Use.app，负责单窗口检查、系统授权与每步弹窗。Swift 不读团队凭证和设备配对信息。原生程序与 Runner 只交换一条请求和一条回执。完整过程见[电脑操作](architecture/17-runner-capabilities.md#computer-use)。
- 开发版按 `pnpm test:computer`、`pnpm build:computer`、`pnpm build`、`pnpm build:runner darwin-arm64` 的顺序构建。前两步仅需要电脑组件时执行。CLI 和独立 Runner 编译时读取同一份清单，启动后不信任外部传入的清单。正式分发步骤见[原生构建和公证](../apps/computer-use/macos/README.md)。
- 版本号由 `workspace-main.ts` 从 `#package.json` 读取，Node、tsc、tsdown 和 Bun 都支持。

### 模型请求和任务恢复

- `steer` 携带成员消息编号。Server 按同一顺序处理插话登记与任务收尾。Runner 在附件准备前确认接收，以同一编号提交给 Pi Durable，在会话记录落盘并开始模型请求时确认使用。未收到使用回执时，后续任务只把原消息当待核对的背景。旧任务的授权不会转移。
- 系统提示、工具定义、图片、历史和结果分开估算。最近一次主请求的实际用量用于校正，压缩后重算。统计里不存原文。`jobs/pi.ts` 在模型请求前处理可回读的旧摘录，只有摘要完整且留得下最新消息时才推进压缩位置。
- 公开工具的长结果在返回编号前落盘或写入数据库。模型看到摘录，成员在工作记录里按段查看原文。`read_result` 按 Bot、会话和当前授权回读。`session_search` 的访问范围由 Server 根据任务来源和当前群聊设置确定。技能草案由 `features/skills/drafts.service.ts` 校验并交给原发起人确认。

### 提示词

每次任务由 `jobs/prompt.ts` 按窗口预算依次放入内置技能正文、运行环境、成员安装的技能清单，最后放入职责说明、团队记忆和 Bot 记忆的原文。通用规则由 runner 自动加载。模型主动取用成员技能时，仍按归属和名称调用 `skill` 的 `use`。

`jobs/pi.ts` 用 `Harness.open` 运行 Pi Durable。默认重试只在这层启用。任务仅加载内置工具和受信资源，不自动发现本机扩展、包和上下文。内置 `find-skills`、`grill-me`、`minibot-doc` 与当前任务授权的成员技能按需使用。Server 只从新正文识别技能命令，通过 `job` 或 `steer` 传递名称。工作环境按任务令牌下载成员技能，只注册到当前会话。

- **通用规则写进 `apps/runner/skills/minibot/SKILL.md`**。职责由成员指定，内置技能只写通用的任务处理、回复、指令来源、凭证保护和各项功能的使用时机。修改后重启源码运行的 runner，发布时重新构建。
- **详细做法放进同目录的 `references/`**。添加参考文件时，在 `SKILL.md` 写明什么时候读，在 `src/skills/files.ts` 登记。模型用 `skill` 的 `reference` 动作传入完整相对路径，例如 `references/memory.md`。runner 只查内置文件表，不访问成员技能目录或 server。
- **压缩模板独立放在 `apps/runner/skills/summary.md`**，只给摘要会话用。源码运行时按模块地址读取 Markdown，tsdown 和 Bun 构建时通过同一个 `loadFiles()` 把文件内容内嵌到 `MINIBOT_BUNDLED_SKILL`。
- **一条规则只写一处。** 工具的参数、限制和调用结果跟着工具实现维护，路径和行数上限由运行环境提供。
- **固定的在前，会变的在后。** 前面没变的部分，模型服务可以复用缓存（Orca 的规则在前、`SOUL.md` 和 `MEMORY.md` 在最后）。
- **资料是别人写的文字**，用 `quoted` 放进标签，原文不能提前结束标签（Orca 的 `fenceQuotedText`，T3 Code 的 `folderLabel`）。Bot 记忆最多放 `NOTES_LINES_MAX` 行，目前为 200。两份记忆与技能目录各自另有字节预算。
- **写具体的做法，不写「请仔细」「务必认真」。** 规则后面能带一句原因或例子时带上。

改提示词时：

1. 改之前先跑一遍 `pnpm eval:prompt`，留作对照。它用真实模型把固定的场景各跑几遍（`apps/server/src/testing/prompt-eval.ts`），要花模型的钱，结果有波动，差一两次不说明问题。Bot 执行的是真命令，所以 runner 一定在 `testing/sandbox.ts` 的隔离里跑（只有 macOS 有），不要为了省事绕开：没有隔离时，评测里的 Bot 自己找到并改动过这台机器上的真实文件。
2. 改完跑 `UPDATE_PROMPT=1 node --test apps/runner/src/jobs/prompt.test.ts` 重写快照，在 diff 里看模型实际看到的文字变了什么，和代码一起提交。
3. 固定的说明有长度预算（`prompt.test.ts` 的 `LENGTH_MAX`）。超过时先删，不要直接调高。
4. 再跑一遍 `pnpm eval:prompt` 比较。两边都会跑到的场景已经全对时，看不出变好，只能看出有没有改坏。要拿同一套场景跑旧版本，把旧的 runner 取到别处：`mkdir -p /tmp/old && git archive <提交>:apps/runner | tar -x -C /tmp/old && ln -s "$PWD/apps/runner/node_modules" /tmp/old/node_modules`，再用 `EVAL_RUNNER=/tmp/old/src/bin.ts pnpm eval:prompt`。真实使用中发现 Bot 做错的事，先加成一个场景，确认旧的提示词会做错，再改。

需要对比 MCP 清单策略时，单独运行 `EVAL_ONLY=工具发现 EVAL_RUNS=1 pnpm eval:prompt`。这一组用 94 个合成工具，覆盖明确名称、中文意图、同名连接工具、跨连接查询、无需工具和中途撤权。评测只替换测试 Server 的连接服务，运行中的工具选择和回复由真实模型完成。用 `EVAL_RUNNER` 指向另一份 Runner 做对照。临时目录里的 JSON 保存实际执行的连接调用、模拟写入和拒绝次数、请求数、缓存读写、用量和耗时。比较输入总量时把 `usage.input`、`usage.cacheRead`、`usage.cacheWrite` 相加。不要用一次对照推算长期费用。

## 5. web

```text
apps/web/src/
├── main.tsx  routes.tsx  index.css
├── pages/            路由组件：取数据、处理跳转，把数据和回调交给 views
│   ├── auth/         登录前的几页：gate（按登录状态分流）、setup、invite、reset
│   ├── shell.tsx     登录后的外框：/ws 连接、通知，以及组件里很多处要用的 Provider
│   └── use-*.ts      几个页面共用的取数据（use-conversation.ts：对话页和群聊页）
├── views/            页面的界面：只接收数据和回调，正式页面和设计稿共用；子目录和 pages/ 对应
│                     （auth/、bot/、chat/、settings/、library.tsx 和 machines.tsx）
├── components/
│   ├── ui/           从 shadcn/ui 拷进来的组件
│   ├── graphics/     图标、logo、Bot 头像：全站只有这里能写 <svg>
│   ├── layout/       外框、侧栏、页面骨架
│   ├── <领域>/       chat、files、models、bots 等领域的零件
│   └── *.tsx         不属于任何领域的通用零件
├── lib/              不含界面的代码，按领域分，目录名和 server 的 features 一致
│   ├── <领域>/       queries.ts（查询键和 queryOptions 写在一起），以及这类资源的纯函数
│   │                 （account、bots、chats、machines、files、skills、connections、routines、team-memory、settings；
│   │                 另有 notify：浏览器通知，server 没有对应的功能）
│   ├── live/         /ws：会重连的连接、事件怎么合进缓存的纯函数、接到 QueryClient 上
│   ├── text/         和业务无关的文字处理：时间格式、中英文空格、markdown、时区
│   └── *.ts          全站共用：api.ts（唯一发请求的地方）、errors.ts（请求失败的错误和给人看的原因）、
│                     query-client.ts、paths.ts、theme.ts 等
└── design/           设计稿：假数据和模拟的 Bot 执行
```

- `pages/` 取数据，`views/` 只显示。设计稿给 views 喂假数据就能跑起来，所以 views 和 components 不能直接取数据。这一条是我们自己的业务要求：bulletproof-react 让功能组件自己取数据，这一点我们不照搬。
- 很多处都要、又不便一层层传的数据，由页面经 Provider 放进来，组件只读 Provider：每个 Bot 选的头像（`BotLooksProvider`）、预览文件时怎么取文字内容（`FileTextProvider`）。登录后的外框（`pages/shell.tsx`）放真的，设计稿的外框放假的。
- 每个领域的查询写成一个 query factory：只有查询键的条目用来分层和作废缓存，叶子条目用 `queryOptions` 生成（TanStack Query 官方文档、TkDodo 的「The Query Options API」）。没有集中放查询键的文件。
  - 写法：`lib/<领域>/queries.ts` 导出 `<领域>Queries`，如 `botQueries.list()`、`chatQueries.messages(chatId)`；只有键的条目叫 `all` 或 `allXxx`，如 `skillQueries.all()`、`chatQueries.allMessages()`。修改（`useXxx()`）写在同一个文件里。
  - 键的值不按领域加前缀，用资源本身的名字，如设置这个领域的两个键是 `["settings"]` 和 `["providers"]`。`changed` 的每种资源作废哪个键，写在 `lib/live/events.ts` 的一张表里。
- 会发请求、读写缓存的 hook 也只给 `pages/` 用（`chats/use-read-tracking.ts`、`notify/use-notifications.ts`、`settings/use-model-login.ts`），lint 按文件名列出它们。
- `/ws` 推来的事件由纯函数合进缓存，形式是 `(旧数据, 事件) => 新数据`（t3code 的 `shellReducer`、outline 的 WebsocketProvider）。
- 只给一个组件用的纯逻辑，放在这个组件旁边的 `<组件名>.logic.ts`（t3code 的做法）。
- 依赖方向：
  - `lib/` 不引用 `components/`、`views/`、`pages/`；
  - `views/`、`components/` 不引用取数据的代码；
  - 正式代码不引用 `design/`。

## 6. protocol

```text
packages/protocol/src/
├── index.ts             包入口 @minibot/protocol：common 和 runner 的导出（fields.ts 除外）
├── common/              runner 的消息和网页的接口都用到的定义
│   ├── thinking.ts      思考强度
│   ├── job-status.ts    任务结束时的状态
│   ├── tool-metadata.ts 内置工具及共享记录可见范围
│   ├── files.ts         单个文件的大小上限、一条消息最多几个附件
│   └── fields.ts        各个 schema 共用的写法：looseObject、有内容的字符串、非负整数。只在本包里用
├── runner/              runner ↔ server
│   ├── handshake.ts     协议版本、hello、welcome、拒绝的原因
│   ├── job.ts           job、steer、abort
│   ├── events.ts        event、done、ack
│   ├── call.ts          call、result
│   ├── office.ts  browser.ts    本地工具参数
│   ├── device.ts        设备通道、策略及电脑操作
│   ├── routine.ts  skill.ts  mcp.ts  team-memory.ts  im.ts
│   │                    由 server 执行的工具各自的参数；mcp.ts 里还有连接工具交给模型时的名字
│   ├── http.ts          任务令牌的 HTTP 接口：交付成果、上传和取用技能、下载附件
│   └── messages.ts      两个方向的消息，parseRunnerMessage、parseServerMessage
└── api/                 网页 ↔ server：一类资源一个文件
    ├── index.ts         包入口 @minibot/protocol/api
    ├── endpoints.ts     Api、RawApi：全部 HTTP 接口，和全部接口通用的约定
    ├── ws.ts            /ws 上 server 推的事件和网页发的消息
    ├── fields.ts        请求体的 schema 共用的写法：文字字段（textField）。只在本包里用
    └── account.ts  bots.ts  chats.ts  messages.ts  machines.ts  files.ts  routines.ts
        skills.ts  connections.ts  team-memory.ts  settings.ts  providers.ts  im.ts  im-platforms.ts
        briefing.ts  usage.ts
```

- 一个领域一个文件（t3code 的 `packages/contracts`）。测试放在被测文件旁边。
- 跨目录用 `#common/*`、`#runner/*`，同目录用 `./`。`api/` 里的文件只引用同目录的文件和 `common/`，所以没有 `#api/*` 别名。
- 当前协议 8。工作环境用 `/ws/runner`，设备用 `/ws/device` 和 `runner/device.ts` 两个方向各自的严格 schema，版本不一致明确拒绝。网页用 `/ws`。凭证、令牌、授权和可见事件不可跨通道通用。
- [多设备任务](architecture/18-distributed-devices.md)按设备页的权限请求操作。网页发消息时省略 `deviceTargets`。协议用 `common/device-selection.ts` 校验带有额外限制的请求，Server 在派发、执行和重试时保留并核对原范围。

### 什么写成 schema

- 进程收到、需要校验的数据，写成 zod schema，类型用 `z.infer` 得到：
  - runner 发给 server 的消息、server 发给 runner 的消息，以及消息里的工具参数（`routine`、`source_read`、`team_brief`、`message_bot`、`delegate_task`、`im`、`skill`、`mcp`、`mcp_tool`、`team_memory`）；
  - 任务令牌的 HTTP 接口上传技能的请求体：`runner/http.ts` 的 `skillBundleSchema`。server 的 `features/skills/rules.ts` 的 `parseBundle` 先用它校验写法，再解码 base64 查上限；
  - 网页 ↔ server 的接口（`api/`）：带 JSON 请求体的接口全部有 schema，查询参数同样按接口校验。server 的 routes 用 `parseBody`、`parseQuery` 校验：

    | 文件 | schema | 接口 |
    |---|---|---|
    | `account.ts` | `accountBodySchema`、`loginBodySchema`、`changePasswordBodySchema`、`resetPasswordBodySchema` | 建第一个账号和接受邀请、登录、改密码、用重置链接设新密码 |
    | `bots.ts` | `createBotBodySchema`、`updateBotBodySchema`（头像字段是 `botAvatarSchema`） | 新建、编辑 Bot |
    | `chats.ts` | `createChatBodySchema`、`updateChatBodySchema`、`chatMembershipBodySchema`、`markReadBodySchema` | 创建与管理群聊、加入退出、标记已读 |
    | `messages.ts` | `sendMessageBodySchema`、`groupMentionSchema`、`messagesQuerySchema`（查询参数） | 发消息、提及成员、分页取消息 |
    | `machines.ts` | `renameMachineBodySchema` | 旧工作环境改名 |
    | `devices.ts` | `updateDeviceSchema`、`deviceDecisionSchema`、`deviceGrantSchema` | 设备策略、审批和限定授权 |
    | `im.ts` | `imCredentialsSchema`、`scanPlatformSchema`、`imPinSchema`、`imApprovalSchema`、`imReplySchema`、`imDraftDecisionSchema` | 接入聊天软件、确认群、回复原群和处理外发草稿 |
    | `routines.ts` | `updateRoutineBodySchema`、`routineHistoryQuerySchema` | 启用停用和读取执行记录 |
    | `usage.ts` | `usageQuerySchema`、`usageReminderSchema` | 查询用量、设置月度提醒 |
    | `connections.ts` | `fillSecretBodySchema` | 在凭证卡片上填凭证 |
    | `settings.ts` | `updateSettingsBodySchema` | 改默认模型和默认时区 |
    | `providers.ts` | `startLoginBodySchema` | 发起模型接入 |
    | `files.ts` | `deliverablesQuerySchema`（查询参数） | 全团队成果的分页 |

- 收到时要校验、但还没有写成 schema 的：
  - 几个单值的查询参数，由 routes 直接检查：`GET /api/skills/:id/file` 的 `path`、`GET /api/files/:id` 的 `inline`、runner 取用技能时的 `owner`；
  - 网页经 `/ws` 发来的 `ClientMessage`（接入模型时的回答和取消），由 server 的 `core/ws/events.ts` 的 `parseClientMessage` 逐个字段检查。

  文件的上传（成员上传附件、runner 交付成果）请求体是文件的原始内容，文件名等写在请求头里，不用 schema 校验。
- 只由 server 产生、收的一方不校验的响应和推送，保持 TypeScript 类型，比如 `Bot`、`Message`、`ServerEvent`、`DeliverResponse`。
- schema 叫 `xxxSchema`，类型叫 `Xxx`，都从包入口导出。消息和字段的含义写在 schema 的 JSDoc 里，类型的 JSDoc 指过去。
- 入口解析函数（`parseRunnerMessage`、`parseServerMessage`）用 schema 实现，对外的函数名和行为和改用 zod 之前一样。

### 和 zod 默认行为不同的地方

下面几处 zod 默认的做法和原来手写的校验不一样，schema 里按原来的行为写：

| 地方 | zod 默认 | 这里的写法 |
|---|---|---|
| 没列出的字段 | `z.object` 去掉它们 | `fields.ts` 的 `looseObject`：运行时就是 `z.looseObject`，原样留着；推出的类型和 `z.object` 的一样，不带 `[k: string]: unknown`。`JobModel` 的类型要带上其余字段，后面接 `.catchall(z.unknown())` |
| 字符串的长度上限 | `.max(n)` 按 Unicode 码点数 | 在 `refine` 里比 `text.length`（UTF-16 码元数） |
| 不能为空的字符串 | `.trim()` 会把值也改掉 | `fields.ts` 的 `filled`：在 `refine` 里比 `text.trim() !== ""`，不改值 |
| 可以没有的 `unknown` 字段 | `z.unknown()` 要求键存在 | `z.unknown().optional()`，比如 `tool_start.args` |

计数用 `z.int().min(0)`，`z.int()` 只认安全整数，和原来的 `Number.isSafeInteger` 一样，不用特别处理。

网页请求体的文字字段和 runner 的消息不同：原来逐个取字段时就去掉首尾空白再存，所以用 `api/fields.ts` 的 `textField`，它用 `.trim()` 改值；
长度上限同样在 `refine` 里比 `text.length`。

唯一没有照原来做的是键名为 `__proto__` 的字段：zod 不把它复制进结果（复制进去会换掉结果对象的原型），`z.record` 里这个键的值也不校验；原来的校验把它当成普通字段。

### 可选字段

- 用 `.optional()`。它推出的类型是 `?: T | undefined`，和打开 `exactOptionalPropertyTypes` 后现有类型的写法一样。
- 不用 `.exactOptional()`，除非确实要区分「没有这个键」和「值是 `undefined`」。消息经过 JSON，值是 `undefined` 的键发不出去，两者在收到的一方没有区别。

## 7. 用 lint 守住的规定

只写在文档里的约定会慢慢走样，所以下面这些规定写成 lint 规则。研究过的仓库里，有 lint 守着的约定代码都遵守了；只写在文档里的，四个前端仓库全都没守住。

规则一律设成 `error`，不设 `warn`（t3code：warnings fail nothing, so nobody fixes them）。

| 包 | 规则 | 出处 |
|---|---|---|
| 全部 | 跨包引用用包名，不用相对路径指到别的包的 `src/` | 原有约定 |
| 全部 | 注释只用中文；`src/` 里每个文件开头有模块注释、每个导出前有 JSDoc（测试文件不查后两条） | DeepSeek Harness 的注释规范（AGENTS.md「注释」） |
| server、runner、web | 不写 `../` 相对导入，跨目录用 `#` 别名 | twenty 禁止 `../` |
| server | 正式代码里，`drizzle-orm` 和表定义只能在 `features/**/*.repository.ts`、`core/db/**` 里 import；只引类型的不算 | n8n 的 `typeorm-persistence-boundary` |
| server | 正式代码里，`hono`、`hono/**`、`@hono/**` 只能在 `*.routes.ts`、`app.ts`、`main.ts`、`core/http/**`、`core/ws/**` 里 import | nodebestpractices：web 框架只出现在入口层 |
| server | 正式代码里，`*.routes.ts`、`*.tool.ts` 不能 import repository | n8n 的 `no-repository-in-public-api-handler` |
| server | 正式代码里，`core/` 不能 import `features/` | woodpecker 的 depguard |
| server | 正式代码里，pi 的包只能在 `core/llm/**` 里 import；只引类型的也算 | 原有约定 |
| runner | pi 的包只能在 `jobs/pi.ts` 里 import | 原有约定 |
| runner | `features/` 里的功能之间不互相 import | 原有约定 |
| runner | 正式代码仅 `tools/bash.ts`、`device/process.ts` 和 `runtime/process.ts` 能 import `node:child_process` | coder 的 `noExecInAgent` |
| runner | `runtime` 只依赖 Node 和自己。`capabilities` 不依赖任务、功能、连接、CLI 或设备身份。跨能力使用公开入口 | `minibot/runner-layers` |
| server、runner | 两端不能互相导入，包括转出与字面量动态导入 | `minibot/runner-layers` |
| web | `views/`、`components/` 不能 import 取数据的代码：`lib/api.ts`、`lib/query-client.ts`、各领域的 `queries.ts`、`lib/live/`、`@tanstack/react-query`、会发请求的三个 hook，以及 `pages/` | 保证设计稿能跑 |
| web | `lib/` 不能 import `components/`、`views/`、`pages/` | bulletproof-react 的单向依赖 |
| web | 正式代码（`pages/`、`lib/`、`views/`、`components/`）不能 import `design/` | 原有约定 |
| web | 只有 `components/graphics/` 里的 `icon.tsx`、`logo.tsx`、`bot-avatar.tsx` 能写 `<svg>` | 原有约定 |

能用 oxlint 自带的 `no-restricted-imports` 按文件分组（`overrides`）实现的就用它，做不到的写进 `packages/lint-rules`（注释的三条和 `<svg>` 那条）。

- `overrides` 里的同名规则会整个替换前面的配置，后面的段落盖过前面的。所以一个文件落在几段里时，最后那一段要把它该有的限制全部写上，包括全局那条「跨包引用请用包名」。
- Runner 的 `no-restricted-imports` 依次匹配全部文件、功能、Pi 入口与进程启动文件。允许 `jobs/pi-restart.test.ts` 启动独立 Runner 做恢复测试。`minibot/runner-layers` 另行比较导入双方的目录，检查同一能力的内部引用和跨能力调用。
- 「功能之间不互相引用」写成 `["./**", "!./features.ts", "#features/**", "!#features/features.ts"]`：`!` 开头的是例外。测试不在这一段里：功能的测试要引用被测的那个文件（如 `mcp.test.ts` 引用 `./mcp.ts`），这个写法分不出引用的是自己还是别的功能。
- 包名的写法用 `**`，例如 `@earendil-works/**`：`@earendil-works/*` 拦不住 `@earendil-works/pi-ai/oauth` 这样的深层导入。
- web 分四段：`apps/web/src/**` 全部文件；`pages/` 多一条不引用 `design/`；`lib/` 再多一条不引用界面；`views/`、`components/` 多一条不取数据。
  会发请求、读写缓存的 hook 在最后这段里按文件名列出，新写这类 hook 时加进去。

server 的规则管 `apps/server/src/**` 的全部代码，包括根目录的 `main.ts`、`app.ts`、`tools.ts`、`job-context.ts`，以及 `cli/`、`testing/`：
- 全部文件：跨包用包名；不写 `../`。
- 正式代码，也就是 `testing/**` 和 `*.test.ts` 以外的文件，另外守表里 server 的五条：
  - `drizzle-orm` 和表定义只能在 `features/**/*.repository.ts`、`core/db/**` 里 import，只引类型的不算（`allowTypeImports`）；
  - `hono`、`hono/**`、`@hono/**` 只能在 `*.routes.ts`、`app.ts`、`main.ts`、`core/http/**`、`core/ws/**` 里 import；
  - pi 的包只能在 `core/llm/**` 里 import，只引类型的也算；
  - `core/` 不 import `features/`；
  - routes、tool 不 import repository。
- `testing/` 和测试文件只守「全部文件」那两条：它们要直接查表、用 pi 建假模型。
- `overrides` 一共 10 段，后写的盖过先写的：
  - 第一段是 `apps/server/src/**`：「全部文件」那两条，加上正式代码的默认限制，drizzle、表定义、hono、pi 都不许；
  - 中间八段按文件放开它能用的那一项，或者多加一条，其余照抄：`app.ts` 和 `main.ts` 放开 hono；repository 放开 drizzle 和表定义；
    routes 放开 hono，多一条不 import repository；tool 多一条不 import repository；`core/**` 多一条不 import `features/`；
    在这条之上，`core/db/**` 放开 drizzle 和表定义，`core/http/**` 和 `core/ws/**` 放开 hono，`core/llm/**` 放开 pi；
  - 最后一段是 `testing/**` 和 `*.test.ts`，只留「全部文件」那两条。
