/**
 * 原对话中的外发草稿。目标和账号只读，正文按纯文本显示。轮询发现他人修改时保留本地输入，
 * 直到成员明确切换到新版才允许再次操作。
 */
import { useState } from "react";
import {
  imDraftDecisionSchema,
  type ImDraft,
  type ImDraftDecision,
  type Member,
} from "@minibot/protocol/api";
import { ImMark } from "#components/graphics/im-mark.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { FieldHint, Textarea } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { draftStatus } from "./im-messages.logic.ts";

/** 消息只带草稿编号，读取卡片时沿用当前对话的登录成员和姓名表。 */
export type ImDraftViewer = { id: string; meId: string; members: ReadonlyMap<string, Member> };

type Decide = (body: ImDraftDecision) => Promise<ImDraft>;

/** 保留上次读到的正文，重取失败时停用操作，防止提交过时的内容。 */
export function ImDraftCard({
  draft,
  actor,
  error,
  retry,
  decide,
}: {
  draft: ImDraft | undefined;
  actor?: string | undefined;
  error?: string | undefined;
  retry?: () => void;
  decide: Decide;
}) {
  return (
    <Card className="w-full min-w-0 max-w-content text-body-sm wrap-anywhere">
      <CardHeader>
        {draft && <ImMark platform={draft.platform} size="list" />}
        <CardTitle>外发草稿</CardTitle>
        <span role="status" className="ml-auto text-label-md text-muted-foreground">
          {draft ? draftStatus(draft) : !error && "正在读取"}
        </span>
      </CardHeader>
      {error && (
        <div className="flex items-center gap-2">
          <FieldHint error role="alert">
            {error}
          </FieldHint>
          <Button size="sm" variant="ghost" onClick={retry}>
            重试
          </Button>
        </div>
      )}
      {draft && (
        <>
          <div>
            <p className="font-medium">
              发给 · <bdi>{draft.name}</bdi>
            </p>
            <FieldHint>
              发送账号 · <bdi>{draft.account}</bdi>
            </FieldHint>
          </div>
          {draft.state === "pending" && draft.participant ? (
            <Review key={draft.id} draft={draft} disabled={!!error} decide={decide} />
          ) : (
            <>
              <p className="whitespace-pre-wrap">{draft.text}</p>
              {draft.state === "pending" && <FieldHint>加入群聊后可以处理草稿。</FieldHint>}
              {draft.state === "expired" && (
                <FieldHint>原任务或发送授权已失效，请让 Bot 重新起草。</FieldHint>
              )}
              {draft.receipt?.state === "unknown" ? (
                <p role="alert" className="text-attention">
                  平台可能已收到消息，请核对原会话。不会自动补发。
                </p>
              ) : (
                draft.receipt?.reason && <FieldHint>{draft.receipt.reason}</FieldHint>
              )}
              {actor && draft.decidedAt && (
                <FieldHint>
                  <bdi>{actor}</bdi> · {draft.state === "cancelled" ? "取消草稿" : "确认发送"} ·{" "}
                  {formatTime(draft.decidedAt)}
                </FieldHint>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}

function Review({
  draft,
  disabled,
  decide,
}: {
  draft: ImDraft;
  disabled: boolean;
  decide: Decide;
}) {
  const [revision, review] = useState(draft.revision);
  const [edit, setEdit] = useState<string>();
  const changed = revision !== draft.revision;
  const action = useAction(async (body: ImDraftDecision) => {
    const saved = await decide(body);
    review(saved.revision);
    setEdit(undefined);
  });
  const locked = disabled || action.pending;
  const update = edit === undefined ? undefined : { action: "edit" as const, revision, text: edit };
  const problem = update && schemaProblem(imDraftDecisionSchema, update);
  function reset() {
    action.reset();
    review(draft.revision);
    setEdit(undefined);
  }
  return (
    <>
      {(!update || changed) && <p className="whitespace-pre-wrap">{draft.text}</p>}
      {changed && (
        <p role="alert" className="text-attention">
          草稿已更新，请核对上方新版。{update && "下方是你尚未保存的修改。"}
        </p>
      )}
      {update && (
        <Textarea
          aria-label="外发正文"
          aria-invalid={!!problem}
          value={edit}
          readOnly={changed || action.pending}
          onChange={(e) => {
            setEdit(e.target.value);
            action.reset();
          }}
        />
      )}
      {!changed && (problem || action.error) && (
        <FieldHint error role="alert">
          {problem || action.error}
        </FieldHint>
      )}
      {action.pending && <FieldHint role="status">正在提交</FieldHint>}
      {!changed && action.done && <FieldHint role="status">已保存，确认后发送。</FieldHint>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {changed ? (
          <Button size="sm" variant="outline" disabled={locked} onClick={reset}>
            {update ? "放弃修改并查看新版" : "查看新版"}
          </Button>
        ) : update ? (
          <>
            <Button size="sm" variant="ghost" disabled={action.pending} onClick={reset}>
              放弃修改
            </Button>
            <Button
              size="sm"
              disabled={locked || !!problem}
              onClick={() => void action.run(update)}
            >
              保存修改
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => void action.run({ action: "cancel", revision })}
            >
              取消草稿
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => {
                action.reset();
                setEdit(draft.text);
              }}
            >
              编辑
            </Button>
            <Button
              size="sm"
              disabled={locked}
              onClick={() =>
                void action.run({ action: "confirm", revision, expectedTarget: draft.target })
              }
            >
              确认发送
            </Button>
          </>
        )}
      </div>
    </>
  );
}
