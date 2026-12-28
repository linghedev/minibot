/** 本人的联系状态。编辑时使用本地时间，保存前转为毫秒时间戳。 */
import { useState } from "react";
import { availabilitySchema, type Availability, type Member } from "@minibot/protocol/api";
import { availabilityLabels, availabilityText } from "#lib/account/availability.ts";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { Button } from "#components/ui/button.tsx";
import { Input, Label, FieldHint } from "#components/ui/input.tsx";

function localTime(time: number) {
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** 收起时只显示已保存的状态，保存失败时保留输入。 */
export function AvailabilityEditor({
  member,
  onSave,
}: {
  member: Member;
  onSave: (value: Availability) => Promise<unknown>;
}) {
  const current = member.availability;
  const [editing, setEditing] = useState(false);
  const [status, choose] = useState<Availability["status"]>("available");
  const [note, setNote] = useState("");
  const [time, setTime] = useState("");
  const save = useAction(async () => {
    const body: Availability =
      status === "available"
        ? { status }
        : { status, note, until: time ? new Date(time).getTime() : undefined };
    const problem = schemaProblem(availabilitySchema, body);
    if (problem) throw new Error(problem);
    await onSave(body);
    setEditing(false);
  });
  if (!editing)
    return (
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-label-lg">我的状态</h3>
          <p className="text-body-sm text-muted-foreground wrap-anywhere">
            {availabilityText(member)}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => {
            choose(current?.status ?? "available");
            setNote(current?.note ?? "");
            setTime(current?.until ? localTime(current.until) : "");
            save.reset();
            setEditing(true);
          }}
        >
          设置状态
        </Button>
      </div>
    );
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save.run();
      }}
    >
      <fieldset disabled={save.pending} className="space-y-3">
        <legend className="text-label-lg">我的状态</legend>
        <div className="flex gap-2">
          {(["available", "busy", "leave"] as const).map((key) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={status === key ? "default" : "outline"}
              aria-pressed={status === key}
              onClick={() => {
                choose(key);
                save.reset();
              }}
            >
              {availabilityLabels[key]}
            </Button>
          ))}
        </div>
        {status !== "available" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Label className="grid min-w-0 gap-1.5">
              说明（可选）
              <Input
                value={note}
                placeholder="如：下午开会，结束后回复"
                onChange={(e) => setNote(e.target.value)}
              />
            </Label>
            <Label className="grid min-w-0 gap-1.5">
              预计恢复时间（可选）
              <Input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />
            </Label>
          </div>
        )}
        <div className="flex gap-2">
          <Button type="submit">{save.pending ? "保存中…" : "保存状态"}</Button>
          <Button variant="ghost" type="button" onClick={() => setEditing(false)}>
            取消
          </Button>
        </div>
        {save.error && <FieldHint error>{save.error}</FieldHint>}
      </fieldset>
    </form>
  );
}
