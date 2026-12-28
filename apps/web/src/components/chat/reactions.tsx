/** 回应是消息内容的一部分。点人数只查看名单，添加和取消都要明确选择。 */
import type { Message, ReactionBody } from "@minibot/protocol/api";
import { useState } from "react";
import { Button } from "#components/ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import type { ConversationDirectory } from "./conversation.tsx";

type Props = { message: Message; dir: ConversationDirectory };
type Kind = ReactionBody["kind"];
const choices = [
  { kind: "seen", face: "👀", label: "收到" },
  { kind: "agree", face: "👍", label: "同意" },
  { kind: "done", face: "✅", label: "完成" },
  { kind: "question", face: "❓", label: "疑问" },
] as const satisfies readonly { kind: Kind; face: string; label: string }[];

function ReactionMenu({ message, dir, detail }: { detail?: Kind } & Props) {
  const [open, setOpen] = useState(false);
  const action = useAction((body: ReactionBody) => dir.onReact({ id: message.id, body }));
  const members = message.reactions?.filter((r) => r.kind === detail) ?? [];
  const mine = members.some((r) => r.memberId === dir.meId);
  const choice = choices.find((c) => c.kind === detail);
  if (choice && !members.length) return null;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!action.pending) {
          setOpen(next);
          action.reset();
        }
      }}
    >
      <PopoverTrigger asChild>
        {choice ? (
          <button
            type="button"
            aria-label={choice.label + "，" + members.length + " 人" + (mine ? "，我已回应" : "")}
            className={cn(
              "inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-full border px-2 text-label-md tabular-nums hover:bg-accent pointer-coarse:min-h-10",
              mine
                ? "border-brand/40 bg-brand-container text-brand"
                : "bg-muted text-muted-foreground",
            )}
          >
            <span>{choice.face}</span>
            {members.length}
          </button>
        ) : (
          <Button variant="ghost" size="sm">
            回应
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        className="w-48"
        collisionPadding={12}
        aria-label={choice?.label ?? "选择回应"}
      >
        {choice && (
          <>
            <div className="px-3 py-2 text-label-md font-medium">
              {choice.face} {choice.label} · {members.length} 人
            </div>
            <ul className="max-h-48 overflow-y-auto border-b px-3 pb-2 text-body-md">
              {members.map(({ memberId }) => (
                <li key={memberId} className="break-all">
                  {dir.members.get(memberId)?.name ?? "已离开的成员"}
                  {memberId === dir.meId && "（我）"}
                </li>
              ))}
            </ul>
          </>
        )}
        {choices.map(({ kind, label, face }) => {
          if (detail && kind !== detail) return null;
          const active =
            message.reactions?.some((r) => r.kind === kind && r.memberId === dir.meId) ?? false;
          return (
            <button
              key={kind}
              type="button"
              disabled={action.pending}
              onClick={async () => {
                if (await action.run({ kind, active: !active })) setOpen(false);
              }}
              className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-md px-3 text-body-md hover:bg-accent disabled:text-muted-foreground"
            >
              {!choice && <span aria-hidden>{face}</span>}
              {active ? "取消" + label : choice ? "我也回应" : label}
            </button>
          );
        })}
        {action.pending && (
          <div role="status" className="px-3 text-label-md">
            正在保存…
          </div>
        )}
        {action.error && (
          <div role="alert" className="px-3 text-label-md text-destructive">
            {action.error}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** 消息操作栏里的入口。 */
export function ReactionPicker(props: Props) {
  return <ReactionMenu {...props} />;
}

/** 数量始终可见，顺序与选择列表一致。 */
export function ReactionCounts(props: Props) {
  if (!props.message.reactions?.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {choices.map(({ kind }) => (
        <ReactionMenu key={kind} {...props} detail={kind} />
      ))}
    </div>
  );
}
