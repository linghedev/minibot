/** 题型和整理方式共用的单选菜单，显示名称和内部值分开。 */
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectValue,
  SelectItem,
} from "#components/ui/select.tsx";

/** 只允许选择当前菜单中存在的值。 */
export function Picker<T extends string>({
  label,
  items,
  value,
  change,
}: {
  label: string;
  items: readonly { id: T; name: string }[];
  value: T;
  change: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(id) => {
        const item = items.find((choice) => choice.id === id);
        if (item) change(item.id);
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.id} value={item.id}>
            {item.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
