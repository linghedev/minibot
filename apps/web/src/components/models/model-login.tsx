/**
 * 在网页里接入模型的弹窗（PRD M-5、M-6）。server 把 pi 登录过程中的提问和通知转成一步步的 `LoginStep`，
 * 这里按当前这一步显示：选接入方式、输入 API key、打开授权链接（必要时把跳转后的地址粘贴回来）、显示设备码、等待、完成或出错。
 * 用户的回答通过 `onAnswer` 交回去。关闭弹窗就是取消登录。出错是最后一步，「重试」是重新发起一次接入（`onRetry`）。
 */
import { type SubmitEvent, useState } from "react";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { WorkingDots } from "#components/status.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import type { AuthMethod, LoginStep, Provider } from "@minibot/protocol/api";
import { zh } from "#lib/text/spacing.ts";
import { cn } from "#lib/utils.ts";
import { ProviderList, ProviderMark } from "./provider-list.tsx";

function TextAnswer({
  label,
  secret,
  placeholder,
  hint,
  submitText,
  onAnswer,
  onBack,
  optional,
}: {
  label: string;
  secret: boolean;
  placeholder?: string | undefined;
  /** 输入框下面的说明；密钥的输入框固定说明「只保存在 server 上」，不用它。 */
  hint?: string;
  submitText: string;
  onAnswer: (value: string) => void;
  onBack?: (() => void) | undefined;
  optional?: boolean;
}) {
  const [value, setValue] = useState("");
  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    if (optional || value.trim()) onAnswer(value.trim());
  };
  return (
    <form onSubmit={submit} className="grid grid-cols-1 gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="login-answer">{label}</Label>
        <Input
          id="login-answer"
          type={secret ? "password" : "text"}
          autoComplete="off"
          autoFocus
          className={secret ? "font-mono" : undefined}
          placeholder={placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {secret ? (
          <FieldHint>API key 只保存在服务器上，首次调用模型时才能确认是否有效。</FieldHint>
        ) : (
          hint && <FieldHint>{hint}</FieldHint>
        )}
      </div>
      <DialogFooter>
        {onBack && (
          <Button variant="ghost" onClick={onBack}>
            上一步
          </Button>
        )}
        <Button type="submit" disabled={!optional && !value.trim()}>
          {submitText}
        </Button>
      </DialogFooter>
    </form>
  );
}

function StepBody({
  step,
  onAnswer,
  onRetry,
  onClose,
  onBack,
  replaceKey = false,
}: {
  step: LoginStep;
  onAnswer: (value: string) => void;
  onRetry: () => void;
  onClose: () => void;
  onBack?: () => void;
  replaceKey?: boolean;
}) {
  const back = onBack && (
    <DialogFooter>
      <Button variant="ghost" onClick={onBack}>
        上一步
      </Button>
    </DialogFooter>
  );
  switch (step.kind) {
    case "choose":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {step.options.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => onAnswer(o.id)}
              className="flex cursor-pointer flex-col items-start gap-0.5 rounded-xl border bg-card px-4 py-3 text-left hover:bg-accent"
            >
              <span className="flex items-center gap-2 text-label-lg">
                <Icon name={o.id === "apiKey" ? "key" : "link"} />
                {o.label}
              </span>
              <span className="text-label-sm text-muted-foreground">{o.hint}</span>
            </button>
          ))}
          {onBack && <div className="col-span-full">{back}</div>}
        </div>
      );
    case "prompt":
      return (
        <TextAnswer
          key={step.message}
          label={step.message}
          secret={step.secret}
          placeholder={step.placeholder}
          optional={!step.secret}
          submitText={step.secret ? (replaceKey ? "保存" : "接入") : "下一步"}
          onAnswer={onAnswer}
          onBack={onBack}
        />
      );
    case "select":
      return (
        <div className="grid grid-cols-1 gap-2">
          <p className="text-body-sm">{step.message}</p>
          {step.options.map((o) => (
            <Button key={o} variant="outline" className="justify-start" onClick={() => onAnswer(o)}>
              {o}
            </Button>
          ))}
          {back}
        </div>
      );
    case "open-url":
      return (
        <div className="grid grid-cols-1 gap-4">
          <p className="text-body-sm">{step.message}</p>
          <div className="flex items-center gap-2">
            <CopyField value={step.url} className="min-w-0 flex-1" />
            {/* 要粘贴回来时「完成登录」是主操作，一个区域只放一个墨色按钮。 */}
            <Button asChild variant={step.pasteBack ? "outline" : "default"}>
              <a href={step.url} target="_blank" rel="noreferrer">
                打开
              </a>
            </Button>
          </div>
          {step.pasteBack && (
            <TextAnswer
              label="授权后浏览器跳到的地址"
              secret={false}
              placeholder="http://localhost:…"
              hint="浏览器和 server 不在同一台机器时，授权后会跳到一个打不开的 localhost 地址。把地址栏里的整个地址粘贴到这里。"
              submitText="完成登录"
              onAnswer={onAnswer}
              onBack={onBack}
            />
          )}
          {!step.pasteBack && back}
        </div>
      );
    case "device-code":
      return (
        <div className="grid grid-cols-1 gap-4">
          <p className="text-body-sm">在浏览器里打开下面的地址，输入这个设备码：</p>
          <p className="text-center font-mono text-display tracking-widest">{step.code}</p>
          <div className="flex items-center gap-2">
            <CopyField value={step.url} label="复制地址" className="min-w-0 flex-1" />
            <Button asChild>
              <a href={step.url} target="_blank" rel="noreferrer">
                打开
              </a>
            </Button>
          </div>
          <p className="flex items-center gap-2 text-label-sm text-muted-foreground">
            <WorkingDots className="text-brand" /> 等待授权完成。关闭这个窗口就是取消登录。
          </p>
          {back}
        </div>
      );
    case "waiting":
      return (
        <p role="status" className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <WorkingDots className="text-brand" /> {step.message}
        </p>
      );
    case "done":
      return (
        <div className="grid grid-cols-1 gap-4">
          <p role="status" className="flex items-center gap-2 text-body-sm">
            <span className="inline-flex size-6 items-center justify-center rounded-full bg-success-container text-success">
              <Icon name="check" />
            </span>
            {step.message}
          </p>
          <DialogFooter>
            <Button onClick={onClose}>完成</Button>
          </DialogFooter>
        </div>
      );
    case "error":
      return (
        <div className="grid grid-cols-1 gap-4">
          <p role="alert" className="text-body-sm whitespace-pre-line text-destructive">
            {step.message}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={onBack ?? onClose}>
              {onBack ? "上一步" : "关闭"}
            </Button>
            <Button onClick={onRetry}>重试</Button>
          </DialogFooter>
        </div>
      );
  }
}

/**
 * 接入模型的弹窗。`provider` 为空时关闭。
 * @param props.replace 更换凭证时沿用原接入方式，保存前不退出提供方
 * @param props.step 当前这一步，由外层按 server 转来的 pi 提问更新
 * @param props.onAnswer 用户对当前这一步的回答：选的方式（`apiKey` / `oauth`）、填的文字、选的项
 * @param props.onRetry 出错后点了「重试」
 * @param props.onClose 关闭弹窗；没到「完成」就关闭等于取消登录
 */
export function ModelLoginDialog({
  provider,
  step,
  replace,
  onAnswer,
  onRetry,
  onClose,
}: {
  provider: Provider | undefined;
  step: LoginStep | undefined;
  replace?: AuthMethod;
  onAnswer: (value: string) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const name = provider?.name ?? "";
  return (
    <Dialog open={Boolean(provider && step)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-action-owner
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto wrap-anywhere"
      >
        <DialogHeader>
          <DialogTitle>
            {replace === "apiKey"
              ? zh`更换${name}的 API key`
              : replace === "oauth"
                ? zh`重新登录${name}`
                : zh`接入${name}`}
          </DialogTitle>
          <DialogDescription>
            {replace
              ? "新凭证供整个团队使用。默认模型和各个 Bot 的模型选择会保留。"
              : "接入后，团队里所有 Bot 都能选用它的模型。凭证只保存在服务器上。"}
          </DialogDescription>
        </DialogHeader>
        {step && (
          <StepBody
            step={step}
            replaceKey={replace === "apiKey"}
            onAnswer={onAnswer}
            onRetry={onRetry}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 同一时间只接入一个提供方。返回选择页或关闭弹窗时由 close 取消未完成的登录。 */
export type ModelLogin = {
  provider: Provider | undefined;
  step: LoginStep | undefined;
  start: (id: string, method?: AuthMethod) => void;
  answer: (value: string) => void;
  retry: () => void;
  close: () => void;
};

/** 添加提供方的两步弹窗。选择页留在原处，返回时不用重新查找，密钥输入框则随登录步骤一起销毁。 */
export function AddProviderDialog({
  providers,
  login,
  onAdded,
}: {
  providers: readonly Provider[];
  login: ModelLogin;
  onAdded: (providerId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { provider, step } = login;
  const details = Boolean(provider && step);
  const done = step?.kind === "done";
  function close() {
    login.close();
    setOpen(false);
    if (done && provider) onAdded(provider.id);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <DialogTrigger asChild>
        <Button>
          <Icon name="plus" />
          添加提供方
        </Button>
      </DialogTrigger>
      <DialogContent
        data-action-owner
        className={cn(
          "flex max-h-[calc(100dvh-2rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0",
          !details && "h-[48rem]",
        )}
      >
        <div className="shrink-0 space-y-4 border-b px-4 pt-5 pb-3 sm:px-6 [@media(max-height:30rem)]:space-y-2 [@media(max-height:30rem)]:py-3">
          <DialogHeader>
            <DialogTitle>添加提供方</DialogTitle>
            <DialogDescription className="[@media(max-height:30rem)]:sr-only">
              团队里的所有 Bot 都能使用接入的模型。
            </DialogDescription>
          </DialogHeader>
          <ol
            aria-label="添加步骤"
            className="grid grid-cols-2 rounded-lg border bg-background p-1"
          >
            {["提供方", "详情"].map((label, index) => {
              const current = index === Number(details);
              return (
                <li key={label} aria-current={current ? "step" : undefined}>
                  <button
                    type="button"
                    className={cn(
                      "flex h-10 w-full items-center gap-2 rounded-md px-3 text-label-lg enabled:cursor-pointer enabled:hover:bg-accent",
                      current ? "bg-card ring-1 ring-border" : "text-muted-foreground",
                    )}
                    disabled={current || index === 1 || done}
                    onClick={login.close}
                  >
                    <span
                      className={cn(
                        "grid size-5 place-items-center rounded-full border text-label-sm",
                        current && "border-brand/40 bg-brand-container text-brand",
                      )}
                    >
                      {index === 0 && details ? <Icon name="check" /> : index + 1}
                    </span>
                    {label}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <div className={cn("min-h-0 flex-1 flex-col", details ? "hidden" : "flex")}>
          <ProviderList inDialog providers={providers} onConnect={login.start} onCancel={close} />
        </div>
        {provider && step && (
          <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4 wrap-anywhere sm:p-6">
            <div className="flex items-center gap-3">
              <ProviderMark provider={provider} />
              <h3 className="text-title font-semibold">{provider.name}</h3>
            </div>
            <StepBody
              step={step}
              onAnswer={login.answer}
              onRetry={login.retry}
              onBack={login.close}
              onClose={close}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
