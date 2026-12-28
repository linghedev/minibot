/** 批量草稿与单条编辑共用相同的负责人和日期输入。 */
import type { Member, ChatTaskTodoEdit } from "@minibot/protocol/api";
import { Input, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";

/** 选项用非空值区分未分配与全部成员。 */
export function Choice({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  change: (v: string) => void;
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
/** 负责人离开后仍可改为其他成员。 */
export function owners(members: Member[]): Record<string, string> {
  return { none: "未分配", ...Object.fromEntries(members.map((m) => [m.id, m.name])) };
}
type Fields = Pick<ChatTaskTodoEdit, "title" | "ownerId" | "due">;
/** 日期控件清空后交给接口保存为空值。 */
export function ChatTaskTodoFields({
  value,
  members,
  change,
}: {
  value: Fields;
  members: Member[];
  change: (patch: Partial<Fields>) => void;
}) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-label-md sm:col-span-2">
        事项
        <Input value={value.title} onChange={(e) => change({ title: e.target.value })} />
      </label>
      <div className="min-w-0 space-y-1">
        <Label>负责人</Label>
        <Choice
          label="负责人"
          value={value.ownerId ?? "none"}
          options={owners(members)}
          change={(v) => change({ ownerId: v === "none" ? null : v })}
        />
      </div>
      <label className="min-w-0 space-y-1 text-label-md">
        截止日期
        <Input
          type="date"
          value={value.due ?? ""}
          onChange={(e) => change({ due: e.target.value || null })}
        />
      </label>
    </div>
  );
}
