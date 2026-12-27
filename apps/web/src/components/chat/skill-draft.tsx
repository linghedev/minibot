/**
 * 成员在原对话里核对完整的技能草案，再确定归属。正文按纯文本展示，不执行工具生成的 Markdown。
 * 只有发起人拿到操作回调，版本冲突时保留卡片并显示服务返回的原因。
 */
import { useState } from "react";
import type { DraftDecision, SkillDraft } from "@minibot/protocol/api";
import { Button } from "#components/ui/button.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { useAction } from "#lib/use-action.ts";

/** 同一对话一次只展开一份草案，页面按当前成员和编号取数。 */
export type DraftReview = {
  id: string;
  open: (id: string) => void;
  data: SkillDraft | undefined;
  error: string | undefined;
  retry: () => void;
  decide: (request: { id: string; body: DraftDecision }) => Promise<unknown>;
};

/** 非发起人只能看到技能名，成员操作和草案正文不写入共享的消息段落。 */
export function SkillDraftCard({
  id,
  name,
  review,
}: {
  id: string;
  name: string;
  review: DraftReview | undefined;
}) {
  const open = review?.id === id;
  const data = open ? review?.data : undefined;
  return (
    <section className="w-full min-w-0 max-w-content rounded-lg border bg-card p-3 text-body-sm text-foreground">
      <div className="flex items-center gap-2">
        <Icon name="skill" className="shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">技能草案 · {name}</span>
        {review ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={open}
            onClick={() => review.open(open ? "" : id)}
          >
            {open ? "收起" : "查看草案"}
          </Button>
        ) : (
          <span className="text-label-sm text-muted-foreground">由发起成员确认</span>
        )}
      </div>
      {open &&
        review &&
        (review.error ? (
          <div className="mt-2 flex items-center gap-2">
            <span role="alert" className="text-destructive">
              {review.error}
            </span>
            <Button type="button" size="sm" variant="ghost" onClick={review.retry}>
              重试
            </Button>
          </div>
        ) : data ? (
          <DraftBody key={data.id} draft={data} review={review} />
        ) : (
          <p className="mt-2 text-muted-foreground">正在读取草案…</p>
        ))}
    </section>
  );
}

function DraftBody({ draft, review }: { draft: SkillDraft; review: DraftReview }) {
  const [owner, setOwner] = useState<"bot" | "team">("bot");
  const [undo, setUndo] = useState(false);
  const action = useAction((body: DraftDecision) => review.decide({ id: draft.id, body }));
  const expected = draft.current[owner];
  return (
    <div className="mt-3 flex flex-col gap-3">
      <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 font-mono text-mono-sm whitespace-pre-wrap wrap-anywhere">
        {draft.content}
      </pre>
      {draft.state === "pending" ? (
        <>
          <fieldset className="flex flex-wrap items-center gap-4" disabled={action.pending}>
            <legend className="sr-only">保存范围</legend>
            {(["bot", "team"] as const).map((value) => (
              <label key={value} className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name={draft.id}
                  value={value}
                  checked={owner === value}
                  onChange={() => {
                    setOwner(value);
                    action.reset();
                  }}
                  className="accent-brand"
                />
                {value === "bot" ? "仅当前 Bot" : "团队共享"}
              </label>
            ))}
          </fieldset>
          {expected && (
            <p className="text-attention">已有同名技能。保存会替换它的全部文件，可在这里撤销。</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={action.pending}
              onClick={() => void action.run({ action: "save", owner, expected })}
            >
              {action.pending ? "正在处理…" : expected ? "确认替换" : "保存技能"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={action.pending}
              onClick={() => void action.run({ action: "discard" })}
            >
              放弃草案
            </Button>
          </div>
        </>
      ) : draft.state === "saved" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            已保存 · {draft.owner === "team" ? "团队共享" : "仅当前 Bot"} · 版本 {draft.version}
          </span>
          {draft.canUndo &&
            (undo ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={action.pending}
                  onClick={() => void action.run({ action: "undo" })}
                >
                  {action.pending ? "正在撤销…" : draft.replaced ? "恢复上一版" : "确认移除技能"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={action.pending}
                  onClick={() => setUndo(false)}
                >
                  取消
                </Button>
              </>
            ) : (
              <Button type="button" size="sm" variant="ghost" onClick={() => setUndo(true)}>
                撤销保存
              </Button>
            ))}
        </div>
      ) : (
        <p className="text-muted-foreground">
          {draft.state === "discarded" ? "已放弃草案" : "已撤销保存"}
        </p>
      )}
      {action.error && (
        <p role="alert" className="text-destructive">
          {action.error}
        </p>
      )}
    </div>
  );
}
