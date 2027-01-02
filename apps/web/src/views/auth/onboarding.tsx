/**
 * 不在侧栏框架里的几页：首次访问的设置向导（PRD D-4）、登录、通过邀请链接注册（A-1），以及进不去时的说明
 * （邀请失效、连不上 server）。都是一张居中的卡片，上面是一个 Bot 的头像。表单的校验在这里做，提交交给外层；
 * 外层请求 server 时把 `pending` 设为真，失败时把原因放进 `error`。
 */
import { type SubmitEvent, type ReactNode, useState } from "react";
import { BotAvatar, type BotMood } from "#components/graphics/bot-avatar.tsx";
import { ModelLoginDialog, type ModelLogin } from "#components/models/model-login.tsx";
import { ModelSelect } from "#components/models/model-select.tsx";
import { ProviderList } from "#components/models/provider-list.tsx";
import { WorkingDots } from "#components/status.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import { accountBodySchema, loginBodySchema, type Provider } from "@minibot/protocol/api";
import { schemaProblem } from "#lib/form.ts";
import { modelAvailable } from "#lib/settings/providers.ts";
import { cn } from "#lib/utils.ts";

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
  wide = false,
  title,
  description,
  children,
}: {
  botId: string;
  mood?: BotMood;
  wide?: boolean;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-4 sm:py-10">
      <div
        className={cn(
          "flex w-full min-w-0 flex-col gap-4 rounded-3xl border bg-card p-4 sm:gap-6 sm:p-6 md:p-8",
          wide ? "max-w-2xl" : "max-w-md",
        )}
      >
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

const STEPS = ["创建账号", "接入提供方", "选默认模型"] as const;

type SetupProps = {
  hostBotId: string;
  error?: string | undefined;
  pending?: boolean;
} & (
  | { kind: "account"; onCreateAccount: (account: AccountDraft) => void }
  | {
      kind: "models";
      providers: readonly Provider[] | undefined;
      login: ModelLogin;
      onRetry?: (() => void) | undefined;
      onFinish: (defaultModel: string) => void;
    }
);

/**
 * 有可用模型就直接选默认模型，也可以返回接入其他提供方。
 * 选中的模型暂留在向导里，点「开始使用」才交给外层保存。
 */
export function SetupView(props: SetupProps) {
  const { hostBotId, error, pending = false } = props;
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string>();
  const providers = props.kind === "models" ? props.providers : undefined;
  const connected = providers?.some((p) => p.connected && p.models.length > 0);
  const step = props.kind === "account" ? 0 : connected && !adding ? 2 : 1;
  const model = selected && providers && modelAvailable(providers, selected) ? selected : undefined;
  const login = props.kind === "models" ? props.login : undefined;
  return (
    <EntryCard
      botId={hostBotId}
      mood={step === 2 && model ? "happy" : "idle"}
      wide={step === 1}
      title="设置 minibot"
      description={
        step === 0
          ? "设置好后就能和「团队助手」对话。"
          : step === 1
            ? "选择提供方，填入 API key 或用账号登录。接入的模型供整个团队使用。"
            : "没有单独选模型的 Bot 会使用团队默认模型。"
      }
    >
      <ol className="flex items-center justify-between gap-1 text-label-sm text-muted-foreground">
        {STEPS.map((label, i) => (
          <li
            key={label}
            aria-current={i === step ? "step" : undefined}
            className={cn(
              "rounded-full px-1.5 py-1 whitespace-nowrap sm:px-2.5",
              i === step
                ? "bg-brand-container text-brand"
                : i < step
                  ? "text-success"
                  : "text-muted-foreground",
            )}
          >
            {i + 1}. {label}
          </li>
        ))}
      </ol>
      {props.kind === "account" ? (
        <AccountForm
          withName
          submitText="创建账号"
          error={error}
          pending={pending}
          onSubmit={props.onCreateAccount}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {error && (
            <div role="alert" className="flex flex-wrap items-center gap-3">
              <FieldHint error>{error}</FieldHint>
              {props.onRetry && (
                <Button variant="outline" size="sm" onClick={props.onRetry}>
                  重试
                </Button>
              )}
            </div>
          )}
          {!providers ? (
            !error && (
              <p
                role="status"
                className="flex items-center gap-2 text-body-sm text-muted-foreground"
              >
                <WorkingDots className="text-brand" /> 正在读取提供方
              </p>
            )
          ) : step === 1 ? (
            <ProviderList
              providers={providers}
              onConnect={props.login.start}
              onCancel={connected ? () => setAdding(false) : undefined}
            />
          ) : (
            <>
              <Field id="setup-model" label="默认模型">
                <ModelSelect
                  id="setup-model"
                  providers={providers}
                  value={model}
                  disabled={pending}
                  onChange={setSelected}
                />
              </Field>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {providers.some((p) => !p.connected && p.auth.length > 0) && (
                  <Button variant="ghost" disabled={pending} onClick={() => setAdding(true)}>
                    接入其他提供方
                  </Button>
                )}
                <Button disabled={!model || pending} onClick={() => model && props.onFinish(model)}>
                  {pending ? "正在保存" : "开始使用"}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      {login && (
        <ModelLoginDialog
          provider={login.provider}
          step={login.step}
          onAnswer={login.answer}
          onRetry={login.retry}
          onClose={() => {
            if (login.step?.kind === "done") setAdding(false);
            login.close();
          }}
        />
      )}
    </EntryCard>
  );
}
