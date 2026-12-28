/** 平台授权和接入后的账号管理。切换平台时由外层卸载表单，凭证只留在当前表单中。 */
import { useState, type ReactNode } from "react";
import { QRCodeCanvas } from "qrcode.react";
import {
  eventOnly,
  channelGuide,
  scanPlatformSchema,
  type ScanPlatform,
  imPinSchema,
  imCredentialsSchema,
  platformName,
  type ImApp,
  type ImCode,
  type ImCredentials,
  type ImPlatform,
  type ImScan,
} from "@minibot/protocol/api";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Label, FieldHint } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { zh } from "#lib/text/spacing.ts";
import { useNow } from "#lib/use-now.ts";
import { useAction } from "#lib/use-action.ts";
import { callbackAddress, supportsGroups, setupStage } from "./im-settings.logic.ts";

/** 每个 Bot 同一平台只能有一个活动账号。 */
export type Target = { botId: string; platform: ImPlatform };
/** 选中其他平台或关闭时清理本轮扫码。页面负责所有网络请求和刷新。 */
export type Actions = {
  select: (target?: Target) => void;
  refresh: () => Promise<unknown>;
  clear: () => void;
  scan: (id: string, platform: ScanPlatform) => Promise<void>;
  verify: (id: string, pin: string) => Promise<void>;
  save: (id: string, body: ImCredentials) => Promise<ImApp>;
  code: (id: string) => Promise<ImCode>;
  approve: (id: string, approved: boolean) => Promise<void>;
  disconnect: (id: string) => Promise<void>;
  unbind: (id: string) => Promise<void>;
};

function External({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
      {children}
    </a>
  );
}
function Remaining({ expiresAt }: { expiresAt: number }) {
  const seconds = Math.max(0, Math.ceil((expiresAt - useNow(true)) / 1000));
  return (
    <span>
      {seconds
        ? Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒后失效"
        : "已过期，请重新生成"}
    </span>
  );
}

function Help({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group/help text-label-md text-muted-foreground">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <Icon name="chevron-right" className="shrink-0 group-open/help:rotate-90" />
        {summary}
      </summary>
      <div className="mt-2 space-y-2 rounded-lg bg-muted p-3 wrap-anywhere">{children}</div>
    </details>
  );
}

/** 在同一平台内切换扫码和手动凭证会撤销未完成的扫码。提交前统一使用协议校验。 */
export function Configure({
  target,
  actions,
  scan,
  scanError,
  needsPin,
}: {
  needsPin: boolean;
  target: Target;
  actions: Actions;
  scan: ImScan | undefined;
  scanError: string | undefined;
}) {
  const { platform, botId } = target;
  const [manual, setManual] = useState(false);
  const [lark, setLark] = useState(false);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [useProfile, chooseProfile] = useState(false);
  const [fields, updateFields] = useState<Record<string, string>>({});
  const native = platform === "feishu" || platform === "telegram";
  const guide = native ? undefined : channelGuide(platform);
  const inline = !!guide?.fields && !useProfile;
  const scanKey = scanPlatformSchema.safeParse(platform).data;
  const [pin, setPin] = useState("");
  const qr = useAction(async () => {
    setPin("");
    if (scanKey) await actions.scan(botId, scanKey);
  });
  const verify = useAction(async () => {
    const check = imPinSchema.safeParse({ pin });
    if (!check.success) throw new Error(check.error.issues[0]?.message);
    if (scan) await actions.verify(scan.id, check.data.pin);
    setPin("");
  });
  const service = platformName(platform);
  const callback = callbackAddress(window.location.origin, botId, platform);
  const submit = useAction(async () => {
    const result = imCredentialsSchema.safeParse(
      platform === "feishu"
        ? { platform, appId: id, secret, lark }
        : platform === "telegram"
          ? { platform, secret }
          : { platform, ...(inline && { fields }) },
    );
    if (!result.success) throw new Error(result.error.issues[0]?.message ?? "请检查凭证");
    await actions.save(botId, result.data);
    setSecret("");
    updateFields({});
  });

  const scanning = scanKey && !manual;
  const now = useNow(!!scan);
  const expired = scan && scan.expiresAt <= now;
  const available = scan && !expired && !scanError;
  return (
    <div className="space-y-5">
      {scanKey && platform !== "weixin" && (
        <div
          role="group"
          aria-label="接入方式"
          className="grid grid-cols-2 rounded-lg bg-muted p-1"
        >
          {["扫码创建", platform === "feishu" ? "已有应用 / Lark" : "手动填写"].map((label, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={manual === !!i}
              disabled={submit.pending || verify.pending}
              className="h-8 cursor-pointer rounded-md text-label-lg text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border"
              onClick={() => {
                if (manual === !!i) return;
                actions.clear();
                qr.reset();
                verify.reset();
                submit.reset();
                setPin("");
                setManual(!!i);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {scanning ? (
        <div className="space-y-4 text-center">
          {available ? (
            <div className="flex flex-col items-center gap-2">
              <div className="overflow-hidden rounded-xl border">
                <QRCodeCanvas
                  value={scan.url}
                  size={184}
                  marginSize={4}
                  title={zh`使用${service}扫码`}
                />
              </div>
              <p>
                {needsPin
                  ? "已扫码，请继续验证"
                  : zh`打开${platform === "feishu" ? "飞书" : service}扫一扫，在手机上确认授权`}
              </p>
              <FieldHint>
                <Remaining expiresAt={scan.expiresAt} />
              </FieldHint>
            </div>
          ) : (
            !scanError && (
              <p className="text-body-sm text-muted-foreground">
                {expired
                  ? "二维码已过期，请刷新后重新扫码。"
                  : platform === "weixin"
                    ? "用微信扫一扫，在手机上确认关联机器人。"
                    : zh`用${platform === "feishu" ? "飞书" : service}扫一扫，在手机上确认创建专用机器人。`}
              </p>
            )
          )}
          {available && needsPin && (
            <form
              className="space-y-2 text-left"
              onSubmit={(e) => {
                e.preventDefault();
                void verify.run();
              }}
            >
              <Label htmlFor="im-verify">手机显示的验证码</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="im-verify"
                  inputMode="numeric"
                  type="password"
                  autoComplete="one-time-code"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
                <Button type="submit" disabled={verify.pending || !pin}>
                  {verify.pending ? "确认中…" : "确认验证码"}
                </Button>
              </div>
              {verify.error && <FieldHint error>{verify.error}</FieldHint>}
            </form>
          )}
          {(qr.error || scanError) && <FieldHint error>{qr.error ?? scanError}</FieldHint>}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {available && <External href={scan.url}>打开授权页</External>}
            <Button
              variant={available ? "ghost" : "default"}
              className={available ? undefined : "h-10 w-full"}
              disabled={qr.pending || verify.pending}
              onClick={() => void qr.run()}
            >
              {qr.pending ? "获取中…" : scan ? "刷新二维码" : "获取二维码"}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit.run();
          }}
        >
          {platform === "feishu" && (
            <>
              <div className="flex items-center justify-between gap-2">
                <External
                  href={lark ? "https://open.larksuite.com/app" : "https://open.feishu.cn/app"}
                >
                  {lark ? "打开 Lark 开放平台" : "打开飞书开放平台"}
                </External>
                <label className="inline-flex items-center gap-2 text-label-md text-muted-foreground">
                  国际版 Lark
                  <Switch checked={lark} onCheckedChange={setLark} />
                </label>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="im-app-id">App ID</Label>
                <Input
                  id="im-app-id"
                  autoComplete="off"
                  value={id}
                  placeholder="cli_…"
                  onChange={(e) => setId(e.target.value)}
                />
              </div>
            </>
          )}
          {platform === "telegram" && (
            <div className="space-y-1.5">
              <p>
                打开 <External href="https://t.me/BotFather">@BotFather</External>，发送{" "}
                <code className="rounded-sm bg-muted px-1.5 py-0.5 text-mono-md">/newbot</code>
              </p>
              <p className="text-body-sm text-muted-foreground">
                填写名称，再设置以 bot 结尾的用户名。
              </p>
            </div>
          )}
          {native && (
            <div className="space-y-1.5">
              <Label htmlFor="im-secret">
                {platform === "telegram" ? "Bot Token" : "App Secret"}
              </Label>
              <Input
                id="im-secret"
                type="password"
                autoComplete="new-password"
                placeholder={
                  platform === "telegram" ? "粘贴 BotFather 提供的令牌" : "粘贴 App Secret"
                }
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
              <FieldHint>
                {platform === "telegram"
                  ? "请使用未接入其他服务的机器人。"
                  : "先启用机器人能力，连接成功后再配置长连接订阅。"}
              </FieldHint>
            </div>
          )}
          {guide && (
            <>
              <p className="text-muted-foreground">
                {guide.help} <External href={guide.url}>接入说明</External>
              </p>
              {callback && (
                <div className="space-y-1.5">
                  <Label>消息回调地址</Label>
                  <CopyField value={callback} />
                  <FieldHint>
                    保存后在平台填写并验证。
                    {!callback.startsWith("https://") && "请将域名换成可访问此服务的 HTTPS 地址。"}
                  </FieldHint>
                </div>
              )}
              {!inline && (
                <div className="space-y-2">
                  <p>请管理员将配置文件保存到服务器上的以下位置，仅允许运行服务的账号读写。</p>
                  <CopyField
                    value={
                      "${MINIBOT_HOME:-$HOME/.minibot}/im/" +
                      botId +
                      "/" +
                      platform +
                      "/config.json"
                    }
                  />
                  <FieldHint>复制模板，替换示例值后保存。</FieldHint>
                  <CopyField multiline value={JSON.stringify(guide.template, null, 2)} />
                </div>
              )}
              {inline &&
                Object.entries(guide.fields!).map(([key, title]) => (
                  <div key={key} className="space-y-1.5">
                    <Label htmlFor={key}>{title}</Label>
                    <Input
                      id={key}
                      autoComplete="new-password"
                      type={
                        key.endsWith("_ID") || ["PUBLIC_URL", "NUMBER", "ACCOUNT_SID"].includes(key)
                          ? "text"
                          : "password"
                      }
                      placeholder={key === "PUBLIC_URL" ? callback : undefined}
                      value={fields[key] ?? ""}
                      onChange={(e) => updateFields({ ...fields, [key]: e.target.value })}
                    />
                  </div>
                ))}
              <FieldHint>
                {eventOnly(platform) ? "只接收通知，不会触发任务。" : "请使用可信的内部账号。"}
              </FieldHint>
            </>
          )}
          {submit.error && (
            <FieldHint error role="alert">
              {submit.error}
            </FieldHint>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {guide?.fields && (
              <Button
                variant="ghost"
                disabled={submit.pending}
                onClick={() => {
                  chooseProfile(!useProfile);
                  updateFields({});
                  submit.reset();
                }}
              >
                {useProfile ? "在网页填写凭证" : "使用服务器配置"}
              </Button>
            )}
            <Button
              type="submit"
              className={native ? "h-10 w-full" : undefined}
              disabled={submit.pending}
            >
              {submit.pending ? "验证中…" : native || inline ? "验证并连接" : "检查配置并连接"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** 显示本人绑定和收件结果。个人设置不提供群审批和断开平台的入口。 */
export function Manage({
  app,
  personal,
  actions,
}: {
  app: ImApp;
  personal: boolean;
  actions: Actions;
}) {
  const stage = setupStage(app);
  const [code, setCode] = useState<ImCode>();
  const [confirm, setConfirm] = useState<string>();
  const now = useNow(!!code && stage === "bind");
  const action = useAction(async (fn: () => Promise<unknown>) => {
    await fn();
    setConfirm(undefined);
  });
  const bind = useAction(async () => {
    setCode(await actions.code(app.id));
  });
  const service = app.platform === "feishu" ? "飞书或 Lark" : platformName(app.platform);
  const callback = callbackAddress(window.location.origin, app.botId, app.platform);
  const group = app.places.find((p) => p.placeId === confirm);

  const ready = app.state === "ready";
  const active = stage === "complete";
  const disconnect = confirm === "disconnect";
  const unbind = confirm === "unbind";
  if (confirm && (group || disconnect || unbind)) {
    const title = group
      ? group.approved
        ? "停用这个群？"
        : "确认内部群"
      : unbind
        ? "解除绑定？"
        : "断开连接？";
    return (
      <div className="space-y-4">
        <h3 className="text-headline-md">{title}</h3>
        {group && (
          <p className="rounded-lg bg-muted p-3 wrap-anywhere">
            {group.name}
            {group.topic && " · " + group.topic}
          </p>
        )}
        <p className="text-muted-foreground">
          {group
            ? group.approved
              ? "停用后将取消待发送的消息。"
              : "请确认该群仅对可信团队成员开放。Bot 的回复可能包含团队历史。确认后，请在群里重新提问。"
            : unbind
              ? app.platform === "telegram"
                ? "将解除此 Telegram 账号在所有 Bot 上的绑定。"
                : "你将无法再用此账号向这个机器人发送任务。"
              : "断开后，所有成员都不能再通过这个账号向 Bot 发消息。"}
        </p>
        {action.error && <FieldHint error>{action.error}</FieldHint>}
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            disabled={action.pending}
            onClick={() => {
              action.reset();
              setConfirm(undefined);
            }}
          >
            取消
          </Button>
          <Button
            variant={group && !group.approved ? "default" : "destructive-soft"}
            disabled={action.pending}
            onClick={() =>
              void action.run(() =>
                group
                  ? actions.approve(group.placeId, !group.approved)
                  : unbind
                    ? actions.unbind(app.id)
                    : actions.disconnect(app.id),
              )
            }
          >
            {action.pending
              ? "处理中…"
              : group
                ? group.approved
                  ? "确认停用"
                  : "确认启用"
                : unbind
                  ? "确认解除"
                  : "确认断开"}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      {app.error && <FieldHint error>{app.error}</FieldHint>}
      {!personal && callback && (
        <div className="space-y-1.5">
          <Label>消息回调地址</Label>
          <CopyField value={callback} />
          {!app.lastReceived && <FieldHint>请在来源平台配置回调后发送验证消息。</FieldHint>}
        </div>
      )}
      {stage === "connect" && (
        <p>{app.state === "error" ? "检查平台配置后重新连接。" : "正在等平台确认连接。"}</p>
      )}
      {stage === "events" && (
        <p>请在来源平台触发一次通知，并在 Bot 对话里核对内容。通知不会触发任务。</p>
      )}
      {stage === "bind" && (
        <div className="space-y-3">
          <p>{zh`在${service}私聊「${app.name}」，用自己的账号单独发送绑定码。请勿发在群里。`}</p>
          <p className="rounded-md bg-muted px-3 py-2.5 text-label-md text-muted-foreground">
            绑定后，发给 Bot 的私聊和群消息对 minibot 全团队可见。
          </p>
          {code && (
            <div className="space-y-1.5">
              {code.expiresAt > now && (
                <CopyField value={code.code} key={code.code} label="复制绑定码" />
              )}
              <FieldHint>
                <Remaining expiresAt={code.expiresAt} />
              </FieldHint>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              disabled={bind.pending}
              variant={code ? "ghost" : "default"}
              onClick={() => void bind.run()}
            >
              {bind.pending ? "生成中…" : code ? "重新生成" : "生成绑定码"}
            </Button>
            {code && code.expiresAt > now && app.url && (
              <Button asChild>
                <a target="_blank" rel="noreferrer" href={app.url}>{zh`打开${service}`}</a>
              </Button>
            )}
          </div>
          {bind.error && <FieldHint error>{bind.error}</FieldHint>}
        </div>
      )}
      {stage === "test" && (
        <p role="status">{zh`已绑定。请在${service}私聊发送「你好」，这里会自动检查是否收到。`}</p>
      )}
      {!personal && ready && (active || app.places.length > 0) && supportsGroups(app.platform) && (
        <div className="space-y-2 border-t pt-4">
          <h3 className="text-headline-sm">内部群</h3>
          {app.places.map((p) => (
            <div key={p.placeId} className="flex items-center justify-between gap-3 py-1.5">
              <div className="min-w-0 space-y-0.5">
                <p className="wrap-anywhere">
                  {p.name}
                  {p.topic && " · " + p.topic}
                </p>
                <FieldHint>{p.approved ? "已启用" : "等待确认"}</FieldHint>
              </div>
              <Button
                variant={p.approved ? "ghost" : "outline"}
                size="sm"
                onClick={() => {
                  action.reset();
                  setConfirm(p.placeId);
                }}
              >
                {p.approved ? "停用" : "确认内部群"}
              </Button>
            </div>
          ))}
          <Help summary="如何接入新群？">
            <p>
              在群里
              {app.platform === "telegram" ? "提及机器人或回复它的消息" : "提及机器人并发送问题"}
              ，然后回到这里核对群名。首次消息不会触发任务，启用后请重新提问。
            </p>
          </Help>
        </div>
      )}
      {app.platform === "feishu" && !personal && (
        <Help summary="如何让 Bot 查阅飞书资料？">
          <p>
            给应用开通所需的多维表格、文档或日历读取权限，发布后把对应资源共享给应用。 把链接发给
            Bot，就能让它查资料或在报名满员时提醒你。
          </p>
        </Help>
      )}
      {app.platform === "feishu" && !personal && !active && (
        <Help summary="手动创建的应用收不到消息？">
          <ol className="list-decimal space-y-2 pl-4">
            <li>在开放平台开通读取私聊、接收群内提及、发消息、读取群信息和文件资源权限。</li>
            <li>
              在「事件与回调」选择长连接，添加接收消息事件 <code>im.message.receive_v1</code>{" "}
              和卡片回调 <code>card.action.trigger</code>。
            </li>
            <li>发布新版本，确认应用可用范围包含自己。回到这里用私聊验证。</li>
          </ol>
        </Help>
      )}
      <div className="flex flex-wrap items-center gap-1 border-t pt-3">
        <Button
          variant="ghost"
          size="sm"
          disabled={action.pending}
          onClick={() => void action.run(actions.refresh)}
        >
          {action.pending ? "检查中…" : action.done ? "已更新" : "检查状态"}
        </Button>
        <span className="flex-1" />
        {app.bound && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setCode(undefined);
              action.reset();
              setConfirm("unbind");
            }}
          >
            解除绑定
          </Button>
        )}
        {!personal && (
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              action.reset();
              setConfirm("disconnect");
            }}
          >
            断开连接
          </Button>
        )}
      </div>
      {action.error && <FieldHint error>{action.error}</FieldHint>}
    </div>
  );
}
