/**
 * 新建 Bot 时分两排选形状和颜色。两排共用同一份头像，切换一项时保留另一项。
 * 用原生单选框支持方向键，当前样式由外层预览并随表单提交。
 */
import type { BotAvatarLook } from "@minibot/protocol/api";
import { BOT_COLORS, BOT_SHAPES, BotAvatar } from "#components/graphics/bot-avatar.tsx";

const SHAPE_NAMES = {
  round: "圆形",
  squircle: "圆角方形",
  pill: "胶囊",
  cloud: "云朵",
  gear: "齿轮",
  pebble: "鹅卵石",
};
const COLOR_NAMES = { 1: "青色", 2: "紫色", 3: "粉色", 4: "蓝色", 5: "绿色", 6: "橙色" };

const option =
  "relative grid min-w-0 cursor-pointer place-items-center rounded-md has-focus-visible:outline-2 has-focus-visible:outline-ring";

/** 点选当前按名称生成的形状或颜色，也算手动选定，之后改名保持这份头像。 */
function radio(
  name: string,
  value: string | number,
  label: string,
  checked: boolean,
  pick: () => void,
) {
  return (
    <input
      className="peer sr-only"
      type="radio"
      name={name}
      value={value}
      aria-label={label}
      checked={checked}
      onChange={pick}
      onClick={checked ? pick : undefined}
    />
  );
}

/** 两排都直接反映 `value`。每次选中后把完整的形状和颜色交给 `onChange`。 */
export function AvatarPicker({
  value,
  onChange,
}: {
  value: BotAvatarLook;
  onChange: (avatar: BotAvatarLook) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="px-3 pb-1.5 text-label-md text-muted-foreground">头像</legend>
      <div className="rounded-lg border bg-card px-2 py-2 sm:px-3">
        <div role="radiogroup" aria-label="形状" className="grid grid-cols-6 pb-2">
          {BOT_SHAPES.map((shape) => {
            const selected = value.shape === shape;
            return (
              <label key={shape} className={option + " h-12"}>
                {radio("new-bot-shape", shape, SHAPE_NAMES[shape], selected, () =>
                  onChange({ ...value, shape }),
                )}
                <BotAvatar
                  id={shape}
                  avatar={{ shape, color: value.color }}
                  size={36}
                  selected={selected}
                />
              </label>
            );
          })}
        </div>
        <div role="radiogroup" aria-label="颜色" className="grid grid-cols-6 border-t pt-2">
          {BOT_COLORS.map((color) => (
            <label key={color} className={option + " h-10"}>
              {radio("new-bot-color", color, COLOR_NAMES[color], value.color === color, () =>
                onChange({ ...value, color }),
              )}
              <span
                className="size-6 rounded-full outline-muted-foreground/60 outline-offset-2 peer-checked:outline-1"
                style={{ backgroundColor: `var(--bot-${color})` }}
              />
            </label>
          ))}
        </div>
      </div>
    </fieldset>
  );
}
