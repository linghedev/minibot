/**
 * 不在侧栏框架里的几页：首次访问的设置向导（PRD D-4）、登录、通过邀请链接注册（A-1），以及进不去时的说明
 * （邀请失效、连不上 server）。都是一张居中的卡片，上面是一个 Bot 的头像。表单的校验在这里做，提交交给外层；
 * 外层请求 server 时把 `pending` 设为真，失败时把原因放进 `error`。
 */
import { type SubmitEvent, type ReactNode, useState } from "react";
import { BotAvatar, type BotMood } from "#components/graphics/bot-avatar.tsx";
import { ModelSelect } from "#components/models/model-select.tsx";
import { ProviderList, ProviderMeta, ServerOnlyHint } from "#components/models/provider-list.tsx";
import { WorkingDots } from "#components/status.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import { accountBodySchema, loginBodySchema, type Provider } from "@minibot/protocol/api";
import { schemaProblem } from "#lib/form.ts";
import { cn } from "#lib/utils.ts";
import { zh } from "#lib/text/spacing.ts";

/** 注册或创建第一个账号时填的内容。 */
export type AccountDraft = { name: string; email: string; password: string };

/**
 * 居中的一张卡片：头像、标题、一句说明，下面是内容。登录前的每一页都用它；
 * 也直接用来显示进不去的原因（标题说什么不行，`children` 里放下一步能做的事）。
 * @param props.botId 决定头像长什么样的 id。登录前还不知道主机 Bot 的 id，外层给一个固定的值
 */
export function EntryCard({
  botId,
  mood = "idle",
  title,
  description,
  children,
}: {
  botId: string;
  mood?: BotMood;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-md flex-col gap-6 rounded-3xl border bg-card p-6 md:p-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <BotAvatar id={botId} size={64} mood={mood} />
          <h1 className="text-display">{title}</h1>
          {description && <p className="text-body-sm text-muted-foreground">{description}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <FieldHint error>{error}</FieldHint>}
    </div>
  );
}

/**
 * 账号表单。`withName` 时要填名字（注册），否则只有邮箱和密码（登录）。
 * 提交后才显示校验错误，不在用户还没输完时就报错。
 */
function AccountForm({
  withName,
  submitText,
  error,
  pending = false,
  onSubmit,
}: {
  withName: boolean;
  submitText: string;
  error?: string | undefined;
  pending?: boolean | undefined;
  onSubmit: (account: AccountDraft) => void;
}) {
  const [draft, setDraft] = useState<AccountDraft>({ name: "", email: "", password: "" });
  const [tried, setTried] = useState(false);
  // 注册按 accountBodySchema、登录按 loginBodySchema 检查，原因是 server 的原文；登录的 schema 不查邮箱的格式。
  const schema = withName ? accountBodySchema : loginBodySchema;
  const errors = {
    name: withName ? schemaProblem(accountBodySchema.shape.name, draft.name) : undefined,
    email: schemaProblem(schema.shape.email, draft.email),
    password: schemaProblem(schema.shape.password, draft.password),
  };
  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    setTried(true);
    if (pending || Object.values(errors).some(Boolean)) return;
    onSubmit({ name: draft.name.trim(), email: draft.email.trim(), password: draft.password });
  };
  const show = (message?: string) => (tried ? message : undefined);
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {withName && (
        <Field id="acc-name" label="名字" error={show(errors.name)}>
          <Input
            id="acc-name"
            autoComplete="name"
            value={draft.name}
            aria-invalid={Boolean(show(errors.name))}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </Field>
      )}
      <Field id="acc-email" label="邮箱" error={show(errors.email)}>
        <Input
          id="acc-email"
          type="email"
          autoComplete="email"
          value={draft.email}
          aria-invalid={Boolean(show(errors.email))}
          onChange={(e) => setDraft({ ...draft, email: e.target.value })}
        />
      </Field>
      <Field id="acc-password" label="密码" error={show(errors.password)}>
        <Input
          id="acc-password"
          type="password"
          autoComplete={withName ? "new-password" : "current-password"}
          value={draft.password}
          aria-invalid={Boolean(show(errors.password))}
          onChange={(e) => setDraft({ ...draft, password: e.target.value })}
        />
      </Field>
      {error && <p className="text-body-sm text-destructive">{error}</p>}
      <Button type="submit" className="mt-2 w-full" disabled={pending}>
        {submitText}
      </Button>
    </form>
  );
}

/**
 * 登录页。`invite` 时是通过邀请链接注册。
 * @param props.error server 返回的错误，例如「邮箱或密码不对」
 * @param props.pending 正在请求 server，这时不能再提交
 */
export function LoginView({
  mode,
  hostBotId,
  error,
  pending,
  onSubmit,
}: {
  mode: "login" | "invite";
  hostBotId: string;
  error?: string | undefined;
  pending?: boolean;
  onSubmit: (account: AccountDraft) => void;
}) {
  return (
    <EntryCard
      botId={hostBotId}
      title={mode === "login" ? "登录 minibot" : "加入团队"}
      description={mode === "login" ? undefined : "注册后就能和团队里所有 Bot 对话。"}
    >
      <AccountForm
        withName={mode === "invite"}
        submitText={mode === "login" ? "登录" : "注册并加入"}
        error={error}
        pending={pending}
        onSubmit={onSubmit}
      />
    </EntryCard>
  );
}

const STEPS = ["创建账号", "接入模型", "选默认模型"] as const;

/**
 * 首次访问的设置向导：创建第一个账号 → 接入一个模型 → 选默认模型 → 进入主机 Bot 的对话。
 * server 上已经有可用的模型时，外层直接从第 3 步开始（PRD D-4）。
 * @param props.step 当前第几步，从 0 开始，由外层在每一步完成后推进
 * @param props.providers provider 列表；还没取到时是 `undefined`，这时第 2、3 步显示正在读取
 * @param props.error 当前这一步请求 server 失败的原因
 * @param props.onRetry 给了就在 `error` 旁边放一个「重试」（第 2、3 步的数据没取到时）
 * @param props.pending 当前这一步正在请求 server，这时不能再提交
 * @param props.onConnect 要接入某个 provider；外层打开 `ModelLoginDialog`
 */
export function SetupView({
  step,
  hostBotId,
  providers,
  defaultModel,
  error,
  onRetry,
  pending = false,
  onCreateAccount,
  onConnect,
  onNext,
  onDefaultModel,
  onFinish,
}: {
  step: 0 | 1 | 2;
  hostBotId: string;
  providers: readonly Provider[] | undefined;
  defaultModel: string | undefined;
  error?: string | undefined;
  onRetry?: (() => void) | undefined;
  pending?: boolean;
  onCreateAccount: (account: AccountDraft) => void;
  onConnect: (providerId: string) => void;
  onNext: () => void;
  onDefaultModel: (model: string) => void;
  onFinish: () => void;
}) {
  const connected = Boolean(providers?.some((p) => p.connected));
  const loading = (
    <p className="flex items-center gap-2 text-body-sm text-muted-foreground">
      <WorkingDots className="text-brand" /> 正在读取可以接入的 provider
    </p>
  );
  const failed = error && (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 text-body-sm text-destructive">{error}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
      )}
    </div>
  );
  return (
    <EntryCard
      botId={hostBotId}
      mood={step === 2 && defaultModel ? "happy" : "idle"}
      title="装好就能用"
      description="三步之后，就可以和这台机器上的主机 Bot 对话。"
    >
      <ol className="flex items-center justify-center gap-2 text-label-sm">
        {STEPS.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? "step" : undefined}
            className={cn(
              "flex items-center gap-1.5 rounded-full px-2.5 py-1",
              i === step
                ? "bg-primary text-primary-foreground"
                : i < step
                  ? "text-success"
                  : "text-muted-foreground",
            )}
          >
            {i + 1}. {label}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <AccountForm
          withName
          submitText="创建账号"
          error={error}
          pending={pending}
          onSubmit={onCreateAccount}
        />
      )}
      {step === 1 && (
        <div className="flex flex-col gap-3">
          <p className="text-body-sm text-muted-foreground">
            选一个 provider，填 API key 或用账号登录；凭证只保存在 server 上。
          </p>
          {!providers && !error && loading}
          {failed}
          {providers && (
            <ProviderList providers={providers}>
              {(p) => (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block text-label-lg">{p.name}</span>
                    <ProviderMeta provider={p} />
                  </span>
                  {p.connected ? (
                    <Badge variant="success">
                      <i className="size-1.5 rounded-full bg-current" />
                      已接入
                    </Badge>
                  ) : p.auth.length > 0 ? (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={zh`接入${p.name}`}
                      onClick={() => onConnect(p.id)}
                    >
                      接入
                    </Button>
                  ) : (
                    <ServerOnlyHint />
                  )}
                </>
              )}
            </ProviderList>
          )}
          <Button className="w-full" disabled={!connected} onClick={onNext}>
            下一步
          </Button>
        </div>
      )}
      {step === 2 && (
        <div className="flex flex-col gap-4">
          {providers ? (
            <Field id="setup-model" label="默认模型">
              <ModelSelect
                id="setup-model"
                providers={providers}
                value={defaultModel}
                disabled={pending}
                onChange={(m) => m && onDefaultModel(m)}
              />
            </Field>
          ) : (
            !error && loading
          )}
          {failed}
          <Button className="w-full" disabled={!defaultModel || pending} onClick={onFinish}>
            开始使用
          </Button>
        </div>
      )}
    </EntryCard>
  );
}
