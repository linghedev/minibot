/** 共享阻塞列表，按状态和成员组合筛选。解除后时长固定在解除时刻。 */
import { useState } from "react";
import { Link } from "react-router";
import type { Blocker, CreateBlocker, Member } from "@minibot/protocol/api";
import { BlockerDialog, OwnerSelect } from "#components/blocker-dialog.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { usePaths } from "#lib/paths.ts";
import { useNow } from "#lib/use-now.ts";
import { formatDuration, formatTime } from "#lib/text/format.ts";

/** 默认展示全部，方便刚解除后直接核对结果。 */
export function BlockersView({
  items,
  members,
  meId,
  create,
  resolve,
}: {
  items: Blocker[];
  members: readonly Member[];
  meId: string;
  create: (body: CreateBlocker) => Promise<unknown>;
  resolve: (input: { id: string; result: string }) => Promise<unknown>;
}) {
  const [owner, setOwner] = useState("all");
  const [status, setStatus] = useState("全部");
  const [dialog, setDialog] = useState<Blocker | "new" | null>(null);
  const paths = usePaths();
  const now = useNow(items.some((item) => item.resolvedAt === null));
  const names = new Map(members.map((m) => [m.id, m.name]));
  const selected = names.has(owner) ? owner : "all";
  const scoped = items.filter((item) => selected === "all" || selected === item.ownerId);
  const active = scoped.filter((item) => item.resolvedAt === null).length;
  const visible = scoped.filter(
    (item) => status === "全部" || (status === "处理中") === (item.resolvedAt === null),
  );
  return (
    <Page
      title="阻塞"
      narrow
      actions={
        <Button onClick={() => setDialog("new")}>
          <Icon name="plus" />
          新建阻塞
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="状态" className="flex rounded-full bg-muted p-1">
          {["全部", "处理中", "已解除"].map((label) => (
            <Button
              key={label}
              size="sm"
              variant={status === label ? "outline" : "ghost"}
              aria-pressed={status === label}
              onClick={() => setStatus(label)}
            >
              {label}{" "}
              {label === "全部"
                ? scoped.length
                : label === "处理中"
                  ? active
                  : scoped.length - active}
            </Button>
          ))}
        </div>
        <div className="w-44">
          <OwnerSelect filter members={members} value={selected} onChange={setOwner} />
        </div>
      </div>
      {!visible.length ? (
        <p className="py-12 text-center text-body-sm text-muted-foreground">
          {items.length
            ? "没有符合筛选条件的阻塞"
            : "还没有阻塞。也可以从对话消息的「更多消息操作」里记为阻塞。"}
        </p>
      ) : (
        <ul className="divide-y border-y">
          {visible.map((item) => {
            const { source, resolvedAt } = item;
            const done = resolvedAt !== null;
            return (
              <li key={item.id} className="space-y-2 py-5 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-3 text-label-md text-muted-foreground">
                  <span className={done ? "text-muted-foreground" : "text-attention"}>
                    {done ? "已解除" : "处理中"}
                  </span>
                  <span title={formatTime(item.createdAt)}>
                    {done ? "共阻塞" : "已阻塞"}{" "}
                    {formatDuration((resolvedAt ?? now) - item.createdAt)}
                  </span>
                  <span>跟进人 · {names.get(item.ownerId ?? "") ?? "已离开的成员"}</span>
                  {!done && (
                    <Button
                      className="ml-auto"
                      size="sm"
                      variant="outline"
                      onClick={() => setDialog(item)}
                    >
                      解除阻塞
                    </Button>
                  )}
                </div>
                <h2 className="text-body-md font-medium whitespace-pre-wrap">{item.problem}</h2>
                <p className="text-body-sm whitespace-pre-wrap text-muted-foreground">
                  影响 · {item.impact}
                </p>
                {item.result && (
                  <p className="rounded-md bg-muted p-3 text-body-sm whitespace-pre-wrap">
                    解除结果 · {item.result}
                  </p>
                )}
                {source && (
                  <Link
                    className="inline-flex items-center gap-1 text-label-md text-brand hover:underline"
                    to={
                      source.botId
                        ? paths.botMessage(source.botId, source.messageId)
                        : paths.chatMessage(source.chatId, source.messageId)
                    }
                  >
                    查看原消息
                    <Icon name="chevron-right" />
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {dialog && (
        <BlockerDialog
          close={() => setDialog(null)}
          mode={
            dialog === "new"
              ? {
                  kind: "create",
                  members,
                  meId,
                  save: async (body) => {
                    await create(body);
                    setOwner("all");
                    setStatus("全部");
                  },
                }
              : {
                  kind: "resolve",
                  problem: dialog.problem,
                  save: (result) => resolve({ id: dialog.id, result }),
                }
          }
        />
      )}
    </Page>
  );
}
