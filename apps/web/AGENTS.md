# apps/web

React 19、Vite、TanStack Query、react-router、Tailwind 4。有哪些页面以 [PRD](../../docs/prd/v1-prd.md) 4.8 节为准，长什么样、怎么措辞以 [DESIGN.md](../../DESIGN.md) 为准。通用规则见根目录的 [AGENTS.md](../../AGENTS.md)。

## 目录

结构和依赖方向按 [docs/architecture.md](../../docs/architecture.md) 第 5 节：`pages/` 取数据，`views/` 和 `components/` 只显示，`lib/` 是不含界面的代码。依赖方向由 lint 守着（`.oxlintrc.json` 里 `apps/web/src/...` 的几组 `no-restricted-imports`）。

- `src/main.tsx`：入口，挂上请求缓存和路由。
- `src/routes.tsx`：路由表。新页面在这里登记。组件里拼链接用 `lib/paths.ts`，不手写地址；设计稿的地址在 `design/app.tsx`，和正式地址一一对应。
- `src/pages/`：路由组件。只取数据（TanStack Query）、处理跳转，把数据和回调交给 `views/`。
  - `auth/`：登录前的几页。`gate.tsx` 按登录状态分流（首次访问、登录页、正常页面）；`setup.tsx`、`invite.tsx`、`reset.tsx` 是首次访问、邀请注册、重置密码。
  - `shell.tsx`：登录后的外框和侧栏，挂着 `/ws` 连接和浏览器通知。组件里很多处要用、又不便一层层传的两样也由它经 Provider 放进去：每个 Bot 选的头像（`BotLooksProvider`）、预览文件时怎么取文字内容（`FileTextProvider`）。
  - `use-conversation.ts`：对话页和群聊页共用的取数据，以及交给界面的操作（发送、填凭证、上传附件）。
- `src/views/`：每个页面的界面，只接收数据和回调，不取数据。正式页面和设计稿共用。按页面分：`auth/`、`bot/`（Bot 页的几个标签）、`chat/`（群聊）、`settings/`（含团队记忆、技能和连接）、`library.tsx`（团队和 Bot 共用的资料库）、`machines.tsx`。
- `src/components/`：多个页面共用的零件，同样不取数据。
  - `ui/`：从 shadcn/ui 拷进来的组件。
  - `graphics/`：图标（`icon.tsx`，全部图形在 `icon-glyphs.ts`）、logo（`logo.tsx`，小写 m 加一个圆点，用法见 DESIGN.md 的 Logo 一节）、Bot 头像（`bot-avatar.tsx`，是插画不是图标）。全站只有这三个文件能写 `<svg>`。
  - `layout/`：外框、侧栏、Bot 页的顶栏，以及加载中、没取到、找不到、空状态这几种占位。
  - `chat/`：对话的零件。消息里每种段落怎么显示，在 `part-kinds.tsx` 登记。
  - `files/`：文件卡片、预览弹窗、成果列表。
  - `models/`：接入模型的弹窗、选模型、provider 列表。
  - `bots/` 管理新建、头像、群聊成员、负责人和工作环境展示。`devices/` 为设备页和对话提供同一套私有审批卡片。
  - 根目录：不属于任何领域的通用零件（状态标签、可复制的内容、Markdown、时区选择）。
  - 只给一个组件用的纯逻辑放在它旁边的 `<组件文件名>.logic.ts`，测试是 `<组件文件名>.logic.test.ts`，如 `chat/composer.logic.ts`。`views/` 里也一样，如 `views/chat/chat-menu.logic.ts`。
- `src/lib/`：不含界面的代码，不引用 `components/`、`views/`、`pages/`。
  - 根目录是全站共用的：`api.ts` 是唯一发 HTTP 请求的地方，接口用 `@minibot/protocol/api` 里 `Api` 的键指定，如 `api("PATCH /api/bots/:id", { params, body })`，参数和响应的类型由键推出；出错抛 `errors.ts` 的 `ApiFailure`（状态码加一句可以直接显示的中文），界面用 `errors.ts` 的 `errorText` 取出那句话。表单校验用 `form.ts` 的 `schemaProblem`：按 `@minibot/protocol/api` 里请求体的 schema 检查，取第一条原因，和 server 返回的一字不差。另有 `query-client.ts`、`paths.ts`、`theme.ts`、`use-action.ts`、`use-now.ts` 等。
  - 领域目录，名字和 server 的 `features/` 一致：`account/`、`bots/`、`chats/`、`devices/`、`machines/`、`files/`、`skills/`、`connections/`、`routines/`、`team-memory/`、`settings/`；另有 `notify/`（浏览器通知，server 没有对应的功能）。每个领域的 `queries.ts` 是一个 query factory（`botQueries`、`chatQueries`……）：只有键的条目（`skillQueries.all()`、`chatQueries.allMessages()`）用来分层和作废缓存，其余条目是交给 `useQuery` 的 `queryOptions`（`botQueries.list()`）；修改是同一文件里的 `useXxx()`，成功后改缓存或作废相关的键。查询键没有集中的文件，改键时注意 `lib/live/events.ts` 里 `changed` 事件对应的那张表。领域目录里别的文件是这类资源的纯函数。
  - `live/`：`/ws` 分三层：`socket.ts` 是会重连的连接；`events.ts` 是「事件怎么改缓存」的纯函数，缓存键取自各领域的 `queries.ts`；`live.ts` 把两者接到 QueryClient。新事件的处理加在 `events.ts` 并写测试。
  - `text/`：和业务无关的文字处理：时间格式、中英文空格（`spacing.ts`）、Markdown、时区、shell 命令的高亮。
  - 对话：消息缓存的结构和纯函数在 `chats/messages.ts`。流式增量按帧合并、重取期间的事件重新用一遍，这两处特别处理写在 `live/live.ts` 开头的注释里，改之前先读。
  - 取数据的代码只给 `pages/` 用：`api.ts`、`query-client.ts`、各领域的 `queries.ts`、`live/`，以及会发请求或读写缓存的 hook（`chats/use-read-tracking.ts`、`notify/use-notifications.ts`、`settings/use-model-login.ts`）。`views/`、`components/` 引用它们时 lint 报错。新写这类 hook 时，把它加进 `.oxlintrc.json` 里那条规则的名单。
  - 要被 `node --test` 跑到的模块不能引用 `.tsx` 文件（Node 不认 JSX），模块加载时也不能用浏览器才有的全局对象。引用各领域的 `queries.ts` 没关系：它会带上 TanStack Query 和 React，Node 能加载。导入的写法和别处一样：同目录用 `./`，跨目录用 `#` 别名，`node --test` 也认。
- `src/design/`：设计稿，地址 `/design`。假数据（`fixtures.ts` 等）、模拟 Bot 执行的假后端（`store.ts`）、组件一览（`gallery.tsx`）。界面要的数据和回调由 `app.tsx` 从假数据里取出来传进去，外框里的两个 Provider 也放假的。正式代码（`pages/`、`views/`、`components/`、`lib/`）不引用这里，lint 会拦住。改了组件、token 或界面后，在 `/design` 里看一遍浅色和深色。
- `src/index.css`：设计 token，取值来自 DESIGN.md。

## 反复出现的错误

- **写死颜色、字号、圆角。** 只用 `index.css` 里的 token：`bg-background`、`text-muted-foreground`、`text-body-md`、`rounded-md`、`max-w-content`。不写十六进制色值，不写 `text-[13px]` 这样的任意值。Tailwind 自带的调色板已经去掉，`bg-blue-500` 不会生成任何样式。
- **把 `accent` 当成蓝色。** 这里沿用 shadcn 的变量名：`accent` 是悬停时的底色，DESIGN.md 里的蓝色叫 `brand`。
- **为深色模式写 `dark:` 分支。** token 会跟着系统和 `data-theme` 自动切换，组件里用 token 就够了。
- **DESIGN.md 改了，`index.css` 没改。** 两边的取值必须一致，以 DESIGN.md 为准。
- **用 `useState` 加 `useEffect` 取服务端数据。** 服务端数据放 TanStack Query，请求都经过 `lib/api.ts` 的 `api()`，不在组件里直接调 `fetch`。
- **用 `useEffect` 做能在渲染时算出来的事。** `useEffect` 只用来和 React 之外的东西同步：WebSocket、定时器、DOM。由 props 或 state 算得出来的值不另存一份 state，用户操作引起的事写在事件处理函数里。
- **列表的 `key` 用下标。** 用 server 给的 id。
- **在 web 里重新定义一遍消息类型。** runner、server、web 共用的类型从 `@minibot/protocol` 取。
- **在网页里另写一份表单校验。** 长度、必填、格式用 protocol 里请求体的 schema 检查（`lib/form.ts` 的 `schemaProblem`），不手写规则和报错文字。只有要看网页缓存才知道的（如和已有的 Bot 重名）写在网页里，接在 schema 的检查后面。
- **自己写一个 shadcn 已有的组件，或者在使用的地方覆盖它的样式。** 先把组件拷进 `components/ui/`，按 DESIGN.md 的 Components 一节改一次，之后各处直接用。
- **修改类的操作没有反馈，或者弹窗先关了。** view 里修改类的回调返回 Promise，用 `lib/use-action.ts` 的 `useAction` 在原地显示进行中和失败的原因；弹窗等结果出来再关。每个页面都要有加载中、出错（显示 server 给的原因和「重试」）、空状态。
- **把名称拼进中文句子时手写空格。** 用 `lib/text/spacing.ts` 的 `zh` 模板标签，它只在名称挨着中文的那一端是英文或数字时补空格。
- **把实现细节当成页面内容。** 技能在对话框里用 `/` 选择，设备页只展示配对和管理需要的信息。Pi 包管理、工作环境登记与排障写在[部署文档](../../docs/deploy.md)。
- **把设备在线当成 Bot 能工作。** 发送和侧栏只看 `Bot.workspace.status`。`/api/machines` 提供高级设置选项和环境名称，查询失败不能挡住创建或正常对话。恢复在线只刷新状态，发送由成员决定。
- **把设备确认放进共享消息。** 共享消息只用 `part-kinds.tsx` 展示安全状态，私有查询按成员隔离。退出、换账号、断线后移除私有内容。审批只交原请求的版本和决定。
- **给每个控件都配一段解释。** 去掉这句话，成员会选错什么、漏掉什么重要后果，或出错后卡在哪一步？说不出具体情况就省略。先试着把标签写清楚，或让控件直接避免误操作。重要后果在操作前提醒，纠错办法在出错时给出。
- **界面文字用词不统一。** 按 DESIGN.md 的用词表：Bot、工作环境、设备、对话、任务、例行任务。状态只用它列出的那几个词。不用 toast，不用 emoji，图标按钮必须有 `aria-label`。
- **在页面里直接写 `<svg>`，或者装一个图标库。** 图标是自己画的，统一用 `<Icon name="…" />`。没有合适的图标时，按 [minibot-icons](../../.agents/skills/minibot-icons/SKILL.md) 画一个加进 `components/graphics/icon-glyphs.ts`。lint 会拦住别处的 `<svg>`。
- **跨目录用相对路径引用。** `src` 里同一目录用 `./`，跨目录用 `#` 别名（定义在 `package.json` 的 `imports` 里），都带扩展名：`import { api } from "#lib/api.ts"`。lint 会拦住 `../`。
