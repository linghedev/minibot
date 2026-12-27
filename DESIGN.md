---
version: alpha
name: minibot
description: 面向小团队的通用 Bot 平台。照着 GrokBot 做的聊天界面（近白底、彩色的 Bot 头像、灰色与墨色的气泡、胶囊形的输入框），Bot 执行的命令用 Codex 那样的灰色等宽小行夹在气泡之间。
colors:
  # Bot 头像身体的 6 个颜色，两种模式下相同；眼睛固定是白色
  bot-1: "#4fb8a8"
  bot-2: "#9366f7"
  bot-3: "#ec4899"
  bot-4: "#3b82f6"
  bot-5: "#4cc272"
  bot-6: "#f0752e"
  online: "#0dbb6e"
  light:
    primary: "#111111"
    on-primary: "#ffffff"
    background: "#fcfcfc"
    sidebar: "#f7f7f7"
    surface: "#ffffff"
    surface-muted: "#f2f2f2"
    hover: "rgba(17, 17, 17, 0.06)"
    on-surface: "#111111"
    on-surface-muted: "#666666"
    on-surface-faint: "#8a8a8a"
    outline: "#e3e3e3"
    accent: "#1d58d8"
    accent-container: "rgba(21, 116, 255, 0.12)"
    accent-on-primary: "#8db4ff"
    success: "#0a7a47"
    success-container: "rgba(13, 187, 110, 0.14)"
    attention: "#8f5f00"
    attention-container: "rgba(240, 160, 0, 0.18)"
    error: "#c62828"
    error-container: "rgba(229, 72, 77, 0.12)"
  dark:
    primary: "#f5f5f5"
    on-primary: "#111111"
    background: "#0d0d0d"
    sidebar: "#141414"
    surface: "#171717"
    surface-muted: "#1f1f1f"
    hover: "rgba(255, 255, 255, 0.07)"
    on-surface: "#f5f5f5"
    on-surface-muted: "#a3a3a3"
    on-surface-faint: "#757575"
    outline: "#2a2a2a"
    accent: "#7aa7ff"
    accent-container: "rgba(122, 167, 255, 0.18)"
    accent-on-primary: "#1d58d8"
    success: "#3ddc97"
    success-container: "rgba(61, 220, 151, 0.16)"
    attention: "#f0b849"
    attention-container: "rgba(240, 184, 73, 0.16)"
    error: "#ff8583"
    error-container: "rgba(255, 133, 131, 0.16)"
typography:
  display:
    fontFamily: &sans 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.25
  headline-lg:
    fontFamily: *sans
    fontSize: 22px
    fontWeight: 600
    lineHeight: 1.3
  headline-md:
    fontFamily: *sans
    fontSize: 17px
    fontWeight: 600
    lineHeight: 1.4
  body-lg:
    fontFamily: *sans
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.6
  body-md:
    fontFamily: *sans
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.6
  body-sm:
    fontFamily: *sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.55
  title:
    fontFamily: *sans
    fontSize: 15px
    fontWeight: 500
    lineHeight: 1.35
  label-lg:
    fontFamily: *sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.4
  label-md:
    fontFamily: *sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.4
  label-sm:
    fontFamily: *sans
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4
  mono-md:
    fontFamily: &mono 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace'
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.55
  mono-sm:
    fontFamily: *mono
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: 6px
  md: 10px
  lg: 12px
  xl: 16px
  2xl: 20px
  3xl: 24px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
  bubble-gap: 6px
  turn-gap: 20px
  gutter: 24px
  gutter-mobile: 16px
  sidebar-width: 280px
  sidebar-collapsed-width: 72px
  content-max: 860px
  page-max: 1120px
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: cubic-bezier(0.4, 0, 0.2, 1)
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
  working:
    duration: 1200ms
    delay: 0ms
    timingFunction: ease-in-out
components:
  button-primary:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.light.on-primary}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.full}"
    height: 34px
    padding: 0 16px
  button-secondary:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.full}"
    height: 34px
    padding: 0 16px
  button-ghost:
    backgroundColor: "{colors.light.background}"
    textColor: "{colors.light.on-surface-muted}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.full}"
    height: 34px
    padding: 0 10px
  button-danger:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.error}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.full}"
    height: 34px
    padding: 0 16px
  button-danger-confirm:
    backgroundColor: "{colors.light.error-container}"
    textColor: "{colors.light.error}"
  icon-button:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.full}"
    size: 36px
  sidebar-row:
    backgroundColor: "{colors.light.sidebar}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.title}"
    rounded: "{rounded.lg}"
    height: 60px
    padding: 0 10px
  sidebar-row-selected:
    backgroundColor: "{colors.light.hover}"
  avatar-bot:
    backgroundColor: "{colors.bot-1}"
    size: 40px
  avatar-member:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.on-surface-muted}"
    rounded: "{rounded.full}"
    size: 28px
  status-dot:
    backgroundColor: "{colors.online}"
    rounded: "{rounded.full}"
    size: 12px
  status-chip:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.on-surface-muted}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    height: 22px
    padding: 0 9px
  status-chip-success:
    backgroundColor: "{colors.light.success-container}"
    textColor: "{colors.light.success}"
  status-chip-running:
    backgroundColor: "{colors.light.accent-container}"
    textColor: "{colors.light.accent}"
  status-chip-attention:
    backgroundColor: "{colors.light.attention-container}"
    textColor: "{colors.light.attention}"
  status-chip-error:
    backgroundColor: "{colors.light.error-container}"
    textColor: "{colors.light.error}"
  tag:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface-muted}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 20px
    padding: 0 7px
  segmented-control:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.on-surface-muted}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    padding: 3px
  segmented-control-selected:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.full}"
    height: 28px
    padding: 0 12px
  bubble-bot:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.2xl}"
    padding: 9px 16px
  bubble-self:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.light.on-primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.2xl}"
    padding: 9px 16px
  tool-line:
    backgroundColor: "{colors.light.background}"
    textColor: "{colors.light.on-surface-muted}"
    typography: "{typography.label-md}"
    padding: 2px 16px
  tool-block:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.mono-md}"
    rounded: "{rounded.lg}"
  tool-output:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.mono-sm}"
    padding: 10px 14px
  composer:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.body-lg}"
    rounded: "{rounded.3xl}"
    height: 52px
    padding: 7px 8px
  card:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.xl}"
    padding: 16px
  input:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
    height: 40px
    padding: 0 12px
  copy-field:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.mono-md}"
    rounded: "{rounded.md}"
    padding: 8px 12px
  mention:
    textColor: "{colors.light.accent}"
  mention-on-primary:
    textColor: "{colors.light.accent-on-primary}"
  dialog:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.3xl}"
    padding: 24px
    width: 440px
  unread-dot:
    backgroundColor: "{colors.light.accent}"
    rounded: "{rounded.full}"
    size: 8px
  file-card:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.lg}"
    height: 56px
    padding: 0 8px 0 12px
    width: 360px
  attachment-chip:
    backgroundColor: "{colors.light.surface-muted}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 40px
    padding: 0 6px 0 8px
  credential-card:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.xl}"
    padding: 16px
    width: 440px
---

# minibot 设计规范

页面有哪些、每页放什么，以 `@docs/prd/v1-prd.md` 4.8 节和 `@docs/architecture/05-v1-ui.html` 为准；拿不准的取舍按 PRD 开头的五条产品原则定。这份文件只规定它们长什么样、怎么说话。上面 YAML 里的值是唯一的取值来源，正文解释怎么用。效果图在 `@docs/architecture/08-v1-design.html`。

## Overview

minibot 是面向小团队的通用 Bot 平台。成员从侧栏选择 Bot，像给同事发消息一样提出问题、交给它材料或安排任务。回复、文件和可操作的结果放在对话中，命令、路径和工具输出保留原文，按需展开。

四条原则：

1. **它是聊天软件，不是控制台。** 近白的底，一列彩色的 Bot 头像，灰色和墨色的气泡，一个胶囊形的输入框。除此以外的东西越少越好。
2. **颜色只做两件事。** 一是认出这是哪个 Bot（头像）；二是说明状态（绿、蓝、琥珀、红的小标签）。其余全是黑、白和不带色偏的灰。
3. **说的话在气泡里，做的事在气泡之间。** Bot 的结论是气泡；它连续执行的命令在气泡之间收成一句灰色的摘要，点开才看到每一步；它交付的文件是气泡之间的一张文件卡片。
4. **看得见，但只在对话里改。** Bot 知道什么、会什么（记忆、技能、连接）在网页上只读，集中在「看板」里；这些地方不放新建、修改、删除的按钮，也不另写一句「只能看」：没有按钮就说明了（PRD 原则 5）。

聊天界面的主体参考 GrokBot，工具调用的显示方式参考 Codex。

| 来源 | 取了什么 | 没取什么 |
|---|---|---|
| GrokBot（界面的主体） | 近白的底和略深的侧栏；侧栏是 Bot 列表，每行一个 40px 的彩色头像、名称、一行灰字，头像上有在线圆点；头像是带两只眼睛的彩色小身体，神态随它在做的事变化；Bot 的话是靠左的灰色气泡，我的话是靠右的墨色气泡，连续的气泡紧挨着；居中的灰色时间和事件行；执行中是三个用 Bot 自己颜色的跳动圆点；胶囊形的输入框和墨色的圆形发送按钮；胶囊按钮；带浅色底的状态标签；白底细描边的卡片；例行任务前面的时钟图标 | 头像的具体形状和斜着的眼睛（用自己的六种身体和竖着的眼睛）、专有字体、置顶的大头像宫格、搜索框、语音按钮、行内代码用的红字 |
| Codex（机器做了什么） | 点回复上方的工作时间展开执行步骤，再点某一步查看命令和输出。命令和输出使用等宽字体 | 右侧的差异面板、增删行数 |

## Colors

浅色和深色各一套，token 同名，按 `prefers-color-scheme` 跟随系统，设置里可以手动切换。组件 token 里写的是浅色值，深色模式换成 `colors.dark` 下的同名 token。灰阶不带色偏（R、G、B 相等）。

- **底色四层。** `background` 是主区域，近白；`sidebar` 是侧栏，比主区域深一点；`surface` 是放在页面上的白色东西（输入框、卡片、弹窗、展开的工具调用），靠 1px 的 `outline` 和页面区分；`surface-muted` 是灰色的块（Bot 的气泡、命令输出、可复制的内容、标签页的底槽、成员头像）。
- **文字三级。** `on-surface` 正文；`on-surface-muted` 次要信息、时间、工具调用、侧栏第二行；`on-surface-faint` 只用于占位符、禁用态和展开箭头。
- **墨色 `primary`** 用在两个地方：每个区域里最主要的那一个按钮，和我自己发的气泡。深色模式下它变成近白。
- **蓝色 `accent`**：`@提及`、链接、键盘焦点、「正在处理」和「正在连接」的标签、侧栏的未读标记（`unread-dot`）。墨色气泡里的 `@提及` 用 `accent-on-primary`。
- **状态色**都成对出现，字用本色，底用同名的 `-container`：

| token | 标签上的词 |
|---|---|
| `success` | 已完成、在线、已连上、已填写 |
| `accent` | 正在处理、正在连接 |
| `attention` | 失联、等待凭证、等待你的回复、部分完成 |
| `error` | 执行失败、出错 |
| 灰（`surface-muted` 底、`on-surface-muted` 字） | 已停止、离线、已停用、空闲、没有机器（这些不是坏事，不用红色） |

- **Bot 头像色** `bot-1` 到 `bot-6`：饱和的纯色，按 Bot 的 id 的哈希取一个（改名后不变），两种模式下相同，所以颜色就是这个 Bot 的身份。眼睛固定是白色。这个颜色还用在一个地方：侧栏里这个 Bot「正在处理」时的三个跳动圆点。
- **在线圆点** `online`：头像右下角的小圆点，两种模式下相同。

正文和标签的文字与底色的对比度不低于 4.5:1（`on-surface-faint` 不低于 3:1）。状态标签只放在 `background` 和 `surface` 上，不放进灰色气泡里。

## Typography

只用系统字体，不加载网络字体：server 可能装在连不上外网的办公室里，中文也没有合适的可嵌入字体。

- **字号**：最小 12px。气泡里的字 15px，列表、表格、表单 14px，输入框 16px（避免 iOS 聚焦时放大页面）。
- **字重**只有三个：400 正文，500 名称和按钮，600 标题和成员头像上的字。
- **字距**一律为 0。中文不加负字距，也不用全大写加宽字距的小标题；分组标题和表单标签就是 `label-md` 加 `on-surface-muted`。
- **行高**：中文正文 1.6，标题 1.25 ~ 1.4。
- **等宽** `mono-md` / `mono-sm`：命令、文件路径、webhook 链接、加入密钥、cron 表达式、模型名、token 用量、技能名、连接名、凭证名（`GITHUB_TOKEN`）、MCP 工具名。文件卡片上的文件名不用等宽（它是给人看的名字）。表格里的数字列加 `font-variant-numeric: tabular-nums`。

| token | 用在 |
|---|---|
| `display` | 首次访问和登录页的标题、设备码，全站只在这几处出现 |
| `headline-lg` | 页面标题（机器、看板、设置） |
| `headline-md` | 弹窗标题 |
| `title` | 侧栏里的 Bot 名、对话顶栏的名称、卡片标题 |
| `body-lg` | 输入框里的文字 |
| `body-md` | 气泡里的文字；记忆、`SKILL.md`、Markdown 预览的正文 |
| `body-sm` | 表格、表单、例行任务的指令 |
| `label-lg` | 按钮 |
| `label-md` | 侧栏第二行、分组标题、表头、表单标签、标签页 |
| `label-sm` | 时间、事件行、任务结束后的那一行、状态标签、群聊里气泡上方的名字 |

## Layout

间距以 4px 为基数，只用 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32。

- **整体**：左边固定 `sidebar-width` 的侧栏（`sidebar` 底色），右边是主区域（`background`），中间一条 1px 的 `outline`。
- **侧栏**顶部的产品名、搜索、新建和收起按钮排在同一行。搜索和新建各用一个带细边框的圆形按钮，直径 36px，触屏上为 40px，间隔 8px。点「+」选择「新建 Bot」或「新建群聊」。下面依次是 Bot 列表（每行 60px：40px 头像、名称、第二行「所在的机器 · 状态」或「没有机器」）；「群聊」分组（每行 40px）；底部是「机器 / 看板 / 设置」和当前成员（每行 40px，图标放在一个 30px、不带描边的白色圆里；图标依次是 `machine`、`board`、`settings`）。行内左右 10px，行与行之间 2px。当前成员那一行的右边是一个文字按钮「退出登录」（`button-ghost`）。宽屏下最右侧是「收起侧栏」按钮（`menu` 图标）。
- **收起的侧栏**（只在宽屏）：宽 `sidebar-collapsed-width`，从上到下是 32px 的 logo、「展开侧栏」按钮、同样的「+」菜单、每个 Bot 一行（60px，只有 40px 头像和在线圆点，有未读时头像右上角加 `unread-dot`）、底部「机器 / 看板 / 设置」的图标和当前成员的头像。群聊、分组标题、空列表的提示和「退出登录」都不显示。名称写在悬停提示里（Bot 的第二行是「所在的机器 · 状态」）。收没收起记在这个浏览器里；窄屏的抽屉总是展开的。
- **对话页**：顶栏高 56px，下面一条 1px 的线。左边是 28px 头像和名称。点头像或名称开关详情。面板收起时右边用和面板顶栏一样的分段控件直接打开详情、例行任务、成果或设置。群聊的顶栏左边是 `#`、群聊名，右边是群里出现过的 Bot 的头像。Bot 的对话和群聊都是一条按时间排列的消息流，没有线程，没有会话列表，也没有「新话题」按钮。
- **Bot 详情面板**默认收起。窗口宽度达到 72rem 时在对话右侧占 400px，左边一条 1px 的 `outline`，与对话分别滚动。更窄时从右侧打开抽屉，宽度不超过窗口，抽屉遮住对话时保留未读。顶栏高 56px，右侧是关闭按钮，Esc 先关闭最上层弹窗。面板内容四周留 16px。
- **消息区**：内容居中，最宽 `content-max`。同一方连续发的气泡之间 `bubble-gap`（6px），换一方说话时 `turn-gap`（20px）。Bot 的气泡最宽 86%，我的气泡最宽 76%。输入框固定在底部，离底边 16px。
- **机器、看板、设置**：内容居中，最宽 `page-max`，左右留 `gutter`。看板的标题下面是四段的分段控件，然后是这个标签的内容。
- **表格**行高 48px，单元格左右 12px。**卡片**内边距 16px，卡片之间 12px。
- **窄屏（小于 768px）**：侧栏收成抽屉；表格每行变成一张卡片；左右留 `gutter-mobile`；可点的东西高度不小于 40px。

## Elevation & Depth

平的。层次靠底色差一级和 1px 的 `outline`。

- 侧栏和主区域：底色不同，加一条 1px 的线。
- 卡片、输入框、展开的工具调用：`surface` 加 1px `outline`，没有阴影。
- 悬停和选中：盖一层 `hover`。
- 只有浮在页面上面的东西有阴影：弹窗和下拉菜单（`@` 的 Bot 列表、模型选择）。阴影只有一种，浅色 `0 12px 32px rgba(0, 0, 0, 0.10)`，深色 `0 12px 32px rgba(0, 0, 0, 0.5)`，同时保留 1px `outline`。弹窗背后压一层 `rgba(0, 0, 0, 0.4)` 的遮罩。
- 键盘焦点：2px `accent` 色的环，离元素 2px。任何可聚焦的元素都不能去掉它。

## Shapes

圆角大，整体是软的。

| token | 值 | 用在 |
|---|---|---|
| `full` | 9999px | 所有按钮、输入框、状态标签、分段控件、成员头像、侧栏里的图标圆 |
| `3xl` | 24px | 弹窗 |
| `2xl` | 20px | 气泡 |
| `xl` | 16px | 卡片（例行任务、表格、设置分组、凭证卡片） |
| `lg` | 12px | 侧栏的行、展开的工具调用、文件卡片 |
| `md` | 10px | 输入控件、可复制的内容、代码块、输入框里待发送的附件 |
| `sm` | 6px | 行内代码、小标签 |

Bot 的头像是六种彩色身体之一加两只眼睛（见 Components 的「头像」一条），成员的头像是灰色圆形加名字的第一个字。一个有眼睛、一个有字，所以不靠颜色也分得出是人还是 Bot。

图标：自己画，不用第三方图标库。16×16 的画布，只按 16px 显示，`stroke="currentColor"`，线宽 1（取 DeepSeek Harness 图标规范的 Regular 档），图形画在 2 到 14 之间、实际约 12px，圆头圆角，全部是线条。图形在 `apps/web/src/components/graphics/icon-glyphs.ts`，画法见 `.agents/skills/minibot-icons/SKILL.md`。不用 emoji 和 Unicode 符号（▸ ■ ⏱）当图标。

0.2 加的图标和用在哪：

| 图标 | 用在 |
|---|---|
| `board` | 侧栏底部的「看板」 |
| `skill` | 技能：看板「技能」和 Bot 详情里每一条技能的前面、技能详情的标题、`skill` 工具调用那一行、装好或删掉技能的事件行 |
| `plug` | 连接：看板「连接」和 Bot 详情里每一条连接的前面、`mcp` 工具调用那一行、连接提供的工具的调用那一行、添加或改动连接的事件行 |
| `attach` | 输入框左边的「附上文件」按钮、把文件拖进对话区时的提示 |
| `download` | 文件卡片和成果列表上的下载按钮、预览里的「下载」 |
| `key` | 凭证卡片的标题、看板「连接」里「到对话里填写」的按钮 |
| `bell` | 设置页「通知」那一组的标题前面 |
| `edit` | 新建 Bot 弹窗里头像左下角的「编辑头像」按钮 |
| `search` | 侧栏顶部的「搜索对话和消息」按钮 |
| `menu`（已有） | 宽屏侧栏的「收起侧栏」「展开侧栏」按钮 |
| `file`（已有） | 文件卡片、成果列表里不能出缩略图的文件、`deliver` 失败时的那一行 |
| `memory`（已有） | 看板「记忆」里团队记忆的标题、`team_memory` 工具调用那一行、更新了团队记忆的事件行 |

## Logo

小写字母 m 加一个圆点：名字的前两个字母 mi。圆点是状态灯，也是 Bot 本身。

- **图形。** 32×32 的画布。m 用线宽 5 的线条画成，圆头圆角，两个拱；圆点在右上角，直径 6.2。文件是 `apps/web/public/logo.svg`（浏览器图标）和 `apps/web/src/components/graphics/logo.tsx`（网页里的 `<Logo />`），两个文件的图形必须一致。
- **颜色。** m 用墨色（`on-surface`），圆点用蓝色（`accent`）；深色模式换成各自的深色值。logo.svg 里写的是当前 token 的值，换色时要跟着改。
- **尺寸。** 最小 16px（浏览器标签页）。侧栏里 32px，登录和首次访问页面可以放大到 64px 以上。
- **留白。** 图形四周留出它自身高度的四分之一，不放别的元素。
- **哪里用。** 侧栏左上角、登录页，以及 Bot 页以外的浏览器标签页图标；Bot 页的标签页图标是当前 Bot 的头像（`bot-avatar-shapes.ts` 的 `botAvatarFavicon`），标题是 Bot 的名称。一个页面里只出现一次。
- **在网页里用。** 用 `<Logo />`，它跟随页面的深浅色。不要用 `<img>` 引 logo.svg：它只跟随系统的深浅色，不跟随设置里的手动切换。

不要：拉伸或倾斜；给 m 加眼睛或别的图形；把圆点移到别的位置；给圆点加动画；加描边、阴影、渐变；用规定的颜色以外的颜色。

## Motion & Micro-interaction

- 颜色、底色、边框的变化用 `state-change`（100ms）。弹窗和遮罩淡入，抽屉从所在的边缘滑入，进入用 `surface-enter`，离开用 `surface-exit`。
- 循环动画只有三处：Bot 头像的神态（眨眼、执行中晃动和左右看、离线时冒出的 z），「正在处理」的三个跳动圆点（`working`），和流式输出末尾闪烁的光标 `▍`。头像的动作幅度（包括跟着鼠标的跳和看）不超过边长的 5%，一排头像各自从不同的进度开始眨眼，不会同时动。
- 流式文字直接追加，不做逐字淡入。新消息出现时，只有用户本来就在底部才自动滚动。两点补充：自己刚发了一条消息时总是回到底部；窗口尺寸变化、展开工具调用的输出时，原本在底部的也跟到底。往上翻到接近顶部时自动读取更早的消息，位置不跳；读取失败时显示「重试」。 切换页面、展开详情或改变窗口宽度后，继续显示正在阅读的那条消息。从成果或通知跳到指定消息时优先定位到它。
- 展开和收起工具调用的输出不做高度动画，直接显示。
- `prefers-reduced-motion` 下，头像、圆点和光标都静止，眼睛不跟鼠标，神态只靠眼睛的形状表示。

## Voice & Content Strategy

- **语气**：简短、先说结果、带数字。像一个靠谱的同事在汇报，不像系统在通知。不用感叹号，界面文字里不用 emoji，不说「抱歉」「请稍候」。
- **用词固定**，一个概念只用一个词，和 PRD 第 2 节一致：

| 用 | 不用 |
|---|---|
| Bot（B 大写，前后与中文之间留空格） | 机器人、助手、Agent |
| 机器 | 节点、主机（「主机」专指 server 那台机器，首次安装时建的 Bot 叫「团队助手」）、设备 |
| 对话、群聊 | 会话、频道、话题、线程 |
| 任务 | 运行、作业、Job |
| 例行任务 | 定时任务、计划任务、Routine |
| 团队记忆、Bot 记忆、工作日志、加入密钥 | 知识库、清单、审计日志、Token |
| 所在的机器（「在 file-server 上」「没有机器」） | 住在、属于、绑定、部署在（说 Bot 和机器的关系时） |
| 成果（Bot 交给团队的文件） | 产出、产物、交付物、输出文件 |
| 附件（成员随消息交给 Bot 的文件） | 上传、上传文件 |
| 技能 | 插件、扩展、能力、Skill |
| 连接；说明文字里第一次出现时写「连接（MCP）」 | 集成、工具箱、MCP 服务器、服务器 |
| 看板 | 仪表盘、控制台、总览、Dashboard |
| 凭证、凭证卡片 | 密钥卡片、Secret、令牌（Bot 写的说明里提到某个服务的「令牌」照写） |

- **状态只有这几个词**：任务是「正在处理 / 等待你的回复 / 已完成 / 部分完成 / 执行失败 / 已停止 / 失联」，机器是「在线 / 离线」，例行任务是「已启用 / 已停用」，连接是「已连上 / 正在连接 / 等待凭证 / 已停用 / 出错」，凭证是「已填写」。
- **按钮**写动作，必要时带上对象：「发送」「停止」「立即触发」「复制链接」「新建 Bot」「保存」「删除这个 Bot」「下载」「换过去」。不用「确定」「提交」。
- **空状态**说这里会有什么，以及怎么让它有：例行任务为空时写「还没有例行任务。到「对话」里告诉它要定期做什么。」只读的列表都要写明怎么在对话里让它有内容：

| 哪里 | 空的时候写 |
|---|---|
| 侧栏的 Bot 列表 | 还没有 Bot。点上面的 + 新建一个。 |
| 新 Bot 的对话 | 告诉它负责什么、要注意什么，它会自己记住。 |
| Bot 页「成果」 | 还没有成果。让它把报告、导出的数据写成文件交给你，例如「把今天的巡检结果整理成一份报告发我」。 |
| Bot 详情「记忆」、看板「记忆」里某个 Bot 的 | 它还没有记下任何东西。 |
| Bot 详情「自己的技能」 | 它还没有自己的技能。在对话里给它一个地址，或者让它把刚才的做法存成技能。 |
| Bot 详情「自己的连接」 | 它还没有自己的连接。在对话里告诉它要接哪个服务。 |
| 看板「记忆」的团队记忆 | 还是空的。 |
| 看板「技能」（一条都没有） | 还没有技能。在对话里给 Bot 一个地址，或者让它把刚才的做法存成技能。 |
| 看板「技能」的「团队共享」 | 还没有团队共享的技能。装技能时跟 Bot 说「所有 Bot 都能用」，它会装成团队共享的。 |
| 看板「技能」的「各个 Bot 自己的」 | 各个 Bot 都还没有自己的技能。 |
| 看板「连接」（一条都没有） | 空页面（`EmptyState`，和看板「技能」「成果」一样）：标题「还没有连接」，下面「在对话里让 Bot 接上 GitHub 这类服务。」 |
| 看板「连接」的「团队共享」 | 还没有团队共享的连接。加连接时跟 Bot 说「所有 Bot 都能用」，它会加成团队共享的。 |
| 看板「成果」 | 还没有成果。在对话里让 Bot 把报告或数据写成文件交给你。 |

  「各个 Bot 自己的」那一部分只列有内容的 Bot。一个都没有时：技能照常显示组标题，下面写上表那一句；连接不显示这一部分。
- **出错**说什么坏了、现在怎么办：「连不上 server，正在重连…」「机器离线，未执行。最后在线：昨天 23:47。」
- **和 server 的实时连接断开时**，主区域顶部出现一行 `attention` 色的提示：「和 server 的实时连接断了，正在重连。这期间页面上的状态可能不是最新的。」连上后自动消失。
- **加载和出错按分组显示**：一页里有几组互不相干的数据时（设置页的模型、团队、成员），每组各自显示加载中、出错的原因和「重试」，一组取不到不影响其他组。
- **不能做的事直接说明**，不要让人找按钮：例行任务页、看板和 Bot 详情里只读的那几组（记忆、自己的技能、自己的连接）不写「只能看」「要改到对话里」这类提示，没有按钮就说明了。
- **时间**用 24 小时制：今天写「10:02」，昨天写「昨天 22:14」，更早写「12-19 18:00」，跨年才带年份。耗时写「48 秒」「3 分 12 秒」。例行任务的时间后面带时区：「工作日 09:00（Asia/Shanghai）」。
- **数字和单位**之间留空格（「4 KB」「累计 12 次」）；Bot 回报里的原样输出不改写。
- **标点**用中文全角；提到界面上的名称用「」。
- **名称拼进句子时的空格**：名称挨着中文的那一端是英文字母或数字时留一个空格（「跟 db-01 说点什么」「file-server 上的 Bot」），是中文时不留（「跟主机说点什么」「主机上的 Bot」）；用「」括起来的不加。代码里用 `lib/text/spacing.ts` 的 `zh` 拼。

## Components

组件用到时再从 shadcn/ui 拷入，按这里的 token 改样式，不另起一套。

**按钮。** 四种，高 34px，行内的小按钮高 28px，全部是胶囊形。`button-primary` 墨色实底，一个区域只放一个（输入框的「发送」、表单的「保存」、弹窗的主操作）；`button-secondary` 是 `surface` 加 1px `outline`，其余操作默认用它，包括「停止」；`button-ghost` 没有边框，悬停时盖 `hover`，用在行内；`button-danger` 是 `error` 色的字，只用于删除和移除，点了之后弹窗确认，弹窗里的确认按钮用 `button-danger-confirm`。`icon-button` 是 36px 的圆，必须有 `aria-label`。禁用态一律是 `on-surface-faint` 的字，不可点。

**侧栏的行（`sidebar-row`）。** 选中和悬停都是盖一层 `hover`。Bot 那一行：40px 头像，右下角一个 `status-dot`（外圈 2px `sidebar` 色的描边），在线是 `online`，离线是 `on-surface-faint`；右边第一行是名称（`title`）和最近一条消息的时间（`label-sm`、`on-surface-muted`，靠右），第二行是「所在的机器 · 状态」（`label-md`、`on-surface-muted`）。这个 Bot 正在执行任务时，第二行最前面加三个用它自己颜色的小圆点，状态写「正在处理」。

- **搜索**。点放大镜，顶行切换为搜索框和「取消」，光标自动移入搜索框。输入关键词可查对话名称和历史消息，点对话行的「…」可限定搜索范围。点结果定位并短暂标出原消息。选择结果、点「取消」或在输入框按 Esc 退出搜索。

- **没有机器的 Bot**：头像不画 `status-dot`，神态是空闲（不是离线：它没睡，只是没地方干活）；第二行只写「没有机器」。
- **未读标记（`unread-dot`）**：有我没看过的新消息时，第一行时间的右边加一个 8px 的 `accent` 圆点，时间的字换成 `on-surface`；群聊那一行（没有时间）把圆点放在行的最右边、上下居中。只有圆点，不写条数。它和别的标记分得开：在线圆点是头像右下角的绿点，「正在处理」是第二行最前面、用 Bot 自己颜色的三个跳动圆点，未读是第一行最右边、不动的蓝点。选中的那一行（正在看的对话）滚到底就消掉，不会一直亮着。圆点对读屏软件写成「有未读消息」。
- **底部三项**：「机器 / 看板 / 设置」，40px 的行，图标依次是 `machine`、`board`、`settings`；没有标记。

**头像。** Bot 是一个彩色的小身体加两只竖着的白眼睛，实现在 `apps/web/src/components/graphics/bot-avatar.tsx`。

- **身体**有六种：圆（round）、圆角方（squircle）、胶囊（pill）、云（cloud）、六齿的齿轮（gear）、鹅卵石（pebble）。形状和颜色（`bot-1` 到 `bot-6`）共 36 种，新建 Bot 时选；没选过的（加这个功能之前建的）由 Bot 的 id 算出来。
- **跟着鼠标。** 鼠标移到头像上，或者移到包着头像的链接、按钮上（侧栏里那一行），空闲和完成神态的头像轻轻跳两下。28px 以上的头像，空闲、完成、失败神态时眼睛朝鼠标的方向偏一点（水平最多边长的 4.5%，竖直 3.5%），鼠标离头像超过 360px 或离开窗口时回正；执行中和离线不跟。只认鼠标，触屏不动。
- **神态**表示它此刻在做什么：空闲时偶尔眨眼；执行中身体轻轻上下晃、眼睛左右看；任务完成时眷成两道弯线并跳一下，两颊泛红；失败时眼角下垂；离线时闭眼、变灰，右上角冒出 z（28px 以上才画 z）。
- **在线圆点**只在侧栏和组件页画，描边用头像所在处的底色。
- **成员**是圆形，`surface-muted` 底加名字的第一个字。
- **尺寸**：侧栏 40px，群聊里气泡旁边 28px，顶栏 28px，任务的状态行 20 ~ 22px，表格和行内 20px，空状态和登录页 56 ~ 72px。头像对读屏软件隐藏，名称总是写在旁边。

**状态标签（`status-chip`）。** 一个 6px 圆点加一个词，高 22px，500 字重。默认是灰的；带状态时换成上面表里的那一对颜色，「正在处理」的圆点换成三个跳动的小点。状态永远是「颜色加词」，不能只有颜色。用在表格、卡片和 Bot 的设置页里；对话里不用它（见下面的「任务结果」）。

**小标签（`tag`）。** 例行任务的触发方式（定时 / webhook / 一次性）：1px `outline` 的小方块，不带颜色。

**分段控件（`segmented-control`）。** 一个 `surface-muted` 的胶囊槽，里面选中的那一段是 `surface` 底加 1px `outline`；名称后面不带数量。不用下划线式的标签页。两处：

- Bot 详情面板顶栏显示「详情 / 例行任务 / 成果 / 设置」。分别对应 Bot 对话地址下的 `/details`、`/routines`、`/deliverables`、`/settings`，浏览器前进和后退会切换面板，对话和输入框留在原位。
- 看板标题下面：「记忆 / 技能 / 连接 / 成果」。窄屏下可以横向滚动，不换行。

**气泡（`bubble-bot` 与 `bubble-self`）。** Bot 说的话是靠左的 `surface-muted` 气泡；当前登录的成员说的话是靠右的 `primary` 气泡。一次回复里的每个段落是一个单独的气泡，表格和代码块各占一个气泡，宽度可以撑到 100%。气泡里的 Markdown 照常渲染；行内代码是等宽字加一层 `hover` 的底。单独一行、指向 server 上文件的图片不放在气泡里（见下面的「正文里的图片」）。机器离线时的回复，气泡里的字用 `on-surface-muted`。

**在 Bot 自己的对话里**，气泡旁边不放头像和名字，因为顶栏已经写了是谁。别的成员在这里说的话靠左，按下面群聊的样式带上圆形头像和名字。

**在群聊里**，每个发言的人是一组：左边 28px 头像，右边先是一行 `label-sm` 的名字（成员的名字后面带时间），下面是这一组的气泡和工具调用。Bot 和别的成员都在左边，靠头像的形状区分；我自己的仍然是右边的墨色气泡，不带头像。

**居中的事件行。** `label-sm`、`on-surface-muted`，居中，前面可以带一个 13px 的图标。用在这几处：时间分隔（「今天 10:02」「昨天 22:14」）；例行任务触发（时钟图标加「file-server 的例行任务「每日巡检」· 今天 09:00」，webhook 触发的换成链接图标）；Bot 建好、改了或删了例行任务（「已创建例行任务「每日巡检」」「已修改例行任务「每日巡检」」「已删除例行任务「每日巡检」」）；Bot 装好、改了归属或删了技能（`skill` 图标：「已安装技能「pg-slow-query」（团队共享）」「已更新技能「pg-slow-query」（db-01 自己的）」「已把技能「pg-slow-query」改成团队共享」「已删除技能「pg-slow-query」」）；Bot 加了、改了、停用、启用或删了连接（`plug` 图标：「已添加连接「github」（file-server 自己的）」「已修改连接「github」」「已停用连接「github」」「已启用连接「github」」「已删除连接「github」」）；Bot 改了团队记忆（`memory` 图标：「已更新团队记忆」）；成员给 Bot 换了机器（`machine` 图标：「小王把它换到了 backup-01」「小王取消了它的机器」）。Bot 只是查看（`routine`、`skill`、`mcp` 的 `list`，`team_memory` 的 `read`）、取用技能（`skill use`）、重连连接时不显示事件行，按普通的工具调用显示；调用失败时也按普通的工具调用显示。例行任务触发时，它带来的指令紧跟在事件行下面，作为这个 Bot 的一个气泡；这一次触发的回复（群聊里可能来自几个 Bot）都接在它下面，到下一条事件行或成员的消息为止，中间不插时间分隔。

**工作时间与执行步骤（`tool-line`、`tool-block`、`tool-output`）。** 同一次任务的工具调用按执行顺序收在正文上方，整条回复只显示一次耗时。事件、文件卡片和凭证卡片保留在正文中。

- **工作时间。** 用 `body-sm` 和 `on-surface-muted` 左对齐显示「工作了 33 分 13 秒」。行高至少 40px，左右各留 4px，下面用一条细线与正文隔开。执行步骤可以展开时，文字后留 4px 放向右的箭头，展开后箭头向下。有步骤出错时只在展开后显示出错步数。步骤执行中默认展开，结束后默认收起，成员手动选择后保留其选择。没有可查看的步骤时只显示时间。
- **步骤（`tool-line`）。** 在工作时间下面缩进 16px，一步一行，不带框、不带底色：前面一个 16px 图标（`bash` 是终端，`read` 和 `deliver` 是文件，`write` / `edit` 是编辑，技能、例行任务、团队记忆和连接用各自的图标），接着是文字，用正文字体（不用等宽），超长省略：`bash` 写命令本身；`read`、`write`、`edit`、`deliver` 写成中文动作加路径，完成后是「已读取 路径」「已写入 路径」「已编辑 路径」「已交付 路径」，执行中是「正在读取 路径」等，失败是「读取 路径 失败」等；其余工具写「工具名 参数」。失败的步骤前面图标是 `error` 色，行尾在展开箭头前加 `error` 色的 `close` 图标（读屏读作「失败」）；执行中加跳动圆点。行尾靠右是展开箭头（收起时向右，展开时向下，`on-surface-faint`）。
- **一步的详情（`tool-block`）。** 点一步，在它下面展开，和那一行的文字左对齐，**不带框、不带底色**，直接放在页面上：上面是完整的命令（等宽，自动换行），`bash` 的命令按 shell 语法上色（这是颜色规则的一个例外，只用在这里：命令名和变量 `brand`，参数和路径 `attention`，引号里的字符串 `success`，选项 `on-surface`，`|`、`;`、重定向 `on-surface-muted`，注释 `on-surface-faint`），别的工具的参数不上色；空一行，下面是 `tool-output`，`on-surface` 色，保留换行、自动换行，最高 320px，超出滚动；被截断时最后一行写「输出超过 4 KB，已截断。完整内容在这台机器的工作日志里。」再点收起。

新工具那一行怎么写（图标、收起时的文字）：

| 工具 | 图标 | 收起时 | 说明 |
|---|---|---|---|
| `deliver` | `file` | 成功时不显示这一行，换成一张文件卡片；交付的图片写进了正文时卡片也不显示（图在正文里）；失败时是「交付 路径 失败」，图标和行尾的 `close` 是 `error` 色 | 展开后看到失败的原因 |
| `skill` | `skill` | 「skill use pg-slow-query」「skill install ./pg-slow-query」 | `install`、`move`、`remove` 成功时换成事件行（见上）；`use` 展开后是交给模型的 `SKILL.md` 正文和目录路径 |
| `mcp` | `plug` | 「mcp add github」「mcp reconnect github」 | `add`、`update`、`enable`、`disable`、`remove` 成功时换成事件行；缺凭证时事件行下面接凭证卡片；`request_secret` 只显示凭证卡片 |
| `team_memory` | `memory` | 「team_memory read」 | `append`、`replace` 成功时换成事件行「已更新团队记忆」 |
| 连接提供的工具 | `plug` | 「github · create_issue」后面跟参数的前 80 个字符（等宽、超长省略） | 写的是连接名和 MCP 服务给的原始工具名，不写拼出来的工具名（`github__create_issue`）；展开后上面是完整参数（格式化的 JSON），下面是结果 |

**执行中。** 回复末尾显示 22px 的工作中头像、「正在处理」和「停止」按钮。尚无执行步骤时，耗时显示在「正在处理」之后。第一步出现后，计时移到回复上方，每秒更新。

**任务结果。** 正常完成后，回复上方保留最终耗时，末尾去掉头像和完成提示。停止、失联、等待凭证和失败时保留末尾的状态和相关操作。如果上方没有工作时间，耗时跟在状态之后，如「已停止 · 12 秒」。失联用 `attention` 并说明重连后更新结果。还有待填的凭证卡片时，成功的任务显示「等待你的回复」，点「填写凭证」聚焦卡片。失败用 `error` 写「执行失败」，点「查看原因」展开系统提示。失败前已经交付文件时用 `attention` 写「部分完成」，点「查看详情」显示已交付的数量和失败原因。

**提及（`mention`）。** `@名称` 是 `accent` 色、500 字重，没有底色；在墨色气泡里用 `accent-on-primary`。

**输入框（`composer`）。** 一个胶囊：`surface` 底、1px `outline`、最小高 52px，聚焦时描边换成 `accent`。最左边是一个 36px 的附件按钮（`attach` 图标，没有底色和描边，`on-surface-muted`，悬停盖 `hover`，`aria-label` 是「附上文件」），中间是文字，右边是一个 36px 的墨色圆形发送按钮（向上的箭头）。文字超过一行时自动增高（最多 8 行），发送按钮留在右下角；圆角固定 24px（`3xl`），单行时和胶囊形几乎没有差别，变高时不用跟着换。回车发送，Shift + 回车换行。文字超过 20000 个字符时，发送按钮是禁用态，胶囊下面用 `error` 色的 `label-sm` 写「消息不能超过 20000 个字符」。占位文字说明当前会发生什么：Bot 的对话里是「跟会议助手说点什么」，Bot 正在执行时是「会议助手还在做，可以接着补充」，群聊里是「@ 一个 Bot 让它来做」。输入 `@` 弹出 Bot 列表（头像、名称、所在的机器、是否在线；没有机器的写「没有机器」），离线的、没有机器的照常可选。

在输入框开头或群聊的 Bot 提及后输入 `/`，在输入框上方显示技能列表。每项显示名称、来源和说明，可按名称或说明搜索。用上下键移动，回车、Tab 或点击填入命令，Esc 收起。选择后光标停在命令后的空格处，保留已有参数。提及多个 Bot 时只显示它们都能用的技能。

**对话草稿。** 在当前标签页按登录成员和对话分开保存文字、附件、上传状态、阅读位置和手动展开的工作记录。离开对话时继续上传。发送失败保留草稿，成功只清除本次发出的内容。刷新或退出登录后清空。

**输入框里的附件。** 三种附法：点附件按钮选文件（可以多选）；把文件拖到对话区（消息区和输入框都算）；在输入框里粘贴图片（文件名写成 `paste-时间.png`，如 `paste-1002.png`）。

- **待发送的附件**列在胶囊里、文字的上面，一个附件一个 `attachment-chip`：40px 高，`surface-muted` 底，10px 圆角；左边是 28px 的缩略图（图片）或 `file` 图标，中间是文件名（`label-md`，最宽 160px，超长在中间省略，保留扩展名）和大小（`label-sm`、`on-surface-muted`），右边一个 20px 的移除按钮（`close` 图标，`aria-label`「移除 文件名」）。放不下时换行，胶囊跟着变高。
- **上传**：附上就开始传，大小的位置写「上传中 42%」；传完显示大小。没传上时文件名换成 `error` 色，大小的位置写「没传上 · 重试」。还有附件在传或没传上时，发送按钮是禁用态。有附件时文字可以为空。
- **超限**：单个超过 20 MB、或者超过 10 个时，多出来的不附上，在胶囊下面用一行 `label-sm`、`error` 色说明：「「backup.tar.gz」有 1.2 GB，超过 20 MB，没有附上。」「一条消息最多 10 个附件，多出来的 2 个没有附上。」下一次附文件或发送后消失。
- **拖进来时**，整个对话区盖一层 `hover`，内缩 8px 画一圈 1px `accent` 描边、16px 圆角，正中是 `attach` 图标和一行 `label-lg`：「松开就附上。一条消息最多 10 个，单个不超过 20 MB。」移开或松开后消失。

**卡片（`card`）。** `surface` 底、1px `outline`、16px 圆角，没有阴影。例行任务卡片：第一行是图标、名称、触发方式的小标签和右侧的操作（启用停用的开关，旁边写「已启用 / 已停用」；立即触发；删除）；第二行是指令（`body-sm`）；第三行是一排 `label-sm` 的元信息（时间与时区、发到哪里、下次、上次与结果、累计次数）。图标：定时是时钟，webhook 是链接，启用时用 `success` 色；停用时换成暂停图标、灰色，卡片里除了操作按钮以外降到 55% 不透明度。定时和 webhook 都有时显示时钟，webhook 由小标签表示。

**可复制的内容（`copy-field`）。** 加机器的命令、webhook 链接、加入密钥：等宽文字放在 `surface-muted` 底里，右边一个「复制」按钮，点了之后按钮上的字变成「已复制」，2 秒后变回。webhook 链接默认显示完整地址，可以横向滚动，不截断。全站不用 toast，操作结果都在原地反馈。邀请链接下面用 `label-sm` 写明失效时间和「只能注册一个账号，离开这一页后不能再查看」，旁边一个「再生成一条」。给同事生成的重置密码链接显示在成员那一行下面，同样注明失效时间和「只显示这一次」。

**表单控件（`input`）。** 高 40px，`surface` 底、1px `outline`、10px 圆角；标签在上方（`label-md`、`on-surface-muted`），说明文字在下方（`label-sm`）；聚焦时描边换成 `accent`，出错时描边和说明文字换成 `error`。多行文本（职责说明）用同样的样式。不可更改的字段直接显示成文字，不放一个禁用的输入框。选项很多的下拉（默认时区有四百多项）用可以输入筛选的选择框：上面是筛选框，下面分「常用」和「全部」两组，常用的是团队当前的、浏览器所在的、`Asia/Shanghai` 和 `UTC`。选模型用同样的选择框，按 provider 分组，可按 provider 名称或模型名筛选；只列已接入的 provider 的模型，Bot 选模型时最前面多一项「默认（xxx）」。

设置页的「模型」：已接入的 provider 单独列出，默认模型所在的 provider 行带「默认模型」小标签；「接入其他 provider」点开后才显示可接入的列表和筛选框；只能在 server 上配置的 provider 收在列表最后，点开才显示，按名称筛选时直接显示匹配的。

设置行默认只有标签和控件，不加副标题。只有三种情况加一行说明：只看标签用户可能选错；操作有对外或无法撤销的后果；有用户推断不出来的例外。说明只回答用户的问题，不复述标签或控件，不写实现细节（数据库、轮询、并发），不自夸，不引用其他按钮的名字。默认模型、模型选择这类靠标签和「默认（xxx）」选项就能看懂的，不另写说明；只会用在例行任务上的时区，标签直接写「例行任务的默认时区」；通知的说明不重复标签里的「这个浏览器」。

**表格。** 放在一张 `card` 里，整张表铺满卡片（第一列左侧和最后一列右侧留 16px，中间列 12px），没有竖线，行与行之间 1px `outline`，表头是 `label-md`、`on-surface-muted`，不加底色。机器列表里「上面的 Bot」一列是 20px 头像加名称，点了进到那个 Bot。悬停和选中整行盖 `hover`，底色铺满卡片，底部角落由卡片的圆角裁切。

**弹窗（`dialog`）。** 宽 440px，24px 圆角，标题用 `headline-md`，操作按钮靠右，主操作在最右。接入模型的弹窗按 pi 给出的步骤逐步显示：提问对应一个输入框（密钥用密码框）或一组选项；授权链接是一个 `copy-field` 加「打开」按钮；设备码用 `display` 字号的等宽字居中显示。关闭弹窗就是取消登录。「更换加入密钥」这类有后果但不删除东西的操作用普通弹窗说明后果，主操作是墨色按钮，不用 `button-danger`。退出一个模型 provider 会删掉凭证，用确认删除的那种弹窗，写明这一次实际的后果：默认模型会不会被清空、哪些 Bot 正在用它的模型。

**下拉菜单（`dropdown-menu`）。** 侧栏的「+」、对话行的「…」和群聊名后的下箭头都打开菜单，样式和选择框的浮层相同。会删除东西的菜单项用 `error` 色的字，点了之后仍然要弹窗确认。

**文档（团队记忆、Bot 记忆、`SKILL.md` 的只读视图）。** 按 `body-md` 渲染 Markdown，放在一张 `card` 里，右上角用 `label-sm`、`on-surface-muted` 写来源和时间：团队记忆是「3.2 KB · db-01 改于 10:06」；Bot 记忆在看板上是「1.4 KB · 更新于 10:06」，在 Bot 的详情面板上是「更新于 10:06」（还没记过时不写）。都没有编辑按钮，也不加说明文字。

**文件卡片（`file-card`）。** 成果和附件共用。`surface` 底、1px `outline`、12px 圆角，高 56px，最宽 360px（窄屏下撑满）。左边是 32px 的方块（`surface-muted` 底、6px 圆角，中间 `file` 图标；卡片上总是图标，缩略图只在上面那一块和成果列表里出现）；中间第一行是文件名（`label-lg`，超长在中间省略、保留扩展名），第二行是 `label-sm`、`on-surface-muted` 的「48 KB · 说明」（附件没有说明，只写大小）；右边是一个 28px 的 `download` 图标按钮（`aria-label`「下载 weekly-report.md」）。

- **图片**：卡片上面多一块大的缩略图，宽同卡片、最高 240px、按比例缩放居中，底色 `surface-muted`，点它也是预览；下面仍是文件名和大小那一行，左边的小方块仍是 `file` 图标。
- **点卡片**：能在页面里预览的（1 MB 以内的文本、Markdown、HTML，PNG / JPEG / GIF / WebP 图片）打开占满整个窗口的预览；PDF 用浏览器默认的 PDF 查看方式打开；其余格式（如 Word、压缩包）直接下载，交给系统默认应用打开。悬停时文件名那一行盖 `hover`。
- **在 Bot 的回复里**：放在这次 `deliver` 调用的位置，和气泡左对齐，前后和气泡隔 `bubble-gap`；一次交付几个就几张，竖着排。
- **在成员的消息里**：放在这条消息的文字气泡上面，和气泡同一侧（我自己的靠右），竖着排，间隔 `bubble-gap`；没有文字时只有卡片。
- **已删除的成果**：方块里的图标和文件名都换成 `on-surface-faint`，第二行写「文件已删除」，没有下载按钮，点了没反应。

**正文里的图片。** Bot 交付了一张图片（PNG / JPEG / GIF / WebP），又在回复里单独写一行 `![说明](/api/files/<文件 id>?inline=1)` 时，图片显示在正文的这个位置：不放在气泡里，和气泡同一侧（我自己的靠右），最宽 480px（窄屏下撑满）、最高 320px，按比例缩放；`surface-muted` 底、1px `outline`、12px 圆角。点它打开和文件卡片同一种占满整个窗口的预览；引用的是别的消息里的文件时，点它在新标签页打开原图。这张图不再单独出文件卡片。成果被删后，这里只写一行「说明：图片已删除」（`label-sm`、`on-surface-muted`）；图片取不到时写「说明：图片取不到」，不留破图。只显示 server 上的文件：外部链接、本机路径的图片按原文留在气泡里，不去加载，因为外部图片会让看消息的每个人向那个网站发请求，被注入的指令可以借它把数据带出去。记忆、Markdown 预览里同样写法的图片也显示出来，点了在新标签页打开。

**预览。** 盖住整个窗口（包括侧栏和顶栏），`background` 底。顶部一行：文件名（`headline-md`，超长省略）、大小（`label-sm`、`on-surface-muted`），右边是 `button-secondary`「下载」（带 `download` 图标）和关闭按钮。下面内容区占满剩下的高度：文本用 `tool-output` 的样式（`mono-sm`、`surface-muted` 底、保留换行），居中、最宽 `content-max`；Markdown 按 `body-md` 渲染，居中、最宽 `content-max`；HTML 放进允许脚本、但不给同源权限的沙箱 iframe 里渲染，占满内容区：页面能交互、能提交表单，里面的链接在新标签页打开；碰不到本站的页面和登录态，不能跳走整个页面、弹 alert 这类对话框、下载文件；图片按比例缩放到放得下。空文件写「（空文件）」；没取到内容时写「没有取到内容：原因」和「重试」。超过 1 MB 的文字和 HTML 不能预览（点卡片直接下载），所以这里不会出现截断的文本。

**成果列表（Bot 页「成果」、看板「成果」）。** 按「今天 / 本周 / 更早」分组，组标题是 `label-md`、`on-surface-muted`，空的组不显示。每组是一张 `card`，里面一行一个文件（高 56px，行与行之间 1px `outline`，悬停盖 `hover`）：左边是 32px 的方块（图片是缩略图，别的是 `file` 图标）；中间第一行是文件名（`label-lg`），第二行 `label-sm`、`on-surface-muted`「48 KB · 说明」；右边依次是：看板上多一列交付它的 Bot（20px 头像加名称），在哪个对话（「在「巡检」」，Bot 自己的对话写「在对话里」），时间，然后是操作。操作是图标按钮：`download`（下载）、`chevron-right`（跳到消息，`aria-label`「跳到消息」）、Bot 页上多一个 `trash`（删除，`button-danger` 的颜色）。点行的其余地方等于点文件卡片（预览或下载）。所在的群聊已删除时，「在哪个对话」写「所在的群聊已删除」，没有跳转按钮。删除先弹确认：「删除「weekly-report.md」？」「删除后对话里的卡片只留下文件名，不能再下载。不能恢复。」看板上一次显示 50 条，底部一个 `button-secondary`「再显示 50 条」。窄屏下每一项变成一张卡片，操作排在最下面一行。

**凭证卡片（`credential-card`）。** 出现在 Bot 的回复里，`mcp` 那一行或事件行的下面，和气泡左对齐，最宽 440px（窄屏下撑满）。`surface` 底、1px `outline`、16px 圆角、16px 内边距。

- **待填**：第一行是 `key` 图标加标题（`title`）「连接「github」要一个凭证」；第二行是凭证名（`mono-md`，如 `GITHUB_TOKEN`）；第三行是 Bot 写的说明（`body-sm`、`on-surface-muted`，里面的链接用 `accent`），Bot 没写就不显示；然后是一个密码输入框（`input`，`type="password"`，占位文字「粘贴到这里」）和它右边的 `button-primary`「保存」（输入框为空时禁用）；最下面一行 `label-sm`、`on-surface-muted`：「只存在 server 上，不会出现在对话里，Bot 也看不到。任何成员都可以填。」保存时按钮写「正在保存」；没保存上时在输入框下面用 `error` 色写「没有保存：原因」，卡片保持原样。
- **已填写**：收成一行，仍是卡片的外框：`key` 图标、凭证名（`mono-md`）、`status-chip-success`「已填写」、`label-sm`、`on-surface-muted` 的「小李 · 10:02」。没有再填一次的入口（要换凭证，在对话里告诉 Bot）。
- **不再需要**：收成一行，`key` 图标、凭证名、`label-sm`、`on-surface-muted` 的一句话，分两种：连接还在（Bot 改了连接、不再引用这条凭证）写「连接不再需要它，不用再填。」；连接被删了写「连接已删除，不用再填。」
- **从看板跳过来时**：地址带着 `#secret-<连接 id>`，对话滚到这张卡片，输入框获得焦点。卡片不在已经加载的那几页消息里时，只打开对话，不滚动。
- **填完之后对话里的那一行**：以这个 Bot 的名义发的一条消息，样子和机器离线时的回复一样（气泡里的字用 `on-surface-muted`）：「小李填写了 GITHUB_TOKEN，连接 github 已连上，提供 12 个工具。」连不上时：「小李填写了 GITHUB_TOKEN，连接 github 没连上：401 Unauthorized。」

**新建 Bot 的弹窗。** 标题「新建 Bot」，下面一行说明：「新建后自带一个对话，以后可以换机器。」字段从上到下：名称（左边是 56px 的头像，说明「全团队唯一，在群聊里用 @名称 找它。」）。头像左下角压着一个 24px 的圆形「编辑头像」按钮（`surface` 底、1px `outline`、`edit` 图标、`on-surface-muted`，悬停变 `on-surface`）；点了在下面弹出浮层，标题「选一个头像」，下面六列六行：每列一种形状、每行一种颜色，每格 40px、里面一个 28px 的头像，选中的那格是 `hover` 底加 1px `outline`，点一格就选上并关掉浮层。没选过时头像随名称实时变化，选过之后固定；建好的 Bot 就是弹窗里最后显示的那个头像；职责说明（多行，占位文字「可以先空着，之后在对话里告诉它。例如：负责 /opt/backup 下的备份脚本和每晚的备份任务。」）；模型（选择框）；在哪台机器上干活（选择框：主机在最前面并默认选中，其余机器按名称排，离线的后面写「（离线）」，最后一项是「先不安排」）。只有一台机器且它是在线主机时，自动使用它并隐藏选择框。从机器页打开时预选对应机器。机器列表还没取到时禁用「新建 Bot」，失败时在表单里显示原因和「重试」。没有主机或所选机器已移除时显示「选择机器」，等成员明确选择。按钮「取消」「新建 Bot」。

**新 Bot 的空对话。** 对话还没有消息时，消息区正中是一个 56px、空闲神态的头像，下面是它的名称（`title`），再下面一行 `body-sm`、`on-surface-muted`：「告诉它负责什么、要注意什么，它会自己记住。」机器在线时下面是一排 `button-secondary` 的建议，点了直接发出去：「你能帮我做什么？」「帮我拟一份周会议程」「每个工作日 9 点提醒我整理待办」。没有机器或离线时在输入框上方显示选择或切换机器的操作。

**在对话中选择机器。** 机器在线时在 Bot 名称右侧显示机器图标、名称和「在线」。有多台且 Bot 空闲时带下箭头，点击展开列表。没有机器时，输入框上方只放「为会议助手选择机器」。团队只有一台机器且在线时改为「让会议助手使用主机」，点后直接安排。当前机器离线时显示机器名和「切换机器」，不自动换机。群聊按正文里 @ 的 Bot 分别显示。

浮层标题「团队的机器」，主机排在最前，其余按名称排。每行显示机器名、系统和在线状态，当前机器标「当前」。当前和离线机器不可选。全部离线时入口改为「查看机器」，列表显示最后在线时间和「管理机器」链接。初次安排点选后生效。换机前在同一个浮层确认，说明对全团队和例行任务的影响，以及原机器上的文件不会转移。失败时在原处说明原因。成功后收起浮层，焦点回到输入框，草稿和附件保持不变，不自动发送。

**Bot 的「设置」。** 从上到下是基本信息、所在的机器和删除操作。

1. **基本**：名称（带 56px 头像）、职责说明、模型、思考强度，下面一个 `button-primary`「保存」。思考强度紧挨在模型下面，是和模型同样的选择框，四项「默认 / 低 / 中 / 高」，没有说明；表单里选的模型（或跟随的默认模型）不支持思考时，选择框禁用，下面一行 `label-sm`、`on-surface-muted`：「所选的模型不支持思考」，选中的那一档照样显示。
2. **所在的机器**：一个选择框（选项同新建 Bot 弹窗，当前的那台选中）和右边的 `button-secondary`「换过去」（选的和现在的一样时禁用）。选中另一台机器后提示换机会影响团队和例行任务，原机器上的文件不会转移。它正在执行任务时，选择框和按钮都是禁用态，下面一行 `label-sm`：「它正在执行任务，等任务结束后再换机器。」换好后按钮旁写「已换到 backup-01」。
3. **删除这个 Bot**：「它的对话、例行任务、成果、它自己的技能和连接会一起删除。机器上的工作日志不受影响。」确认弹窗里只写例行任务的条数：「它的对话、3 条例行任务、成果、它自己的技能和连接会一起删除，不能恢复。机器上的工作日志不受影响。」

**Bot 的「详情」。** 顶部居中显示头像、名称、所在机器和职责说明，选择机器与对话共用同一个浮层，下面是三张只读卡片。

1. **Bot 记忆**：Bot 记忆的只读文档（见「文档」）。
2. **自己的技能**：标题右边一个文字链接「在看板里看全部技能」。每条技能一行：`skill` 图标、名称（`mono-md`）、说明（`body-sm`、`on-surface-muted`，一行，超长省略）；点一行进看板里这条技能的详情。
3. **自己的连接**：标题右边一个文字链接「在看板里看全部连接」。每条连接一行：`plug` 图标、名称（`mono-md`）、状态标签；点一行进看板的「连接」（地址带 `#connection-<连接 id>`），滚到这一条并展开它的工具列表。

**看板。** 页面标题「看板」，下面是四段的分段控件。地址：`/board`（记忆）、`/board/skills`、`/board/skills/:id`（技能详情）、`/board/connections`、`/board/deliverables`。全页没有任何新建、修改、删除、填写的控件。

- **记忆**：最上面是团队记忆的文档卡片，标题前面是 `memory` 图标。下面是组标题「各个 Bot 的记忆」，一张卡片里每个 Bot 一行（48px）：`chevron-right`、20px 头像、名称，右边 `label-sm`、`on-surface-muted` 的「1.4 KB · 更新于 昨天 22:14」（空的不写）。默认收起，点一行展开，箭头换成 `chevron-down`，下面按文档的样式渲染这个 Bot 的记忆。
- **技能**：两部分，组标题「团队共享」和「各个 Bot 自己的」；后者每个 Bot 一小组，组头是 20px 头像加名称。每组一张卡片，一条技能一行：`skill` 图标、名称（`mono-md`）、右边 `label-sm`、`on-surface-muted` 的「4 个文件 · 18 KB」；第二行是说明（`body-sm`、`on-surface-muted`，最多两行）；第三行 `label-sm`、`on-surface-faint`「db-01 装于 12-17 10:02」。点一行进详情。
- **技能详情**：左上一个 `button-ghost`「返回技能」，不带图标。标题是 `skill` 图标加名称（`headline-lg` 的字号，等宽字体），旁边一个 `tag` 写归属（「团队共享」或「db-01 自己的」）；下面是说明（`body-md`），再下面一行 `label-sm`、`on-surface-muted`「4 个文件 · 18 KB · db-01 装于 12-17 10:02」。然后三张卡片：「字段」——frontmatter 里 `name`、`description` 以外的字段，一行一个，左边字段名（`mono-sm`、`on-surface-muted`），右边值（`body-sm`；`metadata` 展开成多行）；没有就不显示这张。「SKILL.md」——正文按文档的样式渲染。「文件」——一行一个文件：展开箭头（`chevron-right`，展开后换成 `chevron-down`）、路径（`mono-md`）、右边大小；点一行在它下面展开内容（`tool-output` 的样式，最高 480px，超出滚动），再点收起；二进制文件展开写「二进制文件，不显示内容。」，超过 1 MB 的文本只显示前 1 MB，最后写「只显示了前 1 MB。」没有下载按钮。
- **连接**：分组同技能。一条连接一行：`plug` 图标、名称（`mono-md`）、右边是状态标签；第二行 `mono-sm`、`on-surface-muted`：地址；第三行 `label-sm`、`on-surface-muted`：请求头的名称（「请求头：Authorization」），没有就不显示。按状态补一行：出错时 `label-sm`、`error` 色写原因；等待凭证时 `label-sm`、`attention` 色写「等待凭证：GITHUB_TOKEN」，后面一个行内的 `button-ghost`「到对话里填写」（带 `key` 图标），点了打开那张卡片所在的对话（地址带 `#secret-<连接 id>`）并滚到卡片；找不到卡片所在的对话时不显示这个按钮。最后是一个行内的 `button-ghost`「12 个工具」带 `chevron-right`，点了在下面展开工具列表（箭头换成 `chevron-down`）：一行一个工具，名称（`mono-sm`）加说明（`label-sm`、`on-surface-muted`，一行，超长省略）；没连上过、不知道有哪些工具时不显示这个按钮。已停用的连接除了状态标签以外降到 55% 不透明度，和停用的例行任务一样。
- **成果**：见「成果列表」，每一项多一列交付它的 Bot，没有删除按钮。

**设置页的「通知」。** 「外观」下面一组卡片，标题前面是 `bell` 图标，标题「通知」。一行开关：「在这个浏览器里接收通知」，下面 `label-sm`、`on-surface-muted` 的说明「网页不在前台时，任务结束、有凭证要填时弹一条系统通知。」第一次打开开关时向浏览器申请授权，等结果出来再显示开关的状态。浏览器拒绝了时开关是关的、禁用，说明换成 `attention` 色：「浏览器拒绝了通知。到浏览器的网站设置里允许这个网址发通知，再回来打开。」浏览器不支持时（包括用 HTTP 打开、地址不是 localhost 的时候）开关禁用，说明写「这个浏览器现在不能发通知。用 HTTPS 打开网页才能接收通知。」通知的写法：任务结束的标题是 Bot 的名称（例行任务写「file-server 的例行任务「每日巡检」」；别的 Bot 的例行任务 @ 了它时写「file-server · 巡检员的例行任务「每日巡检」」），在群聊里的后面加「（群聊名）」，如「file-server（巡检）」；内容第一行写任务结果和耗时，如「已完成 · 48 秒」（替 Bot 发的提示，如机器离线，写「未执行」），第二行优先写失败原因，没有时写回复的第一段（最多 80 个字）。凭证卡片的标题是「file-server 要一个凭证」，内容是「连接「github」要 GITHUB_TOKEN，到对话里填写。」点通知打开对应的消息；凭证卡片的还会滚到那张卡片并聚焦输入框。一下子来很多时，每 30 秒最多单独弹 3 条，之后的合成一条，标题「minibot」，内容「还有 2 条新的结果，最新一条：file-server」，不断替换这一条。另外，有未读的对话时，浏览器标签页的标题前面写条数：「(2) minibot」；在 Bot 页，标题里的 minibot 换成当前 Bot 的名称，如「(2) 小林」，标签页图标也换成它的头像。

**设置页「团队」里的文件占用。** 一行 `body-sm`：「成果和附件一共 1.2 GB，存在 server 的数据目录 `files/` 下。」只显示，不能清理（要清理，到 Bot 页的「成果」里删）。

**移除机器的确认。** 机器上有 Bot 时写：「它上面的 2 个 Bot（「会议助手」「file-server」）会变成「没有机器」，对话、记忆、例行任务、技能、连接、成果都保留，之后可以在各自的对话里选择其他机器。」

## Do's and Don'ts

- 要：一个区域只有一个墨色实底按钮。
- 要：状态用颜色加词，词只用上面列出的那几个。
- 要：命令、路径、链接、密钥用等宽字体，并且能一键复制。
- 要：两种模式都检查一遍；文字对比度不低于 4.5:1。
- 要：每个可聚焦元素都有焦点环，每个图标按钮都有 `aria-label`，流式输出的区域加 `aria-live="polite"`。
- 不要：带色偏的灰（米色、暖白、蓝灰）。
- 不要：把 Bot 头像色用在头像和「正在处理」的圆点以外的地方。
- 不要：渐变、毛玻璃、发光；阴影只给弹窗和下拉菜单。
- 不要：小于 12px 的字、负字距、全大写小标题。
- 不要：把命令输出塞进灰色气泡里；它在气泡之间，是白底描边的块。
- 不要：在例行任务页放新建或编辑的入口（PRD R-1、P-4）。
- 不要：在看板、Bot 详情里放编辑记忆、技能、连接的入口，或者导出、启用停用的按钮（PRD 原则 5）；凭证只在对话里的凭证卡片上填。
- 不要：把凭证的值显示在任何地方，包括填好之后的卡片和看板「连接」。
- 不要：用红色表示「已停止」「离线」「已停用」。
- 不要：toast、引导气泡、空页面上的插画。
- 不要：使用 xAI、Grok、OpenAI 的标志和专有字体，也不要照画 GrokBot 的头像：它的花、星、水滴等形状和斜着的眼睛是它的标志性图形。加新的身体形状时用常见的几何形和容易辨认的物件。借的是版式、配色和形状的规律，不是素材；这个产品对外也不叫任何带「Grok」的名字。

## Implementation

`apps/web` 用 Tailwind 4。token 写在 `apps/web/src/index.css` 的 `@theme`，深色值放在 `@media (prefers-color-scheme: dark)` 和 `[data-theme="dark"]` 下。变量名沿用 shadcn/ui 的，这样拷进来的组件不用改类名：

| shadcn 变量 | 取自 |
|---|---|
| `--background` / `--foreground` | `background` / `on-surface` |
| `--card`、`--popover` / `--card-foreground`、`--popover-foreground` | `surface` / `on-surface` |
| `--primary` / `--primary-foreground` | `primary` / `on-primary` |
| `--secondary`、`--muted` / `--secondary-foreground` | `surface-muted` / `on-surface` |
| `--muted-foreground` | `on-surface-muted` |
| `--accent` / `--accent-foreground` | `hover` / `on-surface`（shadcn 的 accent 是悬停底色，不是这里的蓝） |
| `--destructive` | `error` |
| `--border`、`--input` | `outline` |
| `--ring` | `accent` |
| `--sidebar` / `--sidebar-foreground` | `sidebar` / `on-surface` |
| `--radius` | `rounded.md`（10px） |

shadcn 里没有的另加：`--brand`（这里的蓝 `accent`）、`--brand-container`、`--brand-on-primary`，`--success`、`--attention` 和各自的 `-container`，`--online`，`--bot-1` 到 `--bot-6`，`--font-sans`、`--font-mono`，以及弹窗的阴影 `--shadow-popover`。Bot 头像、「正在处理」的圆点和弹窗淡入的关键帧也在 index.css 里。

组件在哪：

| 东西 | 文件 |
|---|---|
| 从 shadcn/ui 拷来、按这份规范改过的基础组件 | `apps/web/src/components/ui/`：button、badge（状态标签和小标签）、card、dialog、alert-dialog（删除确认）、input（输入框、多行、标签、说明）、select、switch、sheet（窄屏的侧栏和详情抽屉） |
| 图标、logo、头像 | `apps/web/src/components/graphics/` |
| 外框、侧栏、顶栏、加载中和空状态这几种占位 | `apps/web/src/components/layout/` |
| 文件卡片、预览弹窗、成果列表 | `apps/web/src/components/files/` |
| 接入模型的弹窗、选模型 | `apps/web/src/components/models/` |
| 新建 Bot 和群聊的弹窗、选头像、选机器 | `apps/web/src/components/bots/` |
| 状态、可复制的内容、Markdown、时区选择 | `apps/web/src/components/` |
| 对话：气泡、工具调用、状态行、输入框、消息列表、文件卡片、凭证卡片 | `apps/web/src/components/chat/` |
| 每个页面的界面（只接收数据和回调） | `apps/web/src/views/` |
| 设计稿：假数据、模拟 Bot 执行的假后端、组件一览 | `apps/web/src/design/`，地址 `/design` |

改了组件或 token 后，打开 `/design` 看一遍浅色和深色。

校验这份文件：`npx @google/design.md lint DESIGN.md`。

## Sources

GrokBot 的部分是照截图做的，颜色是从截图的像素上取的，不是官方公布的值，也没有读过它的样式表（x.ai 和 grok.com 从这台机器连不上）。用到的截图：

- 产品页上的两张应用示意图（侧栏、气泡、「Needs your OK」卡片、输入框）：主区域 `#fcfcfc`，Bot 的气泡 `#f4f4f3`，选中的行 `#efefee`，分隔线 `#e0e0df`，头像的六个颜色。
- flaviocopes.com《A deep dive into Grok Bot》里的实机截图（2026 年 8 月至 9 月的 macOS 应用）：侧栏 `#f7f7f7`，气泡 `#eeeeee`，「Done」标签是绿字加浅绿底，开关的蓝 `#1574ff`，居中的事件行「Created routine」，右侧的例行任务面板。
- xiaohu.ai 转载的官方产品图和深色截图：深色模式是近黑的底、深灰的块、白色的主按钮。

Codex 的部分没有可以核对的出处，是凭对这个产品的印象写的（工具调用是灰色小行、任务结束后有一行耗时）。

本规范自己定的：`surface-muted` 取了两种截图之间的 `#f2f2f2`；所有文字用的颜色（`on-surface-muted`、`accent`、`success`、`attention`、`error`）都比截图里的深，为了达到 4.5:1；深色模式除了「近黑、深灰、白按钮」以外的具体数值；Bot 头像的六种身体、竖着的眼睛和五种神态（GrokBot 只公开说过头像的动作会随空闲、工作、等待、完成而变）；整套中文字号与行高。
