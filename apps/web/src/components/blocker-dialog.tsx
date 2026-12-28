/** 列表与消息共用的阻塞表单。修改摘录不会改变原消息链接。 */
import { useState } from "react";
import {
  createBlockerSchema,
  resolveBlockerSchema,
  type CreateBlocker,
  type Member,
} from "@minibot/protocol/api";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import { Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

/** 筛选时额外提供所有跟进人，创建时必须选一个成员。 */
export function OwnerSelect({
  members,
  value,
  onChange,
  filter = false,
}: {
  members: readonly Member[];
  value: string;
  onChange: (id: string) => void;
  filter?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="跟进人">
        <SelectValue placeholder="选择跟进人" />
      </SelectTrigger>
      <SelectContent>
        {filter && <SelectItem value="all">全部跟进人</SelectItem>}
        {members.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            {m.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 每次打开时重新挂载。只有保存成功才通知调用方更新页面。 */
export function BlockerDialog({
  close,
  mode,
}: {
  close: () => void;
  mode:
    | {
        kind: "create";
        members: readonly Member[];
        meId: string;
        message?: { id: string; text: string };
        save: (body: CreateBlocker) => Promise<unknown>;
      }
    | { kind: "resolve"; problem: string; save: (result: string) => Promise<unknown> };
}) {
  const [problem, setProblem] = useState(mode.kind === "create" ? (mode.message?.text ?? "") : "");
  const [impact, setImpact] = useState("");
  const [ownerId, setOwner] = useState(mode.kind === "create" ? mode.meId : "");
  const [result, setResult] = useState("");
  const action = useAction(async () => {
    if (mode.kind === "create") {
      const body = { problem, impact, ownerId, messageId: mode.message?.id };
      const error = schemaProblem(createBlockerSchema, body);
      if (error) throw new Error(error);
      await mode.save(body);
    } else {
      const error = schemaProblem(resolveBlockerSchema, { result });
      if (error) throw new Error(error);
      await mode.save(result);
    }
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {mode.kind === "resolve" ? "解除阻塞" : mode.message ? "记为阻塞" : "新建阻塞"}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {mode.kind === "resolve"
              ? mode.problem
              : mode.message
                ? "团队成员可以查看这条阻塞并跳回原消息。"
                : "团队成员都能查看和解除这条阻塞。"}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run();
          }}
        >
          {mode.kind === "create" ? (
            <>
              <div className="grid gap-2">
                <Label htmlFor="problem">卡在哪里</Label>
                <Textarea
                  id="problem"
                  placeholder="例如，测试环境缺少支付回调配置"
                  value={problem}
                  onChange={(e) => setProblem(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="impact">影响什么</Label>
                <Textarea
                  id="impact"
                  placeholder="例如，订单退款流程无法联调"
                  value={impact}
                  onChange={(e) => setImpact(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label>跟进人</Label>
                <OwnerSelect members={mode.members} value={ownerId} onChange={setOwner} />
              </div>
            </>
          ) : (
            <div className="grid gap-2">
              <Label htmlFor="result">解除结果（选填）</Label>
              <Textarea id="result" value={result} onChange={(e) => setResult(e.target.value)} />
            </div>
          )}
          {action.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {action.error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "保存中…" : mode.kind === "resolve" ? "确认解除" : "新建阻塞"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
