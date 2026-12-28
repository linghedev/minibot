/**
 * 设计稿首页（`/design`）：全部页面的入口，以及组件一览——Bot 头像的形状和神态、按钮、状态、表单、对话零件、弹窗的每一步。
 * 改了组件或 token 后先在这里看一遍浅色和深色。
 */
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import {
  BOT_SHAPES,
  BotAvatar,
  type BotMood,
  botLook,
  MemberAvatar,
} from "#components/graphics/bot-avatar.tsx";
import { Bubble, EventLine, FailureLine, RunLine } from "#components/chat/parts.tsx";
import { SkillDraftCard } from "#components/chat/skill-draft.tsx";
import { WorkLog } from "#components/chat/work-log.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { InlineText } from "#components/markdown.tsx";
import { ModelLoginDialog } from "#components/models/model-login.tsx";
import { ConnectionParts } from "./connections.tsx";
import { ImDraftSample } from "./im.tsx";
import { OnlineBadge, RunBadge } from "#components/status.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription, CardTitle } from "#components/ui/card.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import type { LoginStep, RunStatus, SkillDraft } from "@minibot/protocol/api";
import { DESIGN_MEMBER } from "./fixtures.ts";
import { AttachmentsGallery } from "./attachments.tsx";
import { usePaths } from "#lib/paths.ts";
import { ThemePicker } from "#views/settings/settings.tsx";

const MOODS: { mood: BotMood; label: string }[] = [
  { mood: "idle", label: "空闲：偶尔眨眼" },
  { mood: "working", label: "执行中：晃动、左右看" },
  { mood: "happy", label: "完成：眯眼跳一下" },
  { mood: "sad", label: "失败：眼角下垂" },
  { mood: "offline", label: "离线：闭眼、变灰" },
];

// 给每种形状找一个 id，并让六种形状各用一种颜色，方便一眼看全。
const SAMPLES = BOT_SHAPES.map((shape, i) => {
  for (let n = 0; ; n++) {
    const id = `样例-${n}`;
    const look = botLook(id);
    if (look.shape === shape && look.color === i + 1) return id;
  }
});

const LOGIN_STEPS: { label: string; step: LoginStep }[] = [
  {
    label: "选接入方式",
    step: {
      kind: "choose",
      options: [
        { id: "oauth", label: "用账号登录", hint: "用 Anthropic 的订阅账号授权，不需要 API key" },
        { id: "apiKey", label: "填 API key", hint: "按用量付费的 key" },
      ],
    },
  },
  {
    label: "填 API key",
    step: { kind: "prompt", message: "Anthropic 的 API key", secret: true, placeholder: "sk-…" },
  },
  {
    label: "授权并粘贴地址",
    step: {
      kind: "open-url",
      message: "在浏览器里打开下面的地址，用你的 Anthropic 账号授权。",
      url: "https://auth.example.com/authorize?client_id=pi",
      pasteBack: true,
    },
  },
  {
    label: "设备码",
    step: { kind: "device-code", url: "https://github.com/login/device", code: "7F3K-Q2MD" },
  },
  { label: "等待", step: { kind: "waiting", message: "正在验证…" } },
  { label: "完成", step: { kind: "done", message: "已接入 Anthropic，可以选用它的 2 个模型。" } },
  {
    label: "出错",
    step: { kind: "error", message: "API key 不对：provider 返回 401（未授权）。检查后重试。" },
  },
];

const COLORS = ["青色", "紫色", "粉色", "蓝色", "绿色", "橙色"];

function ReadingSample() {
  const paths = usePaths();
  const [color, setColor] = useState(botLook("bot-host-35").color);
  return (
    <section
      className="grid items-center gap-6 rounded-xl border bg-card p-5 lg:grid-cols-[2fr_3fr] lg:p-6"
      aria-label="排版与配色"
    >
      <div className="space-y-3">
        <h2 className="text-headline-md">单聊配色</h2>
        <div role="group" aria-label="预览头像配色" className="flex flex-wrap gap-2">
          {SAMPLES.map((id, index) => {
            const look = botLook(id);
            return (
              <button
                key={id}
                type="button"
                aria-label={COLORS[index]}
                aria-pressed={color === look.color}
                className="inline-flex size-10 cursor-pointer items-center justify-center rounded-lg hover:bg-accent aria-pressed:bg-selected aria-pressed:ring-1 aria-pressed:ring-input"
                onClick={() => setColor(look.color)}
              >
                <BotAvatar id={id} size={28} />
              </button>
            );
          })}
        </div>
        <Link
          className="inline-flex items-center gap-1 text-label-lg text-brand hover:underline"
          to={paths.bot("bot-host-35")}
        >
          打开团队助手
          <Icon name="chevron-right" />
        </Link>
      </div>
      <div data-bot-color={color} className="flex min-w-0 flex-col gap-4">
        <Bubble self>周六的读书会还能报名吗？</Bubble>
        <div className="flex flex-col items-start gap-1">
          <Bubble>
            <InlineText text="还剩 **8 个名额**，周五中午前填好报名表就行。" />
          </Bubble>
          <Bubble>周六 14:00 见，我们一起聊《乡土中国》。</Bubble>
        </div>
      </div>
    </section>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="space-y-1">
        <h2 className="text-headline-md">{title}</h2>
        {description && <p className="text-body-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function SkillDraftSample() {
  const [id, open] = useState("");
  const [data, setData] = useState<SkillDraft>({
    id: "sample-draft",
    name: "weekly-report",
    botId: SAMPLES[1]!,
    current: { bot: null, team: "v1" },
    content:
      "## 输入\n\n本周报名表和上周汇总。\n\n## 步骤\n\n按报名时间统计人数，对比上周变化。\n\n## 例外\n\n缺少上周数据时只报本周人数。\n\n## 验证样例\n\n上周 120 人，本周 135 人，增加 15 人。",
    state: "pending",
    owner: null,
    version: null,
    canUndo: false,
    replaced: false,
  });
  return (
    <SkillDraftCard
      id={data.id}
      name={data.name}
      review={{
        id,
        open,
        data,
        error: undefined,
        retry: () => {},
        decide: async ({ body }) => {
          if (body.action === "save")
            setData({
              ...data,
              state: "saved",
              owner: body.owner,
              canUndo: true,
              replaced: !!body.expected,
              version: body.expected ? 2 : 1,
            });
          else
            setData({
              ...data,
              state: body.action === "undo" ? "undone" : "discarded",
              canUndo: false,
            });
        },
      }}
    />
  );
}

/** 设计稿首页。 */
export function Gallery() {
  const paths = usePaths();
  const [login, setLogin] = useState<LoginStep>();
  // 示例任务的开始时刻，只在第一次渲染时取一次。
  const [started] = useState(() => Date.now() - 21_000);
  const pages = [
    {
      to: paths.bot("bot-host-35"),
      title: "Bot 页 · 对话",
      note: "周会待办、报名人数和读书会通知",
    },
    {
      to: paths.bot("bot-fs-26"),
      title: "Bot 页 · 工具调用",
      note: "排障、清理日志；发消息后 Bot 会模拟执行（P-2、C-1 ~ C-8）",
    },
    {
      to: paths.bot("bot-backup-23"),
      title: "Bot 页 · 正在处理",
      note: "处理过程中可以发消息补充要求",
    },
    { to: paths.bot("bot-fin-30"), title: "Bot 页 · 空对话", note: "空状态和推荐的问题" },
    {
      to: paths.bot("bot-web-10"),
      title: "Bot 页 · 工作环境离线",
      note: "离线时的回复和提示（C-7）",
    },
    {
      to: paths.botDetails("bot-host-35"),
      title: "Bot 页 · 详情",
      note: "在对话旁查看职责、记忆、技能和连接",
    },
    {
      to: paths.botRoutines("bot-host-35"),
      title: "Bot 页 · 例行任务",
      note: "定时、一次性；启用、立即触发、删除（R-7）",
    },
    {
      to: paths.botRoutines("bot-db-4"),
      title: "例行任务 · webhook",
      note: "可以复制的 webhook 链接（R-4）",
    },
    {
      to: paths.botSettings("bot-backup-23"),
      title: "Bot 页 · 设置",
      note: "名称、职责说明、模型、更换工作环境、删除（N-3、N-4、N-6）",
    },
    {
      to: paths.chat("g-spring"),
      title: "群聊 · 自动接话",
      note: "点名同事、全体 Bot，沿着引用查看活动策划和财务助手的公开回复",
    },
    {
      to: paths.chat("g-people"),
      title: "群聊 · 加入和退出",
      note: "浏览同事们的消息，加入后可以聊天，也可以邀请 Bot",
    },
    {
      to: paths.chat("g-delegation"),
      title: "群聊 · 负责人",
      note: "团队助手安排分工，点开各项任务查看处理进度",
    },
    {
      to: paths.chat("g-patrol"),
      title: "群聊 · 例行任务",
      note: "进度提醒触发两次，几个 Bot 各自回报；失败、离线、接着 @ 一个 Bot；点群聊名可以删除（C-1、C-2、C-6、R-5）",
    },
    {
      to: paths.chat("g-ops"),
      title: "群聊 · 跨环境协作",
      note: "请编辑根据活动策划的回复写邀请短信（场景 5）",
    },
    {
      to: paths.devices,
      title: "设备",
      note: "核对网页、Office、Git 操作，管理设备权限和网站授权",
    },
    { to: `${paths.devices}?empty`, title: "设备 · 首次接入", note: "生成配对码并模拟在终端确认" },
    { to: `${paths.devices}?viewer`, title: "设备 · 团队成员", note: "只看到共享设备的公开信息" },
    {
      to: paths.bot("bot-fs-26"),
      title: "对话 · 使用设备",
      note: "勾选多台设备并逐台调整操作范围，或把本次任务限定在工作环境",
    },
    {
      to: paths.bot("bot-host-35"),
      title: "对话 · 只读授权",
      note: "所有者核对文件路径和结果去向后允许一次",
    },
    {
      to: paths.chat("g-patrol"),
      title: "群聊 · 设备授权",
      note: "核对长命令、参数和文件替换内容",
    },
    { to: `${paths.chat("g-patrol")}?viewer`, title: "群聊 · 旁观者", note: "只显示设备操作状态" },
    {
      to: paths.library,
      title: "资料库",
      note: "搜索所有 Bot 交付的文件和图片，包括已删除的 Bot 留下的资料",
    },
    {
      to: paths.botLibrary("bot-fs-26"),
      title: "Bot 页 · 资料库",
      note: "只看这个 Bot 的交付记录，预览文件、回到消息或删除",
    },
    { to: paths.team("memory"), title: "团队设置", note: "查看团队记忆、技能和连接" },
    {
      to: paths.settings,
      title: "设置",
      note: "通用、账号与安全、团队配置、成员与邀请。修改密码时，当前密码填 wrongpass 看出错（A-2）",
    },
    {
      to: paths.setting("models"),
      title: "设置 · 模型提供方",
      note: "添加提供方、搜索模型、切换默认模型和退出。API key 填 wrong 看出错（M-3、M-5）",
    },
    {
      to: paths.setting("team"),
      title: "设置 · 团队配置",
      note: "默认时区、设备管理入口和文件占用",
    },
    {
      to: `${paths.home}/reads`,
      title: "未读和通知",
      note: "侧栏的未读标记（含执行中、离线、待启用），设置页「通知」的几种状态（C-13、C-14）",
    },
    { to: paths.setup, title: "首次访问", note: "创建账号、接入模型、选默认模型（D-4）" },
    { to: paths.login, title: "登录", note: "密码填 wrongpass 可以看到出错的样子（A-1）" },
    { to: paths.invite("demo"), title: "通过邀请注册", note: "A-1" },
    { to: paths.invite("expired"), title: "邀请失效", note: "显示 server 给的原因（A-1）" },
    { to: paths.reset("demo"), title: "重置密码", note: "用同事生成的重置链接设新密码并登录" },
    {
      to: paths.reset("used"),
      title: "重置链接失效",
      note: "地址写 used、expired、revoked 看各自的原因",
    },
  ];
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-page flex-col gap-8 px-4 py-8 md:px-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-display">minibot 设计稿</h1>
            <p className="text-body-sm text-muted-foreground">
              使用模拟数据，可以试发消息和切换外观。刷新后对话恢复原样。
            </p>
          </div>
          <ThemePicker />
        </header>

        <ReadingSample />

        <Section title="页面">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pages.map((p) => (
              <Link key={p.to} to={p.to} className="rounded-xl border bg-card p-4 hover:bg-accent">
                <span className="block text-title">{p.title}</span>
                <span className="mt-1 block text-body-sm text-muted-foreground">{p.note}</span>
              </Link>
            ))}
          </div>
        </Section>

        <Section
          title="Bot 头像"
          description="形状和颜色由 Bot 的 id 决定，改名后不变。神态表示它此刻在做什么，系统设置了「减少动态效果」时全部静止。"
        >
          <Card className="overflow-x-auto">
            <table className="text-center">
              <thead>
                <tr className="text-label-sm text-muted-foreground">
                  <th className="px-3 pb-2 text-left font-normal">形状</th>
                  {MOODS.map((m) => (
                    <th key={m.mood} className="px-3 pb-2 font-normal">
                      {m.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SAMPLES.map((id, i) => (
                  <tr key={id}>
                    <td className="px-3 py-2 text-left font-mono text-mono-sm text-muted-foreground">
                      {BOT_SHAPES[i]}
                    </td>
                    {MOODS.map((m) => (
                      <td key={m.mood} className="px-3 py-2">
                        <BotAvatar id={id} size={56} mood={m.mood} className="mx-auto" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card className="flex-row flex-wrap items-end gap-6">
            {[20, 24, 28, 40, 72].map((size) => (
              <span
                key={size}
                className="flex flex-col items-center gap-2 text-label-sm text-muted-foreground"
              >
                <BotAvatar
                  id={SAMPLES[0]!}
                  size={size}
                  presence="online"
                  ringClassName="border-card"
                />
                {size}px
              </span>
            ))}
            <span className="flex flex-col items-center gap-2 text-label-sm text-muted-foreground">
              <BotAvatar
                id={SAMPLES[3]!}
                size={40}
                mood="offline"
                presence="offline"
                ringClassName="border-card"
              />
              离线
            </span>
            <span className="flex flex-col items-center gap-2 text-label-sm text-muted-foreground">
              <MemberAvatar member={DESIGN_MEMBER} size={40} />
              成员
            </span>
          </Card>
        </Section>

        <Section title="按钮与状态">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <Button>保存</Button>
              <Button variant="outline">立即触发</Button>
              <Button variant="ghost">停用</Button>
              <Button variant="destructive">删除这个 Bot</Button>
              <Button variant="destructive-soft">确认删除</Button>
              <Button disabled>保存</Button>
              <Button size="icon" aria-label="发送">
                <Icon name="send" />
              </Button>
              <Button variant="outline" size="icon" aria-label="复制">
                <Icon name="copy" />
              </Button>
              <Button variant="outline" size="sm">
                复制链接
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(
                ["running", "succeeded", "partial", "failed", "cancelled", "lost"] as RunStatus[]
              ).map((s) => (
                <RunBadge key={s} status={s} />
              ))}
              <OnlineBadge online />
              <OnlineBadge online={false} />
              <Badge variant="outline">定时</Badge>
              <Badge variant="outline">webhook</Badge>
              <Badge variant="outline">一次性</Badge>
            </div>
          </Card>
        </Section>

        <Section title="表单">
          <Card className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="g-name">名称</Label>
              <Input id="g-name" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="g-bad">名称（出错）</Label>
              <Input id="g-bad" defaultValue="活动策划" aria-invalid />
              <FieldHint error>已经有一个叫「活动策划」的 Bot 了，换一个名称</FieldHint>
            </div>
            <div className="flex flex-col gap-1.5 md:col-span-2">
              <Label htmlFor="g-prompt">职责说明</Label>
              <Textarea
                id="g-prompt"
                defaultValue="整理会议纪要，列出每项待办的负责人和截止日期。"
              />
            </div>
            <label className="flex items-center gap-3 text-body-sm">
              <Switch defaultChecked /> 已启用
            </label>
            <CopyField value="http://192.168.1.10:3000/hook/9pLc2vRtXw7Bq4mZ" label="复制链接" />
          </Card>
        </Section>

        <Section
          title="附件"
          description="成员随消息交给 Bot 的文件（D7）：输入框里待发送的附件、超限的说明、消息里的附件。"
        >
          <AttachmentsGallery />
        </Section>

        <Section
          title="对话零件"
          description="成员的消息靠右，Bot 的回复靠左。点回复上方的工作时间展开执行步骤，再点一步查看命令和输出。"
        >
          <Card className="gap-2">
            <EventLine>今天 10:02</EventLine>
            <div className="flex flex-col items-end">
              <Bubble self>
                <InlineText
                  text="@活动策划 和昨天比增加了多少人？"
                  mentions={new Set(["活动策划"])}
                  onPrimary
                />
              </Bubble>
            </div>
            <WorkLog
              run={{
                id: "r2",
                status: "succeeded",
                startedAt: started - 1_993_000,
                endedAt: started,
                inputs: [{ messageId: "gallery-ask", state: "applied" }],
                context: {
                  request: 7,
                  kind: "main",
                  window: 64000,
                  system: 1900,
                  tools: 5300,
                  history: 3400,
                  results: 2000,
                  images: 0,
                  reserved: 8000,
                  estimated: 12600,
                  input: 12820,
                  output: 300,
                  cacheRead: 6000,
                  cacheWrite: 0,
                  elapsedMs: 800,
                  compactions: 1,
                  reason: "history",
                  searches: 1,
                  matches: 1,
                  reads: 2,
                  readHits: 2,
                  warnings: 0,
                },
              }}
              steps={[
                {
                  kind: "tool",
                  id: "g1",
                  tool: "bash",
                  target: "df -h",
                  state: "ok",
                  output: "/dev/sda2  200G  122G   78G  61% /",
                },
                {
                  kind: "tool",
                  id: "g2",
                  tool: "write",
                  target: "/etc/cron.weekly/clean-nginx-logs",
                  state: "ok",
                  output: "#!/bin/sh",
                },
                {
                  kind: "tool",
                  id: "g3",
                  tool: "bash",
                  target: "ls /mnt/nas/backup",
                  state: "error",
                  output: "Permission denied",
                },
                {
                  kind: "tool",
                  id: "g5",
                  tool: "mcp__events__signups",
                  target: "本周报名记录",
                  state: "ok",
                  output: Array.from(
                    { length: 850 },
                    (_, i) => `报名记录 ${i + 1} · 已确认参加本周的活动。`,
                  ).join("\n"),
                },
              ]}
            />
            <div className="flex flex-col items-start gap-1.5">
              <Bubble>
                根分区用了 96%。<strong className="font-semibold">/var/log/nginx 占 41G</strong>。
              </Bubble>
              <Bubble muted>工作环境离线，未执行。最后在线：昨天 23:47。</Bubble>
            </div>
            <WorkLog
              run={{ id: "r1", status: "running", startedAt: started }}
              steps={[
                {
                  kind: "tool",
                  id: "g4",
                  tool: "bash",
                  target: "apt-get upgrade -y",
                  state: "running",
                },
              ]}
            />
            <RunLine
              botId={SAMPLES[1]!}
              run={{ id: "r1", status: "running", startedAt: started }}
              showDuration={false}
            />
            <FailureLine
              message={{
                id: "m3",
                chatId: "gallery",
                author: { kind: "bot", id: SAMPLES[1]! },
                createdAt: started,
                run: { id: "r3", status: "failed", startedAt: started, endedAt: started + 64_000 },
                parts: [{ kind: "notice", text: "任务失败：连接中断。" }],
              }}
              issue={{ kind: "failed", title: "连接中断", detail: "连接中断。" }}
              steps={[]}
            />
            <SkillDraftSample />
            <ImDraftSample />
            <EventLine icon="clock">团队助手的例行任务「进度提醒」· 今天 09:00</EventLine>
            <EventLine>已创建例行任务「进度提醒」</EventLine>
            <EventLine>已修改例行任务「进度提醒」</EventLine>
            <EventLine>已删除例行任务「进度提醒」</EventLine>
          </Card>
        </Section>

        <Section
          title="连接和凭证卡片"
          description="Bot 加了连接时是一行事件；要令牌时它的回复里出现凭证卡片，任何成员填了都行，值只存在 server 上。"
        >
          <ConnectionParts />
        </Section>

        <Section
          title="接入模型的每一步"
          description="server 把 pi 登录过程中的提问转成这几种，网页按顺序显示（PRD M-5、M-6）。"
        >
          <Card>
            <CardTitle>点一个看弹窗</CardTitle>
            <CardDescription>
              在「设置」里点「添加提供方」会走一遍完整的模拟流程。API key 填 wrong 会出错。
            </CardDescription>
            <div className="flex flex-wrap gap-2">
              {LOGIN_STEPS.map((s) => (
                <Button key={s.label} variant="outline" size="sm" onClick={() => setLogin(s.step)}>
                  {s.label}
                </Button>
              ))}
            </div>
          </Card>
          <ModelLoginDialog
            provider={{
              id: "anthropic",
              name: "Anthropic",
              connected: false,
              auth: ["oauth", "apiKey"],
              models: [],
              thinkingModels: [],
            }}
            step={login}
            onAnswer={() => {}}
            onRetry={() => {}}
            onClose={() => setLogin(undefined)}
          />
        </Section>
      </div>
    </div>
  );
}
