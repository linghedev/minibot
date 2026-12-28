---
version: alpha
name: minibot
description: 面向小团队的通用 Bot 平台。使用系统字体、彩色 Bot 头像和胶囊形输入框，单聊的发送按钮和本人气泡跟随头像配色。
colors:
  # Bot 头像身体的 6 个颜色，两种模式下相同；眼睛固定是白色
  bot-1: "#4fb8a8"
  bot-2: "#9366f7"
  bot-3: "#ec4899"
  bot-4: "#3b82f6"
  bot-5: "#4cc272"
  bot-6: "#f0752e"
  # 单聊气泡、发送按钮和成员头像共用的六种底色，搭配白字
  outgoing-1: "#137465"
  outgoing-2: "#7247c8"
  outgoing-3: "#b12369"
  outgoing-4: "#1061c2"
  outgoing-5: "#187139"
  outgoing-6: "#b34808"
  online: "#0dbb6e"
  light:
    primary: "#1c1c1c"
    on-primary: "#ffffff"
    background: "#fcfcfc"
    sidebar: "#f5f5f5"
    surface: "#ffffff"
    surface-muted: "#f1f1f1"
    hover: "rgba(28, 28, 28, 0.05)"
    selected: "rgba(28, 28, 28, 0.08)"
    bubble: "rgba(28, 28, 28, 0.06)"
    bubble-sheen: "rgba(255, 255, 255, 0.16)"
    on-surface: "#1c1c1c"
    on-surface-muted: "rgba(28, 28, 28, 0.68)"
    on-surface-faint: "rgba(28, 28, 28, 0.56)"
    outline: "rgba(28, 28, 28, 0.12)"
    input-outline: "rgba(28, 28, 28, 0.2)"
    accent: "#1b4ed8"
    accent-container: "rgba(27, 78, 216, 0.08)"
    accent-on-primary: "#9bc0ff"
    success: "#00734f"
    success-container: "rgba(0, 188, 125, 0.1)"
    attention: "#a44400"
    attention-container: "rgba(254, 154, 0, 0.1)"
    error: "#c10007"
    error-container: "rgba(251, 44, 54, 0.08)"
  dark:
    primary: "#f5f5f5"
    on-primary: "#161616"
    background: "#121212"
    sidebar: "#0e0e0e"
    surface: "#1f1f1f"
    surface-muted: "#262626"
    hover: "rgba(245, 245, 245, 0.06)"
    selected: "rgba(245, 245, 245, 0.1)"
    bubble: "rgba(245, 245, 245, 0.04)"
    bubble-sheen: "rgba(255, 255, 255, 0.03)"
    on-surface: "#f5f5f5"
    on-surface-muted: "rgba(245, 245, 245, 0.68)"
    on-surface-faint: "rgba(245, 245, 245, 0.56)"
    outline: "rgba(245, 245, 245, 0.12)"
    input-outline: "rgba(245, 245, 245, 0.2)"
    accent: "#86c9fa"
    accent-container: "rgba(112, 185, 238, 0.12)"
    accent-on-primary: "#1744af"
    success: "#55dbaf"
    success-container: "rgba(85, 219, 175, 0.12)"
    attention: "#ffca72"
    attention-container: "rgba(255, 202, 114, 0.12)"
    error: "#ff9694"
    error-container: "rgba(255, 133, 131, 0.12)"
typography:
  # macOS 下所有常规字重从 400 调到 420，500 和 600 保持原值
  display:
    fontFamily: &sans '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: 26px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.015em
  headline-lg:
    fontFamily: *sans
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.012em
  headline-md:
    fontFamily: *sans
    fontSize: 17px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.008em
  headline-sm:
    fontFamily: *sans
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
  body-lg:
    fontFamily: *sans
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
  body-md:
    fontFamily: *sans
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
  body-sm:
    fontFamily: *sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  title:
    fontFamily: *sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
  avatar:
    fontFamily: *sans
    fontSize: 19px
    fontWeight: 400
    lineHeight: 24px
  label-lg:
    fontFamily: *sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
  label-md:
    fontFamily: *sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
  label-sm:
    fontFamily: *sans
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  mono-md:
    fontFamily: &mono 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
  mono-sm:
    fontFamily: *mono
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
rounded:
  sm: 6px
  md: 10px
  lg: 12px
  xl: 16px
  2xl: 20px
  3xl: 24px
  bubble: 19px
  composer: 22px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
  bubble-gap: 4px
  turn-gap: 16px
  gutter: 24px
  gutter-mobile: 16px
  sidebar-width: 280px
  sidebar-collapsed-width: 72px
  content-max: 768px
  bubble-max: 560px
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
    height: 54px
    padding: 0 8px
  sidebar-row-selected:
    backgroundColor: "{colors.light.selected}"
  avatar-bot:
    backgroundColor: "{colors.bot-1}"
    size: 36px
  avatar-member:
    backgroundColor: "{colors.outgoing-1}"
    textColor: "#ffffff"
    typography: "{typography.avatar}"
    rounded: "{rounded.full}"
    size: 36px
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
    backgroundColor: "{colors.light.bubble}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.bubble}"
    padding: 8px 14px
  # 群聊的默认值，单聊按头像序号使用 outgoing-1 到 outgoing-6
  bubble-self:
    backgroundColor: "{colors.light.primary}"
    textColor: "{colors.light.on-primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.bubble}"
    padding: 8px 14px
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
    borderColor: "{colors.light.input-outline}"
    textColor: "{colors.light.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.composer}"
    height: 44px
    padding: 7px
  card:
    backgroundColor: "{colors.light.surface}"
    textColor: "{colors.light.on-surface}"
    rounded: "{rounded.xl}"
    padding: 16px
  input:
    backgroundColor: "{colors.light.surface}"
    borderColor: "{colors.light.input-outline}"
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

1. **优先显示对话。** 侧栏用彩色头像区分 Bot，消息区用左右位置区分说话人。输入框留在底部。
2. **颜色标明身份和状态。** 彩色头像区分 Bot，绿、蓝、琥珀、红色标签说明状态。正文、侧栏和卡片使用同一组灰阶。
3. **说的话在气泡里，做的事在气泡之间。** Bot 的结论是气泡；它连续执行的命令在气泡之间收成一句灰色的摘要，点开才看到每一步；它交付的文件是气泡之间的一张文件卡片。
4. **看得见，但只在对话里改。** Bot 知道什么、会什么（记忆、技能、连接）在网页上只读，从团队设置和对应的 Bot 详情查看；这些地方不放新建、修改、删除的按钮，也不另写一句「只能看」：没有按钮就说明了（PRD 原则 5）。

中文排版、对话布局和灰阶配色参考 Grok Bot 的 macOS 客户端。工具调用的显示方式参考 Codex。

| 来源 | 取了什么 | 没取什么 |
|---|---|---|
| Grok Bot（界面的主体） | 系统字体与字重、灰阶、侧栏、彩色头像、分组气泡、居中的时间行和胶囊形输入框 | 专有字体、头像原画、语音按钮 |
| Codex（机器做了什么） | 点回复上方的工作时间展开执行步骤，再点某一步查看命令和输出。命令和输出使用等宽字体 | 右侧的差异面板、增删行数 |

## Colors

浅色和深色各一套，token 同名，按 `prefers-color-scheme` 跟随系统，设置里可以手动切换。组件 token 里写的是浅色值，深色模式换成 `colors.dark` 下的同名 token。两种模式都使用中性灰，次要文字和边框由半透明颜色叠在各自的底色上。

- **底色四层。** 页面用 `background`，侧栏用 `sidebar`。输入框、卡片和弹窗用 `surface`。Bot 气泡使用半透明的 `bubble`。命令输出、可复制的内容和标签页的底槽用 `surface-muted`。
- **文字分级。** 标题、导航、控件和收到的消息用 `on-surface`。工具调用、时间分隔和侧栏第二行用 `on-surface-muted`。侧栏时间、占位符、禁用态和展开箭头用 `on-surface-faint`。
- **发送颜色。** 单聊按 Bot 头像色编号取 `outgoing-1` 到 `outgoing-6`，用于自己的气泡和发送按钮，文字和图标用白色。群聊用 `primary` 和 `on-primary`，与其他主按钮一致。
- **蓝色 `accent`**：`@提及`、链接、键盘焦点、「正在处理」和「正在连接」的标签、侧栏的未读标记（`unread-dot`）。自己发出的气泡里，提及加下划线。群聊用 `accent-on-primary`，单聊用白色。
- **状态色**都成对出现，字用本色，底用同名的 `-container`：

| token | 标签上的词 |
|---|---|
| `success` | 已完成、在线、已连上、已填写 |
| `accent` | 正在处理、正在连接 |
| `attention` | 失联、等待凭证、等待你的回复、部分完成 |
| `error` | 执行失败、出错 |
| 灰（`surface-muted` 底、`on-surface-muted` 字） | 已停止、离线、已停用、空闲、待启用、待确认、暂不可用 |

- **Bot 头像色** `bot-1` 到 `bot-6`：饱和的纯色，按 Bot 的 id 的哈希取一个（改名后不变），两种模式下相同，所以颜色就是这个 Bot 的身份。眼睛固定是白色。这个颜色还用在一个地方：侧栏里这个 Bot「正在处理」时的三个跳动圆点。
- **在线圆点** `online`：头像右下角的小圆点，两种模式下相同。

正文和标签的文字与底色的对比度不低于 4.5:1（`on-surface-faint` 不低于 3:1）。状态标签只放在 `background` 和 `surface` 上，不放进灰色气泡里。

## Typography

中文界面使用系统字体，等宽文本优先用系统等宽字体。启用灰度抗锯齿、`case` 和 `calt`。页面不加载网络字体。

- **字号**最小 12px。气泡正文用 15px，侧栏名称和桌面输入框用 14px，侧栏摘要用 13px，时间用 12px。触屏输入框用 16px，避免 iOS 聚焦时放大页面。
- **字重**按平台和用途区分。macOS 的常规字重为 420，其他平台为 400。名称、按钮用 500，标题、Markdown 表头和加粗文字用 600。字体缺少相应字重时由系统匹配。
- **字距**默认不调整。17px、22px 和 26px 标题分别使用 -0.008em、-0.012em 和 -0.015em。
- **行高**按文字用途确定。气泡正文 22px，名称和桌面输入框 20px，侧栏摘要 18px，时间 16px。
- **等宽** `mono-md` / `mono-sm`：命令、文件路径、webhook 链接、配对码、cron 表达式、模型名、token 用量、技能名、连接名、凭证名（`GITHUB_TOKEN`）、MCP 工具名。文件卡片上的文件名不用等宽（它是给人看的名字）。表格里的数字列加 `font-variant-numeric: tabular-nums`。

| token | 用在 |
|---|---|
| `display` | 首次访问、登录页和设计稿首页的标题，设备码 |
| `headline-lg` | 页面标题（设备、应用、资料库、设置）、Markdown 一级标题 |
| `headline-md` | 弹窗标题、Markdown 二级标题 |
| `headline-sm` | Markdown 三级标题。四至六级使用正文字号和 600 字重 |
| `title` | 侧栏里的 Bot 名和成员名、对话顶栏的名称、卡片标题 |
| `avatar` | 直径 36px 及以上的成员头像中的首字 |
| `body-lg` | 触屏设备输入框里的文字 |
| `body-md` | 气泡、记忆、`SKILL.md` 和 Markdown 预览的正文 |
| `body-sm` | 工作时间、桌面输入框、列表、表单、例行任务的指令 |
| `label-lg` | 按钮 |
| `label-md` | 侧栏第二行、分组标题、表头、表单标签、标签页 |
| `label-sm` | 时间、事件行、任务结束后的那一行、状态标签、群聊里气泡上方的名字 |

## Layout

间距以 4px 为基数，只用 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32。

- **整体**：左边固定 `sidebar-width` 的侧栏（`sidebar` 底色），右边是主区域（`background`），中间一条 1px 的 `outline`。
- **侧栏**顶部的产品名、搜索、新建和收起按钮排在同一行。搜索和新建各用一个带细边框的圆形按钮，直径 36px，触屏上为 40px，间隔 8px。点「+」选择「新建 Bot」或「新建群聊」。下面依次放置顶、自定义分组、Bot、群聊和可展开的「已隐藏」。置顶区先列应用，再列对话。应用按置顶时间倒序，对话按最近活动排序，对话行高 54px。行内左右 8px，头像与文字间隔 10px，名称和摘要间隔 1px，行与行之间 4px。底部的「设备」「应用」「资料库」每行高 40px，图标放在直径 30px 的圆里。最后一行高 48px，只显示当前成员的头像和名称，点击整行打开设置。宽屏下最右侧是「收起侧栏」按钮（`menu` 图标）。
- **收起的侧栏**（只在宽屏）宽 `sidebar-collapsed-width`，从上到下是 32px 的 logo、「展开侧栏」按钮、同样的「+」菜单、置顶应用的首字、每个 Bot 一行（54px，只有 36px 头像和在线圆点，有未读时头像右上角加 `unread-dot`）、底部「设备」「应用」「资料库」的图标和当前成员的头像。点成员头像打开设置。群聊、分组标题和空列表的提示都不显示。名称写在悬停提示里（第二行是状态和最近消息摘要）。收没收起记在这个浏览器里，窄屏的抽屉总是展开的。
- **对话页**的单聊顶栏高 60px，只放一个居中的胶囊，里面是 24px 头像和 Bot 名称。点胶囊打开详情面板，宽屏上再点一次收起面板。群聊的顶栏左边是 `#`、群聊名，右边是群里出现过的 Bot 的头像。Bot 的对话和群聊都是一条按时间排列的消息流，没有线程，没有会话列表，也没有「新话题」按钮。
- **对话工作区**在单聊和群聊中按需打开。可用宽度达到 840px 时，工作区初始占右侧 56%，对话至少留 360px，工作区至少留 400px。拖动分隔线或用方向键调整，双击还原比例。「放大」临时占满对话区域，「还原」恢复分栏。宽度不足时在原处查看，手机上占满屏幕。
- **Bot 详情面板**默认收起。窗口宽度达到 72rem 时在对话右侧占 400px，左边一条 1px 的 `outline`，与对话分别滚动。更窄时从右侧打开抽屉，宽度不超过窗口，抽屉遮住对话时保留未读。顶栏高 56px，右侧是关闭按钮，Esc 先关闭最上层弹窗。面板内容四周留 16px。
- **消息区**和底部输入框居中，最宽 `content-max`，左右至少留 16px。消息区再向内收 8px。普通气泡上限取所在行宽度的 80%、560px 和行宽减 82px 中的最小值。表格和代码块可占整行。同组消息间隔 4px，组间隔 16px。输入框离底边 16px。
- **设备、应用、资料库、设置**：内容居中，最宽 `page-max`，左右留 `gutter`。资料库的标题下面是类型筛选和搜索框。
- **应用**页按「全部」「我管理的」切换。列表中写明当前状态、访问范围和运行环境。预览和正式入口分开标明，详情按版本、访问范围、授权和最近日志分组。更换运行环境前写明当前版本、数据保存位置和请求去向。停用保留版本和数据，删除时单独确认。
- **表格**行高 48px，单元格左右 12px。**卡片**内边距 16px，卡片之间 12px。
- **窄屏（小于 768px）**：侧栏收成抽屉；表格每行变成一张卡片；左右留 `gutter-mobile`；可点的东西高度不小于 40px。

## Elevation & Depth

平的。层次靠底色差一级和 1px 的 `outline`。

- 侧栏和主区域：底色不同，加一条 1px 的线。
- 卡片和展开的工具调用使用 `surface` 加 1px `outline`。输入框使用稍深的 `input-outline`。
- 悬停时使用 `hover`，侧栏选中项使用 `selected`。
- 对话输入框使用轻微阴影。浅色为 `0 2px 8px -1px rgba(28,28,28,0.06), 0 1px 2px rgba(28,28,28,0.04)`，深色为 `0 2px 8px -1px rgba(0,0,0,0.32)`。弹窗和下拉菜单保留 1px `outline`，阴影浅色为 `0 12px 32px rgba(0,0,0,0.1)`，深色为 `0 12px 32px rgba(0,0,0,0.5)`。弹窗背后有 `rgba(0,0,0,0.4)` 遮罩。
- 键盘焦点：2px `accent` 色的环，离元素 2px。任何可聚焦的元素都不能去掉它。

## Shapes

圆角大，整体是软的。

| token | 值 | 用在 |
|---|---|---|
| `full` | 9999px | 所有按钮、状态标签、分段控件、成员头像、侧栏里的图标圆 |
| `3xl` | 24px | 弹窗 |
| `composer` | 22px | 对话输入框 |
| `bubble` | 19px | 消息气泡，相邻内角用 6px |
| `xl` | 16px | 卡片（例行任务、表格、设置分组、凭证卡片） |
| `lg` | 12px | 侧栏的行、展开的工具调用、文件卡片 |
| `md` | 10px | 输入控件、可复制的内容、代码块、输入框里待发送的附件 |
| `sm` | 6px | 行内代码、小标签 |

Bot 的头像是六种彩色身体之一加两只眼睛（见 Components 的「头像」一条），成员的头像是彩色圆形加名字的第一个字。一个有眼睛、一个有字，所以不靠颜色也分得出是人还是 Bot。

图标：自己画，不用第三方图标库。16×16 的画布，只按 16px 显示，`stroke="currentColor"`，线宽 1（取 DeepSeek Harness 图标规范的 Regular 档），图形画在 2 到 14 之间、实际约 12px，圆头圆角，全部是线条。图形在 `apps/web/src/components/graphics/icon-glyphs.ts`，画法见 `.agents/skills/minibot-icons/SKILL.md`。不用 emoji 和 Unicode 符号（▸ ■ ⏱）当图标。

0.2 加的图标和用在哪：

| 图标 | 用在 |
|---|---|
| `skill` | 技能：团队设置「技能」和 Bot 详情里每一条技能的前面、技能详情的标题、`skill` 工具调用那一行、装好或删掉技能的事件行 |
| `plug` | 连接：团队设置「连接」和 Bot 详情里每一条连接的前面、`mcp` 工具调用那一行、连接提供的工具的调用那一行、添加或改动连接的事件行 |
| `attach` | 输入框左边的「附上文件」按钮、把文件拖进对话区时的提示 |
| `download` | 文件卡片和成果列表上的下载按钮、预览里的「下载」 |
| `key` | 凭证卡片的标题、团队设置「连接」里「到对话里填写」的按钮 |
| `bell` | 设置页「通知」那一组的标题前面 |
| `edit` | 工作日志里写入和编辑文件的步骤 |
| `search` | 侧栏顶部的「搜索对话和消息」按钮 |
| `menu`（已有） | 宽屏侧栏的「收起侧栏」「展开侧栏」按钮 |
| `file`（已有） | 侧栏和 Bot 页的资料库入口、文件卡片、资料库里不能出缩略图的文件、`deliver` 失败时的那一行 |
| `memory`（已有） | 团队设置里「团队记忆」的标题、`team_memory` 工具调用那一行、更新了团队记忆的事件行 |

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
| 工作环境 | 机器、节点、宿主。指执行整个 Bot 任务的地方，默认由 Server 安排 |
| 设备 | 工作环境、节点。指个人或团队可申请操作的终端，授权由所有者管理 |
| 对话、群聊 | 会话、频道、话题、线程 |
| 任务 | 运行、作业、Job |
| 例行任务 | 定时任务、计划任务、Routine |
| 团队记忆、Bot 记忆、工作日志、配对码 | 知识库、清单、审计日志、Token |
| 更换工作环境、接入设备、解除配对 | 换机器、绑机器、上机、拆机 |
| 成果（Bot 交给团队的文件） | 产出、产物、交付物、输出文件 |
| 附件（成员随消息交给 Bot 的文件） | 上传、上传文件 |
| 技能 | 插件、扩展、能力、Skill |
| 连接；说明文字里第一次出现时写「连接（MCP）」 | 集成、工具箱、MCP 服务器、服务器 |
| 资料库 | 看板、仪表盘、控制台、总览、Dashboard |
| 凭证、凭证卡片 | 密钥卡片、Secret、令牌（Bot 写的说明里提到某个服务的「令牌」照写） |

- **状态只有这几个词**：任务是「正在处理 / 等待你的回复 / 已完成 / 部分完成 / 执行失败 / 已停止 / 失联」，工作环境是「在线 / 离线 / 待启用 / 待确认 / 暂不可用」，设备按归属显示在线、离线或暂停，例行任务是「已启用 / 已停用」，连接是「已连上 / 正在连接 / 等待凭证 / 已停用 / 出错」，凭证是「已填写」。
- **按钮**写动作，必要时带上对象：「发送」「立即触发」「复制链接」「新建 Bot」「保存」「删除这个 Bot」「下载」「换过去」。不用「确定」「提交」。
- **空状态**说明这里会有什么，提供可以立即操作的按钮。例行任务为空时显示「创建例行任务」和「从模板开始」。要告诉 Bot 的内容先填入输入框并聚焦，等成员确认后再发送。从团队资料库或团队设置进入时，有多个 Bot 就先选一个，没有 Bot 就提供「新建 Bot」。

| 哪里 | 提示与操作 |
|---|---|
| 侧栏的 Bot 或群聊列表 | 「新建第一个 Bot」或「新建第一个群聊」 |
| 新 Bot 的对话 | 告诉它负责什么、要注意什么，它会自己记住。 |
| 团队和 Bot 的资料库 | 还没有资料。让 Bot 在对话里交付文档、图片或其他文件，交付后会出现在这里。「生成第一份报告」「用附件生成报告」 |
| Bot 详情「记忆」 | 它还没有记下任何东西。「让 Bot 记住」 |
| Bot 详情「自己的技能」 | 它还没有自己的技能。「安装技能」「从对话创建」 |
| Bot 详情「自己的连接」 | 它还没有自己的连接。「添加连接」 |
| 团队设置「团队记忆」 | 还没有团队记忆。「添加团队记忆」 |
| 团队设置「技能」（一条都没有） | 还没有技能。「安装技能」「从对话创建」 |
| 团队设置「技能」的「团队共享」 | 还没有团队共享的技能。装技能时跟 Bot 说「所有 Bot 都能用」，它会装成团队共享的。 |
| 团队设置「技能」的「各个 Bot 自己的」 | 各个 Bot 都还没有自己的技能。 |
| 团队设置「连接」（一条都没有） | 还没有连接。在对话里让 Bot 接上 GitHub 这类服务。「添加连接」 |
| 团队设置「连接」的「团队共享」 | 还没有团队共享的连接。加连接时跟 Bot 说「所有 Bot 都能用」，它会加成团队共享的。 |

  「各个 Bot 自己的」那一部分只列有内容的 Bot。一个都没有时：技能照常显示组标题，下面写上表那一句；连接不显示这一部分。
- **出错**说什么坏了、现在怎么办：「连不上 server，正在重连…」「工作环境离线，未执行。最后在线：昨天 23:47。」
- **和 server 的实时连接断开时**，主区域顶部出现一行 `attention` 色的提示：「和 server 的实时连接断了，正在重连。这期间页面上的状态可能不是最新的。」连上后自动消失。
- **加载和出错按分组显示**：一页里有几组互不相干的数据时（设置页的模型、团队、成员），每组各自显示加载中、出错的原因和「重试」，一组取不到不影响其他组。
- **不能做的事直接说明**，不要让人找按钮：例行任务页、团队设置和 Bot 详情里只读的那几组（记忆、自己的技能、自己的连接）不写「只能看」「要改到对话里」这类提示，没有按钮就说明了。
- **时间**用 24 小时制：今天写「10:02」，昨天写「昨天 22:14」，更早写「12-19 18:00」，跨年才带年份。耗时写「48 秒」「3 分 12 秒」。例行任务的时间后面带时区：「工作日 09:00（Asia/Shanghai）」。
- **数字和单位**之间留空格（「4 KB」「累计 12 次」）；Bot 回报里的原样输出不改写。
- **标点**用中文全角；提到界面上的名称用「」。
- **名称拼进句子时的空格**：名称挨着中文的那一端是英文字母或数字时留一个空格（「跟 db-01 说点什么」「file-server 上的 Bot」），是中文时不留（「跟主机说点什么」「主机上的 Bot」）；用「」括起来的不加。代码里用 `lib/text/spacing.ts` 的 `zh` 拼。

## Components

组件用到时再从 shadcn/ui 拷入，按这里的 token 改样式，不另起一套。

**按钮。** 四种，高 34px，行内的小按钮高 28px，全部是胶囊形。`button-primary` 墨色实底，一个区域只放一个（表单的「保存」、弹窗的主操作）；`button-secondary` 是 `surface` 加 1px `outline`，其余操作默认用它；`button-ghost` 没有边框，悬停时盖 `hover`，用在行内；`button-danger` 是 `error` 色的字，只用于删除和移除，点了之后弹窗确认，弹窗里的确认按钮用 `button-danger-confirm`。`icon-button` 是 36px 的圆，必须有 `aria-label`。禁用态一律是 `on-surface-faint` 的字，不可点。

**侧栏的行（`sidebar-row`）。** 悬停时使用 `hover`，选中后用 `selected`。Bot 用 36px 头像，右下角用 `status-dot` 标明在线或离线。群聊用 `#`。右边第一行是名称（`title`）和靠右的最近消息时间（`label-sm`），第二行是截成一行的最近消息摘要（`label-md`）。「工作环境离线」「正在处理」「等待你的回复」排在摘要前面。正在处理时加三个用 Bot 自己颜色的小圆点。

- **搜索和整理**。点放大镜，顶行切换为搜索框和「取消」，光标自动移入搜索框。同时查名称、分组和历史消息。选择结果、点「取消」或在输入框按 Esc 退出搜索。对话行的「…」可以限定搜索范围、置顶、移动分组、手动标记未读或隐藏，Bot 还可从这里改名。置顶后暂时移出原组，取消置顶就回到原组。搜索包括隐藏的对话。点击结果定位并短暂标出命中的消息，向上阅读时提供「回到最新」。

- **工作环境状态。** 头像的在线圆点只跟随工作环境。离线显示离线状态，待启用、待确认和暂不可用不画在线圆点。状态文字放在摘要前面。
- **未读标记（`unread-dot`）**。Bot 和群聊都在时间右边加一个 8px 的蓝点，给读屏软件写成「有未读消息」。对话在前台、未被抽屉挡住且读到底时清除新消息标记。手动标未读只影响本机，下次点击该行时清除。
- **置顶应用。** 可在应用列表、应用卡片或正式页面点「置顶」。应用行高 40px，显示应用图标和名称。「…」菜单提供应用详情和取消置顶。全局搜索包括已置顶的应用名称。点行本身直接在主区域使用正式版。
- **底部入口。** 设备、应用、资料库和当前成员。点击成员打开设置。

**头像。** Bot 是一个彩色的小身体加两只竖着的白眼睛，实现在 `apps/web/src/components/graphics/bot-avatar.tsx`。

- **身体**有六种：圆（round）、圆角方（squircle）、胶囊（pill）、云（cloud）、六齿的齿轮（gear）、鹅卵石（pebble）。形状和颜色（`bot-1` 到 `bot-6`）共 36 种，新建 Bot 时选；没选过的（加这个功能之前建的）由 Bot 的 id 算出来。
- **跟着鼠标。** 鼠标移到头像上，或者移到包着头像的链接、按钮上（侧栏里那一行），空闲和完成神态的头像轻轻跳两下。28px 以上的头像，空闲、完成、失败神态时眼睛朝鼠标的方向偏一点（水平最多边长的 4.5%，竖直 3.5%），鼠标离头像超过 360px 或离开窗口时回正；执行中和离线不跟。只认鼠标，触屏不动。
- **神态**表示它此刻在做什么：空闲时偶尔眨眼；执行中身体轻轻上下晃、眼睛左右看；任务完成时眷成两道弯线并跳一下，两颊泛红；失败时眼角下垂；离线时闭眼、变灰，右上角冒出 z（28px 以上才画 z）。
- **在线圆点**只在侧栏和组件页画，描边用头像所在处的底色。
- **成员**按账号 id 从 `outgoing-1` 到 `outgoing-6` 中固定选一种圆形底色，白色首字居中，字母用大写。改名、重新登录和换设备时颜色保持不变。侧栏和当前账号的头像直径 36px，群聊消息和成员列表分别为 28px、32px。小于 36px 时首字用 `body-md`。已离开的成员用灰底问号。
- **尺寸**：侧栏 36px，群聊里气泡旁边 28px，单聊顶栏 24px，任务的状态行 20 ~ 22px，表格和行内 20px，空状态和登录页 56 ~ 72px。头像对读屏软件隐藏，名称总是写在旁边。

**状态标签（`status-chip`）。** 一个 6px 圆点加一个词，高 22px，500 字重。默认是灰的；带状态时换成上面表里的那一对颜色，「正在处理」的圆点换成三个跳动的小点。状态永远是「颜色加词」，不能只有颜色。用在表格、卡片和 Bot 的设置页里；对话里不用它（见下面的「任务结果」）。

**小标签（`tag`）。** 例行任务的触发方式（定时 / webhook / 一次性）：1px `outline` 的小方块，不带颜色。

**分段控件（`segmented-control`）。** 一个 `surface-muted` 的胶囊槽，里面选中的那一段是 `surface` 底加 1px `outline`；名称后面不带数量。不用下划线式的标签页。两处：

- Bot 详情面板顶栏显示「详情 / 例行任务 / 资料库 / 设置」。分别对应 Bot 对话地址下的 `/details`、`/routines`、`/library`、`/settings`，浏览器前进和后退会切换面板，对话和输入框留在原位。
- 「设置」沿用主侧栏，可直接切回对话。分组导航在设置内容左侧，空间不足时收进「设置」标题旁的菜单，按钮显示当前分组。搜索框内不显示快捷键提示。按 `/` 聚焦搜索框，按名称或关键词筛选分组，回车打开首项。切换分组不增加浏览器历史记录，后退一次可回到进入设置前的页面。

**气泡（`bubble-bot` 与 `bubble-self`）。** 收到的消息靠左，用 `bubble` 底和 `on-surface` 字。发出的消息靠右，按发送颜色规则取色。左右内边距 14px，上下 8px。气泡内侧用 0.5px 的 `hover` 描边，顶部向下渐隐，收到的消息用 `bubble-sheen`，发出的消息用 6% 白色。同一组紧邻的气泡在靠发言人一侧将相接的角缩至 6px。遇到工作时间、文件或图片就断开。一次回复里的每个段落是一个单独的气泡，表格和代码块各占一个气泡，宽度可以撑到 100%。气泡里的 Markdown 保留标题层级。行内代码用等宽字，背景取当前文字颜色的 5% 不透明度，表格行间分隔线取 10%。单独一行、指向 server 上文件的图片不放在气泡里（见下面的「正文里的图片」）。工作环境离线时的回复，气泡里的字用 `on-surface-muted`。

**在 Bot 自己的对话里**，气泡旁边不放头像和名字，因为顶栏已经写了是谁。别的成员在这里说的话靠左，按下面群聊的样式带上圆形头像和名字。

**在群聊里**，每个发言的人是一组：左边 28px 头像，右边先是一行 `label-sm` 的名字（成员的名字后面带时间），下面是这一组的气泡和工具调用。Bot 和别的成员都在左边，靠头像的形状区分；我自己的仍然是右边的中性色气泡，不带头像。

**聊天软件。** Bot 设置顶部显示已接入账号和下一步操作。点「接入聊天软件」打开宽度不超过 800px 的弹窗。左边按扫码、凭证、回调、服务器配置分组，支持搜索平台名称、别名和接入方式。右边用 Bot 头像和[平台标识](docs/im-logos.md)说明正在连接的双方。窗口窄于 640px 时，平台列表和详情依次全屏显示，返回列表保留搜索词。

选中平台只显示接入方式。主动获取二维码后才开始授权，显示有效期，可刷新或取消，必要时输入手机验证码。回调地址和服务器配置模板可复制。按实际结果更新连接、个人绑定、验证收件的进度，只收通知的平台跳过绑定。发送绑定码前写明团队可见范围。完成后显示连接状态、最近收件时间和内部群，启用群时单独核对群名。

**来自聊天软件的消息。** 名字旁显示平台标识、群和话题，自己的消息也保留这行。来源变更时另起一组。点来源打开右侧往来记录，窄屏占满可用宽度。回执收起时只概括目的地和发送结果，展开后逐项显示话题、内容、时间和状态。「让 Bot 回复原群」先核对原群、话题和内容，再确认发出。普通输入框和引用操作保持原有行为。

**居中的事件行。** `label-sm`、`on-surface-muted`，居中，前面可以带一个 13px 的图标。用在这几处：时间分隔（「今天 10:02」「昨天 22:14」）；例行任务触发（时钟图标加「file-server 的例行任务「每日巡检」· 今天 09:00」，webhook 触发的换成链接图标）；Bot 建好、改了或删了例行任务（「已创建例行任务「每日巡检」」「已修改例行任务「每日巡检」」「已删除例行任务「每日巡检」」）；Bot 装好、改了归属或删了技能（`skill` 图标：「已安装技能「pg-slow-query」（团队共享）」「已更新技能「pg-slow-query」（db-01 自己的）」「已把技能「pg-slow-query」改成团队共享」「已删除技能「pg-slow-query」」）；Bot 加了、改了、停用、启用或删了连接（`plug` 图标：「已添加连接「github」（file-server 自己的）」「已修改连接「github」」「已停用连接「github」」「已启用连接「github」」「已删除连接「github」」）；Bot 改了团队记忆（`memory` 图标：「已更新团队记忆」）；更换工作环境（`machine` 图标，旧记录显示「小王移除了原工作环境」）。Bot 只是查看（`routine`、`skill`、`mcp` 的 `list`，`team_memory` 的 `read`）、取用技能（`skill use`）、重连连接时不显示事件行，按普通的工具调用显示；调用失败时也按普通的工具调用显示。例行任务触发时，它带来的指令紧跟在事件行下面，作为这个 Bot 的一个气泡；这一次触发的回复（群聊里可能来自几个 Bot）都接在它下面，到下一条事件行或成员的消息为止，中间不插时间分隔。

**工作时间与执行步骤（`tool-line`、`tool-block`、`tool-output`）。** 同一次任务的工具调用按执行顺序收在正文上方，整条回复只显示一次耗时。事件、文件卡片和凭证卡片保留在正文中。

- **工作时间。** 用 `body-sm` 和 `on-surface-muted` 左对齐显示「工作了 33 分 13 秒」。行高至少 40px，左右各留 4px，下面用一条细线与正文隔开。执行步骤可以展开时，文字后留 4px 放向右的箭头，展开后箭头向下。有步骤出错时只在展开后显示出错步数。步骤执行中默认展开，结束后默认收起，成员手动选择后保留其选择。没有可查看的步骤时只显示时间。
- 展开工作时间后，先展示补充消息的接收进度和原消息链接。上下文用量用单行摘要，展开后看估算分布、预留、压缩原因、查找工具和回读结果的次数。
- **步骤（`tool-line`）。** 在工作时间下面缩进 16px，一步一行，不带框、不带底色：前面一个 16px 图标（`bash` 是终端，`read` 和 `deliver` 是文件，`write` / `edit` 是编辑，技能、例行任务、团队记忆和连接用各自的图标），接着是文字，用正文字体（不用等宽），超长省略：`bash` 写命令本身；`read`、`write`、`edit`、`deliver` 写成中文动作加路径，完成后是「已读取 路径」「已写入 路径」「已编辑 路径」「已交付 路径」，执行中是「正在读取 路径」等，失败是「读取 路径 失败」等；其余工具写「工具名 参数」。失败的步骤前面图标是 `error` 色，行尾在展开箭头前加 `error` 色的 `close` 图标（读屏读作「失败」）；执行中加跳动圆点。行尾靠右是展开箭头（收起时向右，展开时向下，`on-surface-faint`）。
- **一步的详情（`tool-block`）。** 点一步，在它下面展开，和那一行的文字左对齐，**不带框、不带底色**，直接放在页面上：上面是完整的命令（等宽，自动换行），`bash` 的命令按 shell 语法上色（这是颜色规则的一个例外，只用在这里：命令名和变量 `brand`，参数和路径 `attention`，引号里的字符串 `success`，选项 `on-surface`，`|`、`;`、重定向 `on-surface-muted`，注释 `on-surface-faint`），别的工具的参数不上色；空一行，下面是 `tool-output`，`on-surface` 色，保留换行、自动换行，最高 320px，超出滚动。完整显示公开工具返回的文字。超过 16,000 个字符时按段显示，在正文下方放「上一段」、当前位置和「下一段」。旧记录有截断标记时最后一行写「这条旧记录只保存了部分输出。」再点收起。

新工具那一行怎么写（图标、收起时的文字）：

| 工具 | 图标 | 收起时 | 说明 |
|---|---|---|---|
| `deliver` | `file` | 成功时不显示这一行，换成一张文件卡片；交付的图片写进了正文时卡片也不显示（图在正文里）；失败时是「交付 路径 失败」，图标和行尾的 `close` 是 `error` 色 | 展开后看到失败的原因 |
| `skill` | `skill` | 「skill use pg-slow-query」「skill install ./pg-slow-query」 | `install`、`move`、`remove` 成功时换成事件行（见上）；`use` 展开后是交给模型的 `SKILL.md` 正文和目录路径 |
| `mcp` | `plug` | 「mcp add github」「mcp reconnect github」 | `add`、`update`、`enable`、`disable`、`remove` 成功时换成事件行；缺凭证时事件行下面接凭证卡片；`request_secret` 只显示凭证卡片 |
| `team_memory` | `memory` | 「team_memory read」 | `append`、`replace` 成功时换成事件行「已更新团队记忆」 |
| `office` | `file` | 「正在渲染办公文档」「已处理办公文档」 | 只用已知操作名和执行状态。文件名、路径、正文、预览和错误原文不进入步骤详情 |
| `browser` | `link` | 「正在操作浏览器」「操作浏览器失败」 | 不展示网址、表单、页面内容或截图，不提供展开入口 |
| `computer` | `machine` | 「正在操作电脑」「已操作电脑」 | 单独显示设备操作状态。只有所有者能查看并决定具体请求。确认时显示目标应用、窗口、单步动作和截图去向 |
| 连接提供的工具 | `plug` | 「github · create_issue」后面跟参数的前 80 个字符（等宽、超长省略） | 写的是连接名和 MCP 服务给的原始工具名，不写拼出来的工具名（`github__create_issue`）；展开后上面是完整参数（格式化的 JSON），下面是结果 |

**执行中。** 回复末尾显示 22px 的工作中头像和「正在处理」。成员可以继续发消息补充要求，按 Esc 不会中断任务。尚无执行步骤时，耗时显示在「正在处理」之后。第一步出现后，计时移到回复上方，每秒更新。模型请求自动重试时，状态行显示「2 秒后自动重试」，倒计时结束后显示「正在重试…」，恢复输出后回到原状态。

**技能草案。** 在原消息中以独立卡片显示技能名。发起人展开后核对纯文本内容，选择仅当前 Bot 或团队共享。同名技能会提示替换全部文件。保存后显示归属与版本，撤销前再次确认。

**任务结果。** 部分完成保留已输出的内容和工作记录，原因行写明「部分完成」和具体原因。正常完成后，回复上方保留最终耗时，末尾去掉头像和完成提示。失联用 `attention` 并说明重连后更新结果。还有待填的凭证卡片时，成功的任务显示「等待你的回复」，点「填写凭证」聚焦卡片。失败或未派发时用 6px 的 `error` 圆点和一行次要文字直接写原因，如「模型响应超时」。已交付文件时圆点用 `attention`，原因前写「部分完成」。停止时用灰点和「已停止」。点击这一行展开完整原因、耗时和工作记录。

**提及（`mention`）。** 默认用 `accent` 色、500 字重，没有底色。自己发出的气泡里按配色规则调整。

**输入框（`composer`）。** 使用 `surface` 底、1px `input-outline` 和 22px 圆角。聚焦时描边换成 `accent`。桌面单行高 44px，左边是「附上文件」（`attach`）和「使用设备」（`machine`），右边是圆形发送按钮。按钮直径均为 28px，与文字间隔 8px。触屏时按钮扩大到 40px。文字最多显示 8 行，超出后滚动。回车发送，Shift + 回车换行。文字超过 20000 个字符时，发送按钮是禁用态，胶囊下面用 `error` 色的 `label-sm` 写「消息不能超过 20000 个字符」。占位文字说明当前会发生什么：Bot 的对话里是「跟会议助手说点什么」，Bot 正在执行时是「会议助手还在做，可以接着补充」。群聊显示负责人或提及提示。输入 `@` 后，可从当前允许协作的 Bot 中选择。

在输入框开头或群聊的 Bot 提及后输入 `/`，在输入框上方显示技能列表。每项显示名称、来源和说明，可按名称或说明搜索。用上下键移动，回车、Tab 或点击填入命令，Esc 收起。选择后光标停在命令后的空格处，保留已有参数。提及多个 Bot 时只显示它们都能用的技能。

**本次任务的设备。** 「使用设备」浮层默认选中「自动选择」。可改为「仅工作环境」或勾选最多 8 台设备。按「我的设备」「团队设备」分组，离线、已暂停或没有可用操作的设备说明原因。勾选时带入当前对话可请求的操作，展开每台设备的「操作范围」可逐项取消。按所选操作提示模型要支持图片输入、工作环境要支持本地文件隔离、文件副本会保留、每次回传网页摘录前须到对应的 Mac 确认。取消最后一项会移除该设备，移除最后一台后保留「仅工作环境」。选定范围仍需所有者授权。群聊不提供读取网页和操作电脑。

**对话草稿。** 在当前标签页按登录成员和对话分开保存文字、附件、设备选择、上传状态、阅读位置和手动展开的工作记录。输入区上方一行显示本次设备，选择失效时先核对再发送。设备和操作范围不写入消息正文，补充消息与重试沿用原任务范围。离开对话时继续上传。发送失败保留草稿，成功只清除本次发出的内容。从模板或消息操作开始时保留已有草稿，取消或发送成功后自动恢复。刷新或退出登录后清空。

**消息操作。** 鼠标悬停或键盘聚焦时显示复制、引用回复和「…」，窄屏和触屏始终显示。引用放在正文上方，可点击查看原消息。更多操作包括继续处理、创建例行任务、保存为技能和重新生成。重新生成先填入输入框，等成员确认发送。工作环境异常时可查看详情，模型问题提供选择或接入模型的入口。

**重试。** 可以安全重试时，原请求的发送者在原因旁看到文字按钮「重试」。另有可用模型时，旁边的下拉菜单提供「换模型重试」。重试沿用原回复的位置和工作记录，保留输入框里的草稿、引用和附件。步骤可能已经改动数据时，显示「查看记录」供成员核对，隐藏重试入口。

**输入框里的附件。** 三种附法：点附件按钮选文件（可以多选）；把文件拖到对话区（消息区和输入框都算）；在输入框里粘贴图片（文件名写成 `paste-时间.png`，如 `paste-1002.png`）。

- **待发送的附件**列在胶囊里、文字的上面，一个附件一个 `attachment-chip`：40px 高，`surface-muted` 底，10px 圆角；左边是 28px 的缩略图（图片）或 `file` 图标，中间是文件名（`label-md`，最宽 160px，超长在中间省略，保留扩展名）和大小（`label-sm`、`on-surface-muted`），右边一个 20px 的移除按钮（`close` 图标，`aria-label`「移除 文件名」）。放不下时换行，胶囊跟着变高。
- **上传**：附上就开始传，大小的位置写「上传中 42%」；传完显示大小。没传上时文件名换成 `error` 色，大小的位置写「没传上 · 重试」。还有附件在传或没传上时，发送按钮是禁用态。有附件时文字可以为空。
- **超限**：单个超过 20 MB、或者超过 10 个时，多出来的不附上，在胶囊下面用一行 `label-sm`、`error` 色说明：「「backup.tar.gz」有 1.2 GB，超过 20 MB，没有附上。」「一条消息最多 10 个附件，多出来的 2 个没有附上。」下一次附文件或发送后消失。
- **拖进来时**，整个对话区盖一层 `hover`，内缩 8px 画一圈 1px `accent` 描边、16px 圆角，正中是 `attach` 图标和一行 `label-lg`：「松开就附上。一条消息最多 10 个，单个不超过 20 MB。」移开或松开后消失。

**卡片（`card`）。** `surface` 底、1px `outline`、16px 圆角，没有阴影。例行任务卡片：第一行是图标、名称、触发方式的小标签和右侧的操作（启用停用的开关，旁边写「已启用 / 已停用」；立即触发；删除）；第二行是指令（`body-sm`）；第三行是一排 `label-sm` 的元信息（时间与时区、发到哪里、下次、上次与结果、累计次数）。图标：定时是时钟，webhook 是链接，启用时用 `success` 色；停用时换成暂停图标、灰色，卡片里除了操作按钮以外降到 55% 不透明度。定时和 webhook 都有时显示时钟，webhook 由小标签表示。

**可复制的内容（`copy-field`）。** 设备接入命令、配对码和 webhook 链接用等宽文字。可在窄屏换行或横向滚动，始终能复制原文。配对码默认遮挡，允许临时显示，清楚标明有效期，不能拼进命令。复制完成在原按钮显示两秒，失败也在原位提示。

**表单控件（`input`）。** 高 40px，`surface` 底、1px `input-outline`、10px 圆角；标签在上方（`label-md`、`on-surface-muted`），说明文字在下方（`label-sm`）；聚焦时描边换成 `accent`，出错时描边和说明文字换成 `error`。多行文本（职责说明）用同样的样式。不可更改的字段直接显示成文字，不放一个禁用的输入框。选项很多的下拉（默认时区有四百多项）用可以输入筛选的选择框：上面是筛选框，下面分「常用」和「全部」两组，常用的是团队当前的、浏览器所在的、`Asia/Shanghai` 和 `UTC`。选模型时按已接入的提供方分组，组标题显示名称和模型数量，组内只写模型名。可按提供方或模型名筛选，用方向键移动，回车选中。窄控件把提供方和模型名分成两行。给 Bot 选模型时，第一项是「默认（xxx）」。

**设置页。** 宽屏时可搜索的分组导航固定在表单左侧，窄屏时从顶部的当前分组展开。分组标题放在卡片上方。卡片内每行一个设置，左侧放标签和必要的说明，右侧放控件，空间不足时控件换到下一行。「通用」依次显示模型、外观和通知。「账号与安全」先显示当前成员的头像、名称和邮箱，右侧放「退出登录」按钮。下方是修改密码表单。团队分组包括模型提供方、网页搜索与获取、团队配置、成员与邀请、团队记忆、技能和连接。

**网页搜索与获取。** 在 `/settings/web` 依次显示「网页搜索提供方」和「网页获取提供方」。每项用整行下拉框，下方说明当前请求交给谁。下方的「提供方」列出名称、服务类型和地址，可添加、编辑、移除。新密钥用密码框输入，保存后不回显。底部「保存」一次提交列表和两项选择。

**模型提供方。** 「通用」和「模型提供方」都有「添加提供方」和默认模型选择框。已接入的提供方在模型列表上方横向排列，显示品牌 Logo、名称、模型数量和默认标记。当前项有下划线，放不下时可横向滚动。切换提供方只更新下方的接入方式、搜索框和模型列表。模型名称、思考能力和操作分列对齐，默认模型置顶，其他模型可直接设为默认。由服务器配置的提供方显示停用位置，隐藏退出按钮。

只在提供方导航、添加提供方的卡片和接入详情中显示 32px 的[品牌 Logo](docs/provider-logos.md)。保留品牌原色和比例，名称始终可见。图片随网页发布，未收录或加载失败时显示名称缩写。模型选择框、下拉分组和模型行只用文字标识提供方和模型。

**添加提供方。** 弹窗最宽 768px。第一步按提供方或模型名搜索，常用提供方排在前面，已接入的标明状态且不可重复选。只能在服务器配置的提供方收在末尾，搜索时展开。选中卡片后点「下一步」，根据支持的方式填 API key 或用账号登录。返回第一步保留筛选和选择，清空密钥。完成后打开新提供方的详情，保留原默认模型。

设置行默认只放标签和控件。去掉说明后，成员会选错什么？会漏掉什么重要后果？出错后会卡在哪一步？说不出具体情况就省略。能用明确的标签或控件避免误操作，就不用再加说明。说明不复述标签和选项，不写实现细节，不自夸，不引用其他按钮的名字。

团队里的时区写「默认时区」，外观不加副标题。模型选择有「默认（xxx）」选项就不用另写说明，通知的说明不重复标签里的「这个浏览器」。重要后果在操作前提示。比如修改密码，开始填写后才在提交按钮旁显示「修改后，其他设备和浏览器需重新登录。」清空表单或修改成功后收起。出错时在原地说明怎么处理。

**表格。** 放在一张 `card` 里，整张表铺满卡片（第一列左侧和最后一列右侧留 16px，中间列 12px），没有竖线，行与行之间 1px `outline`，表头是 `label-md`、`on-surface-muted`，不加底色。悬停和选中整行盖 `hover`，底色铺满卡片，底部角落由卡片的圆角裁切。

**弹窗（`dialog`）。** 默认宽约 440px，24px 圆角，标题用 `headline-md`，操作按钮靠右，主操作在最右。接入模型的弹窗按 pi 给出的步骤逐步显示：提问对应一个输入框（密钥用密码框）或一组选项；授权链接是一个 `copy-field` 加「打开」按钮；设备码用 `display` 字号的等宽字居中显示。关闭弹窗就是取消登录。「更换工作环境」这类有后果但不删除东西的操作用普通弹窗说明后果，主操作是墨色按钮，不用 `button-danger`。退出提供方会删除保存的凭证。确认弹窗说明接入中断后是否清空默认模型、哪些 Bot 正在用它的模型，以及服务器另有配置时仍会保持接入。

**接入设备。** 弹窗先指引在目标 Mac 的桌面端选择「设备 → 接入这台 Mac…」。桌面端配对表单中「谁可以发起请求」默认选「仅自己」。配对时说明团队请求仍须授权。配对后在团队窗口的设备页管理共享状态。展开「使用终端接入」可组合本机允许的操作，默认只勾选「读取文件」「检查磁盘」。选中电脑操作、网页读取或 Office 后才显示相应的组件配置。应用填 1 至 5 个 Bundle ID，网站填 1 至 16 个不含路径的 HTTPS 公网站点，均为每行一个且不能重复。说明设备浏览器每次只访问一个授权站点，域名和端口须一致。读取时禁用脚本，跨站单点登录和依赖脚本的页面可能不可用。终端接入时要保持本机交互终端开启，供所有者核对并确认摘录。填错时在字段下提示，暂停生成配对码并隐藏命令和已有的码。准备好再生成一次性配对码，命令和码分别复制，首次配对在终端核对。过期后隐藏两者，重新生成时保留已填的范围。

**下拉菜单（`dropdown-menu`）。** 侧栏的「+」、对话行的「…」和群聊名后的下箭头都打开菜单，样式和选择框的浮层相同。会删除东西的菜单项用 `error` 色的字，点了之后仍然要弹窗确认。

**文档（团队记忆、Bot 记忆、`SKILL.md` 的只读视图）。** 按 `body-md` 渲染 Markdown，放在一张 `card` 里，右上角用 `label-sm`、`on-surface-muted` 写来源和时间：团队记忆是「3.2 KB · db-01 改于 10:06」；Bot 记忆在 Bot 的详情面板上是「更新于 10:06」（还没记过时不写）。都没有编辑按钮，也不加说明文字。

**工作区内容。** 应用、文档、文件和代码块共用一处查看区域。单项显示标题，多项显示可横向滚动的标签，当前项加下划线。标签上的关闭按钮只关这一项，最右侧的关闭按钮关闭整个工作区。切换标签、缩放窗口和放大时保留输入和滚动位置。[查看工作区示例](docs/apps/workspace.png)。

- 仅刚交付给本人的应用草稿能在宽屏自动展开。正式应用和草稿分开显示。点「继续修改」或「点选修改」将目标带回输入框。
- 文档、文件和代码块可以「引用」到原对话。选中的正文最多带入 1000 个字符，引用后保留原草稿并聚焦输入框。文件提供下载，文档和 PDF 可单独打开，代码块只展示和复制。
- 关闭最后一项后恢复对话。切换到其他对话时关闭所有标签。

**文件卡片（`file-card`）。** 成果和附件共用。`surface` 底、1px `outline`、12px 圆角，高 56px，最宽 360px（窄屏下撑满）。左边是 32px 的方块（`surface-muted` 底、6px 圆角，中间 `file` 图标；卡片上总是图标，缩略图只在上面那一块和成果列表里出现）；中间第一行是文件名（`label-lg`，超长在中间省略、保留扩展名），第二行是 `label-sm`、`on-surface-muted` 的「48 KB · 说明」（附件没有说明，只写大小）；右边是一个 28px 的 `download` 图标按钮（`aria-label`「下载 weekly-report.md」）。

- **图片**：卡片上面多一块大的缩略图，宽同卡片、最高 240px、按比例缩放居中，底色 `surface-muted`，点它也是预览；下面仍是文件名和大小那一行，左边的小方块仍是 `file` 图标。
- **点卡片**。在对话工作区打开 1 MB 以内的文本、Markdown、HTML，以及 PNG、JPEG、GIF、WebP 图片、PDF 和 `.mdoc`。资料库内沿用全屏预览，PDF 交给浏览器打开。其余格式（如 Word、压缩包）直接下载。悬停时文件名那一行盖 `hover`。
- **在 Bot 的回复里**：放在这次 `deliver` 调用的位置，和气泡左对齐，前后和气泡隔 `bubble-gap`；一次交付几个就几张，竖着排。
- **在成员的消息里**：放在这条消息的文字气泡上面，和气泡同一侧（我自己的靠右），竖着排，间隔 `bubble-gap`；没有文字时只有卡片。
- **已删除的成果**：方块里的图标和文件名都换成 `on-surface-faint`，第二行写「文件已删除」，没有下载按钮，点了没反应。

**正文里的图片。** Bot 交付了一张图片（PNG / JPEG / GIF / WebP），又在回复里单独写一行 `![说明](/api/files/<文件 id>?inline=1)` 时，图片显示在正文的这个位置：不放在气泡里，和气泡同一侧（我自己的靠右），最宽 480px（窄屏下撑满）、最高 320px，按比例缩放；`surface-muted` 底、1px `outline`、12px 圆角。点它在工作区打开和文件卡片相同的预览；引用的是别的消息里的文件时，点它在新标签页打开原图。这张图不再单独出文件卡片。成果被删后，这里只写一行「说明：图片已删除」（`label-sm`、`on-surface-muted`）；图片取不到时写「说明：图片取不到」，不留破图。只显示 server 上的文件：外部链接、本机路径的图片按原文留在气泡里，不去加载，因为外部图片会让看消息的每个人向那个网站发请求，被注入的指令可以借它把数据带出去。记忆、Markdown 预览里同样写法的图片也显示出来，点了在新标签页打开。

**资料库文件预览。** 盖住整个窗口（包括侧栏和顶栏），`background` 底。顶部一行：文件名（`headline-md`，超长省略）、大小（`label-sm`、`on-surface-muted`），右边是 `button-secondary`「下载」（带 `download` 图标）和关闭按钮。下面内容区占满剩下的高度：文本用 `tool-output` 的样式（`mono-sm`、`surface-muted` 底、保留换行），居中、最宽 `content-max`；Markdown 按 `body-md` 渲染，居中、最宽 `content-max`；HTML 放进允许脚本、但不给同源权限的沙箱 iframe 里渲染，占满内容区：页面能交互、能提交表单，里面的链接在新标签页打开；碰不到本站的页面和登录态，不能跳走整个页面、弹 alert 这类对话框、下载文件；图片按比例缩放到放得下。空文件写「（空文件）」；没取到内容时写「没有取到内容：原因」和「重试」。超过 1 MB 的文字和 HTML 不能预览（点卡片直接下载），所以这里不会出现截断的文本。

**资料库。** 侧栏的 `/library` 展示全团队的文档和交付的文件，Bot 面板的 `/bots/:botId/library` 只展示这个 Bot 的交付。成员发到对话里的附件不入库。「全部 / 文档 / 文件 / 图片」和搜索框允许同时使用，按文件名或说明搜索，团队入口还可以搜 Bot 名称。窄屏下搜索框排在类型筛选下面。没有匹配项时显示「没有符合条件的资料」。

团队资料库还提供「导入 .mdoc」和「文档回收站」。在线文档显示标题、交付者、更新日期和维护者，管理入口用于交接、设置 Bot 修改权限、移入回收站和恢复。永久删除需要输入完整标题。

**报告文件。** `.mdoc` 使用文件卡片，点开在预览窗口里显示标题、摘要和文档正文。保留图形切换和本地筛选，停用提交操作。顶部沿用文件预览的下载和关闭按钮。关闭后回到原来的对话或列表。预览和导入分开，打开文件不会创建副本。

**文档阅读页。** `/docs/:docId` 的标题下方显示交付者和更新时间。右上角依次是「分享」、含「历史记录」的「…」菜单和「关闭文档」按钮（`close`）。滚动时操作保持可见，窄屏下单独一行。关闭时回到原对话或资料库，直接打开链接则回团队资料库。Esc 优先关闭弹层，输入时不退出文档。留档文档标明版本，提供返回在线文档的链接。`/share/:token` 只展示获准的内容和访问者自己的回执。两种阅读页使用同一个正文组件。图中状态同时标注文字，选择图中节点能定位任务，窄屏表格水平滚动。正文里只有声明过的控件能接收输入。

**文档中的图与简报。** 模块按分组配色。立体图把同一组放在一层，进度图按状态着色，切换时保留当前任务。状态同时显示文字。节点下方说明负责人、进度和详情。时序图使用深色底，回传用虚线，读者主动开始回放。协作图用连线标明成员、汇总者和交付物。插图简报用衬线标题，验收条按编号选择并显示依据。数据看板的指标卡能切换主图，累计图与新增图共用所选日期。切页和回放都在正文内部进行。

**分享文档。** 「团队内部」提供复制链接和 HTML、`.md`、`.mdoc` 三种离线副本。「外部链接」用线条箭头展开各表的列选择，右侧显示已选列数和总数。有效期默认「永不过期」，选「指定失效时间」后再显示日期时间输入框。

**文档历史记录。** 全屏展示所选版本，正文只读。顶栏提供「返回文档」「还原此历史记录」和逐项查看更改的控件。右侧按月倒序排列修改时间与署名。同一修改者在同一分钟内连续提交的记录可以折叠，创建和留档单列。选中项标明当前版本或留档入口，底部可开关「显示更改」。选中一项修改后，正文定位并突出对应段落、任务、图中节点或单元格，对照栏列出前后值。删除的内容仍能在对照栏查看。窄屏下时间列表由「历史记录」唤出。还原前选择范围并确认，禁止还原当前版本。关闭历史视图后保留原阅读状态。

**资料库列表。** 按「今天 / 本周 / 更早」分组，组标题是 `label-md`、`on-surface-muted`，空的组不显示。每组是一张 `card`，里面一行一个文件（高 56px，行与行之间 1px `outline`，悬停盖 `hover`）：左边是 32px 的方块（图片是缩略图，别的是 `file` 图标）；中间第一行是文件名（`label-lg`），第二行 `label-sm`、`on-surface-muted`「48 KB · 说明」；右边依次是：团队资料库多一列交付它的 Bot（20px 头像加名称，Bot 被删除后第一行显示交付时的名称，第二行用 `on-surface-muted` 写「Bot 已删除」），在哪个对话（「在「巡检」」，Bot 自己的对话写「在对话里」），时间，然后是操作。操作是图标按钮：`download`（下载）、`chevron-right`（跳到消息，`aria-label`「跳到消息」）、Bot 页上多一个 `trash`（删除，`button-danger` 的颜色）。点行的其余地方等于点文件卡片（预览或下载）。原对话已删除时，「在哪个对话」写「原对话已删除」，没有跳转按钮。只删除 Bot 时，仍可跳回保留在群聊里的消息。删除先弹确认：「删除「weekly-report.md」？」「删除后对话里的卡片只留下文件名，不能再下载。不能恢复。」两个入口每次都显示 50 条，底部一个 `button-secondary`「再显示 50 条」。窄屏下每一项变成一张卡片，操作排在最下面一行。

**凭证卡片（`credential-card`）。** 出现在 Bot 的回复里，`mcp` 那一行或事件行的下面，和气泡左对齐，最宽 440px（窄屏下撑满）。`surface` 底、1px `outline`、16px 圆角、16px 内边距。

- **待填**：第一行是 `key` 图标加标题（`title`）「连接「github」要一个凭证」；第二行是凭证名（`mono-md`，如 `GITHUB_TOKEN`）；第三行是 Bot 写的说明（`body-sm`、`on-surface-muted`，里面的链接用 `accent`），Bot 没写就不显示；然后是一个密码输入框（`input`，`type="password"`，占位文字「粘贴到这里」）和它右边的 `button-primary`「保存」（输入框为空时禁用）；最下面一行 `label-sm`、`on-surface-muted`：「只存在 server 上，不会出现在对话里，Bot 也看不到。任何成员都可以填。」保存时按钮写「正在保存」；没保存上时在输入框下面用 `error` 色写「没有保存：原因」，卡片保持原样。
- **已填写**：收成一行，仍是卡片的外框：`key` 图标、凭证名（`mono-md`）、`status-chip-success`「已填写」、`label-sm`、`on-surface-muted` 的「小李 · 10:02」。没有再填一次的入口（要换凭证，在对话里告诉 Bot）。
- **不再需要**：收成一行，`key` 图标、凭证名、`label-sm`、`on-surface-muted` 的一句话，分两种：连接还在（Bot 改了连接、不再引用这条凭证）写「连接不再需要它，不用再填。」；连接被删了写「连接已删除，不用再填。」
- **从团队设置跳过来时**：地址带着 `#secret-<连接 id>`，对话滚到这张卡片，输入框获得焦点。卡片不在已经加载的那几页消息里时，只打开对话，不滚动。
- **填完之后对话里的那一行**：以这个 Bot 的名义发的一条消息，样子和工作环境离线时的回复一样（气泡里的字用 `on-surface-muted`）：「小李填写了 GITHUB_TOKEN，连接 github 已连上，提供 12 个工具。」连不上时：「小李填写了 GITHUB_TOKEN，连接 github 没连上：401 Unauthorized。」

**新建 Bot 的弹窗。** 标题「新建 Bot」和头像预览居中，打开时聚焦名称。名称框下面直接放头像选择器。上排六个形状使用当前颜色，选中的沿轮廓描边。下排六个色点，选中的加外圈。形状和颜色可以独立选择，也可以用方向键切换。头像默认随名称变化，手动选过任意一项后固定。创建后沿用预览的头像。

头像下方显示职责说明和模型。只填名称即可创建，模型默认跟随团队，思考强度默认高。模型占满一行，展开后显示默认选项和提供方分组。名称不合规或重名时就近提示。工作环境自动分配，创建弹窗无需读取环境列表。短窗口允许内容滚动，标题和操作始终可见。

**新 Bot 的空对话。** 正中放头像、名称和起步提示。有可用工作环境时提供能填入草稿的建议。工作环境暂不可用时保留输入、附件和引用，提供「重试」和「查看详情」。重试只刷新状态，恢复后由成员发送。

**群聊与提及。** 在光标处输入 `@` 后，浮层列出候选 Bot 的头像、名称和角色。按名称过滤，方向键移动，回车或点击插入，Esc 只收起列表。可一次提及全部群成员，输入框附近预览实际收件人。群聊优先点名，其次引用的 Bot，再到负责人。单聊中提及同事表示可以请它协作，主 Bot 仍接收消息。

设置群聊时显示允许参与的 Bot 和可选的负责人。限制成员的群聊在移除最后一个 Bot 后仍保持受限。负责人和引用失效时不要把旧选择显示成其他 Bot。

**Bot 的「设置」。** 从上到下是基本信息、高级设置和删除操作。

1. **基本**：名称（带 56px 头像）、职责说明、模型、思考强度，下面一个 `button-primary`「保存」。思考强度紧挨在模型下面，是和模型同样的选择框，四项「模型默认 / 低 / 中 / 高」，新建 Bot 选中「高」；表单里选的模型（或跟随的默认模型）不支持思考时，选择框禁用，下面一行 `label-sm`、`on-surface-muted`：「所选的模型不支持思考」，选中的那一档照样显示。
2. **高级设置。** 显示工作环境和状态。仅列出已登记的环境，离线选项不可选，同名时显示环境编号。确认时列出目标和例行任务，说明原文件和摘要的去向及授权影响。正在处理或读取列表失败时不能提交，已有对话仍可阅读。
3. **删除这个 Bot**：「它的对话、例行任务、它自己的技能和连接会一起删除。已交付的文件和文档保留在团队资料库里。原工作环境的日志不受影响。」确认弹窗里只写例行任务的条数：「它的对话、3 条例行任务、它自己的技能和连接会一起删除，不能恢复。已交付的文件和文档保留在团队资料库里。原工作环境的日志不受影响。」

**Bot 的「详情」。** 顶部显示头像、名称、工作环境状态和职责，环境名称取不到时仍能看状态。更换只在高级设置中进行。下面是三张只读卡片。

1. **Bot 记忆**：Bot 记忆的只读文档（见「文档」）。
2. **自己的技能**：标题右边一个文字链接「查看全部技能」。每条技能一行：`skill` 图标、名称（`mono-md`）、说明（`body-sm`、`on-surface-muted`，一行，超长省略）；点一行进团队设置里这条技能的详情。
3. **自己的连接**：标题右边一个文字链接「查看全部连接」。每条连接一行：`plug` 图标、名称（`mono-md`）、状态标签；点一行进团队设置的「连接」（地址带 `#connection-<连接 id>`），滚到这一条并展开它的工具列表。

**团队设置。** 从设置导航的「团队」分组直接打开团队记忆、技能和连接。地址分别是 `/settings/team/memory`、`/settings/team/skills`、`/settings/team/connections`。技能详情用 `/settings/team/skills/:skillId`。旧看板首页和成果链接转到资料库，旧技能和连接链接转到对应子页，保留查询参数和锚点。

- **团队记忆**用一张文档卡片展示全文，标题前面是 `memory` 图标。每个 Bot 自己的记忆在它的详情面板查看。
- **技能**：两部分，组标题「团队共享」和「各个 Bot 自己的」；后者每个 Bot 一小组，组头是 20px 头像加名称。每组一张卡片，一条技能一行：`skill` 图标、名称（`mono-md`）、右边 `label-sm`、`on-surface-muted` 的「4 个文件 · 18 KB」；第二行是说明（`body-sm`、`on-surface-muted`，最多两行）；第三行 `label-sm`、`on-surface-faint`「db-01 装于 12-17 10:02」。点一行进详情。
- **技能详情**：左上一个 `button-ghost`「返回技能」，不带图标。标题是 `skill` 图标加名称（`headline-lg` 的字号，等宽字体），旁边一个 `tag` 写归属（「团队共享」或「db-01 自己的」）；下面是说明（`body-md`），再下面一行 `label-sm`、`on-surface-muted`「4 个文件 · 18 KB · db-01 装于 12-17 10:02」。然后三张卡片：「字段」——frontmatter 里 `name`、`description` 以外的字段，一行一个，左边字段名（`mono-sm`、`on-surface-muted`），右边值（`body-sm`；`metadata` 展开成多行）；没有就不显示这张。「SKILL.md」——正文按文档的样式渲染。「文件」——一行一个文件：展开箭头（`chevron-right`，展开后换成 `chevron-down`）、路径（`mono-md`）、右边大小；点一行在它下面展开内容（`tool-output` 的样式，最高 480px，超出滚动），再点收起；二进制文件展开写「二进制文件，不显示内容。」，超过 1 MB 的文本只显示前 1 MB，最后写「只显示了前 1 MB。」没有下载按钮。
- **连接**：分组同技能。一条连接一行：`plug` 图标、名称（`mono-md`）、右边是状态标签；第二行 `mono-sm`、`on-surface-muted`：地址；第三行 `label-sm`、`on-surface-muted`：请求头的名称（「请求头：Authorization」），没有就不显示。按状态补一行：出错时 `label-sm`、`error` 色写原因；等待凭证时 `label-sm`、`attention` 色写「等待凭证：GITHUB_TOKEN」，后面一个行内的 `button-ghost`「到对话里填写」（带 `key` 图标），点了打开那张卡片所在的对话（地址带 `#secret-<连接 id>`）并滚到卡片；找不到卡片所在的对话时不显示这个按钮。最后是一个行内的 `button-ghost`「12 个工具」带 `chevron-right`，点了在下面展开工具列表（箭头换成 `chevron-down`）：一行一个工具，名称（`mono-sm`）加说明（`label-sm`、`on-surface-muted`，一行，超长省略）；没连上过、不知道有哪些工具时不显示这个按钮。已停用的连接除了状态标签以外降到 55% 不透明度，和停用的例行任务一样。

**设置页的「通知」。** 在「通用」的「外观」下方，单独一张卡片。一行开关：「在这个浏览器里接收通知」，下面 `label-sm`、`on-surface-muted` 的说明「网页不在前台时，任务结束、有凭证要填时弹一条系统通知。」第一次打开开关时向浏览器申请授权，等结果出来再显示开关的状态。浏览器拒绝了时开关是关的、禁用，说明换成 `attention` 色：「浏览器拒绝了通知。到浏览器的网站设置里允许这个网址发通知，再回来打开。」浏览器不支持时（包括用 HTTP 打开、地址不是 localhost 的时候）开关禁用，说明写「这个浏览器现在不能发通知。用 HTTPS 打开网页才能接收通知。」通知的写法：任务结束的标题是 Bot 的名称（例行任务写「file-server 的例行任务「每日巡检」」；别的 Bot 的例行任务 @ 了它时写「file-server · 巡检员的例行任务「每日巡检」」），在群聊里的后面加「（群聊名）」，如「file-server（巡检）」；内容第一行写任务结果和耗时，如「已完成 · 48 秒」（替 Bot 发的提示，如工作环境离线，写「未执行」），第二行优先写失败原因，没有时写回复的第一段（最多 80 个字）。凭证卡片的标题是「file-server 要一个凭证」，内容是「连接「github」要 GITHUB_TOKEN，到对话里填写。」点通知打开对应的消息；凭证卡片的还会滚到那张卡片并聚焦输入框。一下子来很多时，每 30 秒最多单独弹 3 条，之后的合成一条，标题「minibot」，内容「还有 2 条新的结果，最新一条：file-server」，不断替换这一条。另外，有未读的对话时，浏览器标签页的标题前面写条数：「(2) minibot」；在 Bot 页，标题里的 minibot 换成当前 Bot 的名称，如「(2) 小林」，标签页图标也换成它的头像。

**设置页「团队配置」里的文件占用。** 在「存储」中用一行显示「文件占用」及其大小，统计成果和附件的总大小。交付者还在时，可以到 Bot 的资料库里单独删除文件。

**设备页。** 分开显示自己的设备和团队可请求的设备，列出在线状态、暂停状态和当前成员可请求的操作。所有者可管理共享、暂停、本机已开放的操作、持续授权和操作记录。应用、网站和根目录只对所有者可见。网站登录和清除在接入的 Mac 上完成，管理页分别提供桌面端菜单路径和终端命令。终端登录需关窗后手动确认保存。登录或清除后，设备重连时原有授权失效。停用组件会使审批和持续授权失效，重新启用后还需在设备页打开对应操作并保存。收紧策略、撤销授权或解除配对前说明影响，已留在工作区的文件副本和已交付内容不会收回。

**设备确认。** 设备页和原对话使用同一张卡片。只有所有者可见申请人的姓名和邮箱、Bot、设备、实际路径、具体文件变更或命令与参数、接收环境、模型、结果去向和过期时间。读取网页显示完整网址，提醒可能读取登录后的内容，发给 Bot 和模型前须在本机核对并确认实际摘录。读取文件要说明工作区会保留副本。该次读取的共享记录隐藏文件名和正文，团队仍可能从 Bot 的回复、交付文件和后续操作的输出中看到这些内容。Git 查询显示工作目录和操作，Office 提取说明送给模型的是文档文本，电脑操作提醒在 Mac 弹窗逐步复核。完整内容用纯文本，可滚动核对。写入正文有隐藏字符时，提示并展示转义文本。「拒绝」和「仅允许这一次」明确分开。提交中禁用重复操作，过期或异地已处理时立即更新。其他成员只见等待、结束或结果未知等共享状态。

**持续授权。** 读取目录限定成员，说明范围包含子目录，选择根目录时强调覆盖全部文件。目录和例行任务的文件授权都要说明副本保留和团队可见范围。读取网站限定所有者与指定 Bot 的单聊，每次只授权一个 HTTPS 站点，覆盖同域名同端口下登录后可见的页面。持续授权仅免去 minibot 网页上的逐次审批，每次回传摘录前仍须在本机核对并确认。例行任务授权列出版本、指令、维护文档、触发方式和接收对话，说明谁能触发。选中的工作环境或模型发生变化时要求重新选择。

## Do's and Don'ts

- 要：一个区域只有一个墨色实底按钮。
- 要：状态用颜色加词，词只用上面列出的那几个。
- 要：命令、路径、链接、密钥用等宽字体，并且能一键复制。
- 要：两种模式都检查一遍；文字对比度不低于 4.5:1。
- 要：每个可聚焦元素都有焦点环，每个图标按钮都有 `aria-label`，流式输出的区域加 `aria-live="polite"`。
- 不要：带色偏的灰（米色、暖白、蓝灰）。
- 单聊气泡和发送按钮使用与头像同色系的深色，头像原色只用于头像和工作中的圆点。
- 只在消息气泡上加渐隐高光。阴影用于对话输入框、弹窗和下拉菜单。
- 字号至少 12px。正文不压缩字距，分组标题不用全大写。
- 不要：把命令输出塞进灰色气泡里；它在气泡之间，是白底描边的块。
- 例行任务页可以带着创建指令回到对话。新建和编辑的具体要求在对话里交代（PRD R-1、P-4）。
- 不要：在团队设置、Bot 详情里直接编辑、导出、启停记忆、技能或连接（PRD 原则 5）。凭证只在对话里的凭证卡片上填。
- 不要：把凭证的值显示在任何地方，包括填好之后的卡片和团队设置「连接」。
- 不要：用红色表示「已停止」「离线」「已停用」。
- 不要：toast、引导气泡、空页面上的插画。
- 第三方标志只用于标识相应的模型提供方和聊天平台。minibot 的产品标识和操作图标不用第三方标志，界面不用第三方专有字体。不要照画 GrokBot 的头像，它的花、星、水滴等形状和斜着的眼睛是它的标志性图形。加新的身体形状时用常见的几何形和容易辨认的物件。产品对外也不叫任何带「Grok」的名字。

## Implementation

`apps/web` 用 Tailwind 4。token 写在 `apps/web/src/index.css` 的 `@theme`，深色值放在 `@media (prefers-color-scheme: dark)` 和 `[data-theme="dark"]` 下。变量名沿用 shadcn/ui 的，这样拷进来的组件不用改类名：

| shadcn 变量 | 取自 |
|---|---|
| `--background` / `--foreground` | `background` / `on-surface` |
| `--card`、`--popover` / `--card-foreground`、`--popover-foreground` | `surface` / `on-surface` |
| `--primary` / `--primary-foreground` | `primary` / `on-primary` |
| `--secondary`、`--muted` / `--secondary-foreground` | `surface-muted` / `on-surface` |
| `--bubble` / `--bubble-sheen` | `bubble` / `bubble-sheen` |
| `--selected` | `selected` |
| `--outgoing` / `--on-outgoing` | 单聊用对应的 `outgoing-1` 到 `outgoing-6` 和白色，群聊用 `primary` 和 `on-primary` |
| `--muted-foreground` | `on-surface-muted` |
| `--accent` / `--accent-foreground` | `hover` / `on-surface`（shadcn 的 accent 是悬停底色，不是这里的蓝） |
| `--destructive` | `error` |
| `--border` / `--input` | `outline` / `input-outline` |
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
| 对话工作区与应用置顶 | `apps/web/src/components/workspace/`、`components/chat/chat-workspace.tsx`、`components/layout/app-pins.tsx` |
| 文件卡片、预览弹窗、成果列表 | `apps/web/src/components/files/` |
| 接入模型的弹窗、选模型 | `apps/web/src/components/models/` |
| 新建 Bot、群聊成员、头像和工作环境状态 | `apps/web/src/components/bots/` |
| 设备列表、授权和请求确认 | `apps/web/src/views/devices/`、`apps/web/src/components/devices/` |
| 状态、可复制的内容、Markdown、时区选择 | `apps/web/src/components/` |
| 对话：气泡、工具调用、状态行、输入框、消息列表、文件卡片、凭证卡片 | `apps/web/src/components/chat/` |
| 每个页面的界面（只接收数据和回调） | `apps/web/src/views/` |
| 设计稿：假数据、模拟 Bot 执行的假后端、组件一览 | `apps/web/src/design/`，地址 `/design` |

改了组件或 token 后，打开 `/design` 看一遍浅色和深色。

校验这份文件：`npx @google/design.md lint DESIGN.md`。

## Sources

中文界面的字体、字重和尺寸参考本机 Grok Bot 1.15.1 的样式及 macOS 窗口实测值。以下公开截图也用于参考布局和头像设计。

- 产品页上的两张应用示意图（侧栏、气泡、「Needs your OK」卡片、输入框）：主区域 `#fcfcfc`，Bot 的气泡 `#f4f4f3`，选中的行 `#efefee`，分隔线 `#e0e0df`，头像的六个颜色。
- flaviocopes.com《A deep dive into Grok Bot》里的实机截图（2026 年 8 月至 9 月的 macOS 应用）：侧栏 `#f7f7f7`，气泡 `#eeeeee`，「Done」标签是绿字加浅绿底，开关的蓝 `#1574ff`，居中的事件行「Created routine」，右侧的例行任务面板。
- xiaohu.ai 转载的官方产品图和深色截图：深色模式是近黑的底、深灰的块、白色的主按钮。

Codex 的部分没有可以核对的出处，是凭对这个产品的印象写的（工具调用是灰色小行、任务结束后有一行耗时）。

minibot 保留自己的六种头像和五种神态。单聊气泡采用同色系深色，让白字与底色的对比度达到 4.5:1。
