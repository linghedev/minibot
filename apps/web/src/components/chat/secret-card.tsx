/**
 * 凭证卡片（D5）和填完之后的那一行。卡片写明是哪条连接要什么凭证、去哪里拿，一个密码输入框和「保存」；
 * 保存由调用方交给 server（`PUT /api/connections/:id/secrets/:name`），值不进对话。填完后卡片变成「已填写」，对话里多一行「张三填写了 …」。
 * 卡片的状态由 server 改（`part` 事件），这里只管输入和保存中、保存失败两个本地状态。
 * 从团队设置「到对话里填写」跳过来时地址带着 `#secret-<连接 id>`，还在等的卡片滚到自己并聚焦输入框。
 */
import { type FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { Bubble } from "./parts.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { secretAnchor, secretFilledText } from "#lib/connections/connections.ts";
import { schemaProblem } from "#lib/form.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { fillSecretBodySchema, type Part } from "@minibot/protocol/api";

const URL_PATTERN = /(https?:\/\/[^\s，。、）)]+)/;

// Bot 写的说明，里面的网址做成链接。
function Hint({ text }: { text: string }) {
  return (
    <p className="text-body-sm break-words text-muted-foreground">
      {text.split(URL_PATTERN).map((piece, i) =>
        i % 2 === 1 ? (
          <a key={i} href={piece} target="_blank" rel="noreferrer" className="text-brand">
            {piece}
          </a>
        ) : (
          <Fragment key={i}>{piece}</Fragment>
        ),
      )}
    </p>
  );
}

const frame = "flex w-full max-w-[440px] flex-col gap-3 rounded-xl border bg-card p-4";
const line =
  "flex w-full max-w-[440px] flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3";

/** 成员填的一条凭证：哪条连接的哪个凭证，填的值。 */
export type SecretFill = { connectionId: string; name: string; value: string };

function WaitingCard({
  part,
  onFill,
}: {
  part: Extract<Part, { kind: "secret" }>;
  onFill: (secret: SecretFill) => Promise<unknown> | void;
}) {
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const save = useAction(async () => {
    await onFill({ connectionId: part.connectionId, name: part.name, value });
    setValue("");
  });
  const { hash } = useLocation();
  const anchor = secretAnchor(part.connectionId);
  // 从团队设置跳过来：等对话先滚到底，再滚到这张卡片并聚焦输入框。
  useEffect(() => {
    if (hash !== `#${anchor}`) return;
    const timer = setTimeout(() => {
      input.current?.scrollIntoView({ block: "center" });
      input.current?.focus({ preventScroll: true });
    }, 300);
    return () => clearTimeout(timer);
  }, [hash, anchor]);
  const problem = schemaProblem(fillSecretBodySchema.shape.value, value);
  // 空着时不报「请填写凭证」，只是不能保存。
  const valueError = value ? problem : undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!problem) void save.run();
  };
  return (
    <form id={anchor} className={frame} onSubmit={submit}>
      <div className="flex items-center gap-2">
        <Icon name="key" className="shrink-0 text-muted-foreground" />
        <h4 className="text-title">连接「{part.connection}」要一个凭证</h4>
      </div>
      <div className="font-mono text-mono-md">{part.name}</div>
      {part.hint && <Hint text={part.hint} />}
      <div className="flex gap-2">
        <Input
          ref={input}
          type="password"
          autoComplete="off"
          placeholder="粘贴到这里"
          aria-label={`${part.name} 的值`}
          aria-invalid={save.error || valueError ? true : undefined}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            save.reset();
          }}
        />
        <Button type="submit" className="h-10" disabled={Boolean(problem) || save.pending}>
          {save.pending ? "正在保存" : "保存"}
        </Button>
      </div>
      {valueError && <p className="text-label-sm text-destructive">{valueError}</p>}
      {save.error && <p className="text-label-sm text-destructive">没有保存：{save.error}</p>}
      <p className="text-label-sm text-muted-foreground">
        只存在 server 上，不会出现在对话里，Bot 也看不到。任何成员都可以填。
      </p>
    </form>
  );
}

// 不再需要的卡片：连接还在说明只是不再引用这条凭证，否则是连接被删了。
function VoidCard({
  part,
  exists,
}: {
  part: Extract<Part, { kind: "secret" }>;
  exists: boolean | undefined;
}) {
  return (
    <div className={line}>
      <Icon name="key" className="shrink-0 text-muted-foreground" />
      <span className="font-mono text-mono-md">{part.name}</span>
      <span className="text-label-sm text-muted-foreground">
        {exists ? "连接不再需要它，不用再填。" : "连接已删除，不用再填。"}
      </span>
    </div>
  );
}

/**
 * 一张凭证卡片：待填、已填写、不再需要三种样子。
 * @param props.part 回复里的那一段
 * @param props.filledBy 填的成员的名称，查不到时不写
 * @param props.connectionExists 这条连接还在不在，不再需要的卡片据此说明原因；还不知道时不给，按已删除写
 * @param props.onFill 保存填的值。返回 Promise 时等它的结果：成功后清空输入框，被拒绝时在卡片里显示原因
 */
export function SecretCard({
  part,
  filledBy,
  connectionExists,
  onFill,
}: {
  part: Extract<Part, { kind: "secret" }>;
  filledBy?: string | undefined;
  connectionExists?: boolean | undefined;
  onFill: (secret: SecretFill) => Promise<unknown> | void;
}) {
  if (part.state === "waiting") return <WaitingCard part={part} onFill={onFill} />;
  if (part.state === "void") return <VoidCard part={part} exists={connectionExists} />;
  const when = part.filledAt ? formatTime(part.filledAt) : undefined;
  return (
    <div className={line}>
      <Icon name="key" className="shrink-0 text-muted-foreground" />
      <span className="font-mono text-mono-md">{part.name}</span>
      <Badge variant="success">
        <i className="size-1.5 rounded-full bg-current" />
        已填写
      </Badge>
      <span className="text-label-sm text-muted-foreground">
        {[filledBy, when].filter(Boolean).join(" · ")}
      </span>
    </div>
  );
}

/**
 * 成员填了凭证之后的那一行，以 Bot 的名义，样子和机器离线时的回复一样。
 * @param props.part 那条消息里唯一的一段
 * @param props.memberName 填的成员的名称，查不到时写「有人」
 */
export function SecretFilledLine({
  part,
  memberName,
}: {
  part: Extract<Part, { kind: "secret-filled" }>;
  memberName?: string | undefined;
}) {
  return <Bubble muted>{secretFilledText(part, memberName)}</Bubble>;
}
