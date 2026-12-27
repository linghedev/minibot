/**
 * 用重置链接设新密码的页面（找回密码），不用登录。和登录页一样是一张居中的卡片（`EntryCard`）：
 * 上面写明是给哪个成员重置，下面填两遍新密码。只接收数据和回调，校验在这里做，提交交给外层；正式页面和设计稿共用。
 */
import { type SubmitEvent, useState } from "react";
import { Button } from "#components/ui/button.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import { resetPasswordProblems } from "#lib/account/password.ts";
import { type Member, PASSWORD_MIN_LENGTH } from "@minibot/protocol/api";
import { EntryCard } from "./onboarding.tsx";

/**
 * @param props.member 这条链接是给谁的
 * @param props.error 提交失败的原因（server 给的那一句）
 * @param props.pending 正在请求 server，这时不能再提交
 * @param props.onSubmit 设新密码；成功后外层让他进入网页
 */
export function ResetPasswordView({
  member,
  hostBotId,
  error,
  pending = false,
  onSubmit,
}: {
  member: Member;
  hostBotId: string;
  error?: string | undefined;
  pending?: boolean;
  onSubmit: (password: string) => void;
}) {
  const [draft, setDraft] = useState({ password: "", again: "" });
  const [tried, setTried] = useState(false);
  const problems = resetPasswordProblems(draft);
  const show = (message?: string) => (tried ? message : undefined);
  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    setTried(true);
    if (pending || problems.password || problems.again) return;
    onSubmit(draft.password);
  };
  return (
    <EntryCard
      botId={hostBotId}
      title="设一个新密码"
      description={
        <>
          给 <span className="text-foreground">{member.name}</span>（{member.email}
          ）重置密码。设好后直接登录，其他会话和设备授权会失效。原有设备需要重新配对。
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reset-password">新密码</Label>
          <Input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            value={draft.password}
            aria-invalid={Boolean(show(problems.password))}
            onChange={(e) => setDraft({ ...draft, password: e.target.value })}
          />
          {show(problems.password) ? (
            <FieldHint error>{problems.password}</FieldHint>
          ) : (
            <FieldHint>至少 {PASSWORD_MIN_LENGTH} 个字符。</FieldHint>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reset-again">再输一次</Label>
          <Input
            id="reset-again"
            type="password"
            autoComplete="new-password"
            value={draft.again}
            aria-invalid={Boolean(show(problems.again))}
            onChange={(e) => setDraft({ ...draft, again: e.target.value })}
          />
          {show(problems.again) && <FieldHint error>{problems.again}</FieldHint>}
        </div>
        {error && <p className="text-body-sm text-destructive">{error}</p>}
        <Button type="submit" className="mt-2 w-full" disabled={pending}>
          设好并登录
        </Button>
      </form>
    </EntryCard>
  );
}
