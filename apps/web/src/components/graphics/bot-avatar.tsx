/**
 * 头像。Bot 是一个彩色的小身体加两只白眼睛，眼睛和身体的动作表示它此刻在做什么（DESIGN.md「头像」一条）；
 * 成员是彩色圆形加名字的第一个字。形状不同，所以不靠颜色也分得出是人还是 Bot。
 *
 * Bot 的形状和颜色是新建时选的（`Bot.avatar`）；之前建的没有，由 id 算出来，改名后头像不变。
 * 只给了 id 时，按 id 到外层 `BotLooksProvider` 给的表里找它选的头像，所以调用的地方不用都传 `avatar`；
 * 这张表由页面从 Bot 列表里取好放进来（登录后的外框、设计稿的外框），这里不取数据。动作的关键帧在 index.css（`.bot-avatar`），这里只设 `data-mood`。
 * 两种跟鼠标有关的动作：鼠标悬停在头像或它所在的链接、按钮上时跳两下（纯 CSS）；28px 以上的头像眼睛朝鼠标看，
 * 由这里一个全局的 `pointermove` 监听算出方向，写成 `<svg>` 上的 `--gaze-x`、`--gaze-y`，哪些神态跟着看由 CSS 决定。
 * 这是插画不是图标，不走 `<Icon>`；.oxlintrc.json 对这个文件关掉了 no-raw-svg。
 * 身体的图形和标签页图标的 SVG 在 `bot-avatar-shapes.ts`，这里只管在页面上画和动作。
 */
import type { BotAvatarLook, Member } from "@minibot/protocol/api";
import { createContext, type CSSProperties, useContext, useEffect, useRef } from "react";
import {
  BOT_BODIES,
  BOT_EYE,
  BOT_EYE_XS,
  BOT_SHAPES,
  type BotBodyPart,
} from "./bot-avatar-shapes.ts";
import { cn } from "#lib/utils.ts";

export { BOT_SHAPES } from "./bot-avatar-shapes.ts";

/** 选头像时按色相排列，编号仍对应 `bot-1` 到 `bot-6`。 */
export const BOT_COLORS: readonly BotAvatarLook["color"][] = [6, 5, 1, 4, 2, 3];

/**
 * 头像的神态：`idle` 偶尔眨眼；`working` 身体上下晃、眼睛左右看；`offline` 闭眼、变灰、冒出 z；
 * `happy` 眯眼跳一下（任务完成）；`sad` 眼角下垂（任务失败）。
 */
export type BotMood = "idle" | "working" | "offline" | "happy" | "sad";

// Tailwind 只生成源码里完整出现过的类名，所以六个颜色要逐个写出来。
const FILLS = ["fill-bot-1", "fill-bot-2", "fill-bot-3", "fill-bot-4", "fill-bot-5", "fill-bot-6"];
const TEXTS = ["text-bot-1", "text-bot-2", "text-bot-3", "text-bot-4", "text-bot-5", "text-bot-6"];

const fnv1a = (text: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
};

/**
 * 由 Bot 的 id 算出形状和颜色。同一个 id 永远得到同一个结果。没选过头像的 Bot 用它，新建弹窗里没选时的预览也用它。
 */
export function botLook(id: string): BotAvatarLook {
  const h = fnv1a(id);
  return {
    shape: BOT_SHAPES[h % BOT_SHAPES.length]!,
    color: ((Math.floor(h / BOT_SHAPES.length) % FILLS.length) + 1) as BotAvatarLook["color"],
  };
}

const BotLooks = createContext<ReadonlyMap<string, BotAvatarLook>>(new Map());

/**
 * 设定它下面的 Bot 头像按 id 查到的样子：Bot 的 id → 它新建时选的头像，没选过的不用放。
 * 值要在有 Bot 换了头像时才换成新的 Map，否则每次换都会让全部头像重画一遍。
 */
export const BotLooksProvider = BotLooks.Provider;

/** 头像和单聊配色共用。显式选择优先，其次用当前团队的头像，没选过时按 id 算。 */
export function useBotLook(id: string, avatar?: BotAvatarLook): BotAvatarLook {
  const looks = useContext(BotLooks);
  return avatar ?? looks.get(id) ?? botLook(id);
}

/** 这个 Bot 的头像色作为文字颜色的类名。只给「执行中」的三个圆点用（DESIGN.md 的 Colors 一节）。 */
export function botTextColor(bot: { id: string; avatar?: BotAvatarLook }) {
  return TEXTS[(bot.avatar ?? botLook(bot.id)).color - 1];
}

function BodyParts({ parts }: { parts: readonly BotBodyPart[] }) {
  return parts.map((part, i) => {
    if (part.kind === "circle") return <circle key={i} cx={part.cx} cy={part.cy} r={part.r} />;
    if (part.kind === "path") return <path key={i} d={part.d} />;
    return (
      <rect
        key={i}
        x={part.x}
        y={part.y}
        width={part.width}
        height={part.height}
        rx={part.rx}
        transform={part.rotate === undefined ? undefined : `rotate(${part.rotate} 20 20)`}
      />
    );
  });
}

function Eyes({ mood, y }: { mood: BotMood; y: number }) {
  if (mood === "happy")
    return (
      <>
        {BOT_EYE_XS.map((x) => (
          <path
            key={x}
            d={`M${x - 2.8} ${y + 1.2} Q${x} ${y - 3.2} ${x + 2.8} ${y + 1.2}`}
            className="fill-none stroke-white"
            strokeWidth={2.3}
            strokeLinecap="round"
          />
        ))}
        {/* 开心时脸红：眼睛外侧下方两团半透明的白。 */}
        {[BOT_EYE_XS[0] - 3.5, BOT_EYE_XS[1] + 3.5].map((x) => (
          <ellipse key={x} cx={x} cy={y + 4.2} rx={2.6} ry={1.5} className="fill-white/35" />
        ))}
      </>
    );
  if (mood === "offline")
    return BOT_EYE_XS.map((x) => (
      <rect key={x} x={x - 2.5} y={y + 0.8} width={5} height={2} rx={1} className="fill-white" />
    ));
  if (mood === "sad")
    return BOT_EYE_XS.map((x, i) => (
      <rect
        key={x}
        x={x - 2.8}
        y={y}
        width={5.6}
        height={2.6}
        rx={1.3}
        transform={`rotate(${i === 0 ? -24 : 24} ${x} ${y + 1.3})`}
        className="fill-white"
      />
    ));
  return BOT_EYE_XS.map((x) => (
    <rect
      key={x}
      x={x - BOT_EYE.halfWidth}
      y={y - BOT_EYE.halfHeight}
      width={BOT_EYE.halfWidth * 2}
      height={BOT_EYE.halfHeight * 2}
      rx={BOT_EYE.radius}
      className="fill-white"
    />
  ));
}

// 眼睛跟着鼠标：所有登记了的头像共用一个监听，每帧最多算一次。离得超过 GAZE_RANGE 或鼠标离开窗口时回正。
const GAZE_RANGE = 360;
const gazers = new Set<SVGSVGElement>();
let pointer: { x: number; y: number } | undefined;
let frame = 0;

function setGaze(el: SVGSVGElement, x: number, y: number) {
  const gx = `${x.toFixed(2)}px`;
  const gy = `${y.toFixed(2)}px`;
  // 只在变了的时候写，屏幕外的头像每帧都是 0，不触发样式重算。
  if (el.style.getPropertyValue("--gaze-x") === gx && el.style.getPropertyValue("--gaze-y") === gy)
    return;
  el.style.setProperty("--gaze-x", gx);
  el.style.setProperty("--gaze-y", gy);
}

function updateGaze() {
  frame = 0;
  for (const el of gazers) {
    const r = el.getBoundingClientRect();
    const dx = pointer ? pointer.x - (r.left + r.width / 2) : 0;
    const dy = pointer ? pointer.y - (r.top + r.height / 2) : 0;
    const dist = Math.hypot(dx, dy);
    if (!pointer || r.width === 0 || dist < 1 || dist > GAZE_RANGE) {
      setGaze(el, 0, 0);
      continue;
    }
    // 幅度按 viewBox 的单位算（边长 40），水平最多 1.8、竖直最多 1.4，都不超过边长的 5%；鼠标在头像上时按距离减小。
    const k = Math.min(1, dist / r.width) / dist;
    setGaze(el, dx * 1.8 * k, dy * 1.4 * k);
  }
}

function scheduleGaze() {
  if (!frame) frame = requestAnimationFrame(updateGaze);
}

function onPointerMove(e: PointerEvent) {
  if (e.pointerType !== "mouse") return;
  pointer = { x: e.clientX, y: e.clientY };
  scheduleGaze();
}

function onPointerLeave() {
  pointer = undefined;
  scheduleGaze();
}

// 挂载时登记，卸载时注销；最后一个头像卸载时摘掉监听。
function useGaze(enabled: boolean) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    if (gazers.size === 0) {
      document.addEventListener("pointermove", onPointerMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onPointerLeave);
    }
    gazers.add(el);
    if (pointer) scheduleGaze();
    return () => {
      gazers.delete(el);
      if (gazers.size > 0) return;
      document.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [enabled]);
  return ref;
}

/**
 * Bot 头像。名字总是写在头像旁边，所以头像本身对读屏软件隐藏。
 * @param props.size 边长（px），常用 20、24、28、40、72
 * @param props.avatar 指定画哪个头像；不给时用这个 id 的 Bot 选的，没选过就按 id 算
 * @param props.selected 在头像选择器里沿身体轮廓画选中框
 * @param props.presence 给了就在右下角画在线圆点；`ringClassName` 是圆点描边的颜色，要和头像所在的底色相同
 */
export function BotAvatar({
  id,
  avatar,
  size = 40,
  mood = "idle",
  selected = false,
  presence,
  ringClassName = "border-sidebar",
  className,
}: {
  id: string;
  avatar?: BotAvatarLook;
  size?: number;
  mood?: BotMood;
  selected?: boolean;
  presence?: "online" | "offline" | undefined;
  ringClassName?: string;
  className?: string;
}) {
  const look = useBotLook(id, avatar);
  const { eyeY, parts } = BOT_BODIES[look.shape];
  const gaze = useGaze(size >= 28);
  // 负的延迟让每个头像从各自的进度开始眨眼，一排头像不会同时眨。
  const style = {
    width: size,
    height: size,
    "--bot-delay": `-${(fnv1a(id) % 50) / 10}s`,
  } as CSSProperties;
  return (
    <span className={cn("bot-avatar-host relative inline-flex shrink-0", className)} style={style}>
      <svg
        ref={gaze}
        viewBox="0 0 40 40"
        width={size}
        height={size}
        className="bot-avatar"
        data-mood={mood}
        aria-hidden="true"
      >
        <g className={cn("bot-body", FILLS[look.color - 1])}>
          {selected && (
            <g strokeLinejoin="round">
              {/* 先画外圈和留白，再用身体盖住云朵和齿轮内部相交的描边。 */}
              <g className="stroke-muted-foreground/60" strokeWidth={8}>
                <BodyParts parts={parts} />
              </g>
              <g className="stroke-card" strokeWidth={5}>
                <BodyParts parts={parts} />
              </g>
            </g>
          )}
          <BodyParts parts={parts} />
          <g className="bot-look">
            <g className="bot-gaze">
              <g className="bot-eyes">
                <Eyes mood={mood} y={eyeY} />
              </g>
            </g>
          </g>
        </g>
        {mood === "offline" && size >= 28 && (
          <>
            {/* 字号按 viewBox 的单位算，跟着头像缩放，所以写在属性上而不是用字号 token。 */}
            <text x={31} y={10} fontSize={9} className="bot-z fill-muted-foreground font-semibold">
              z
            </text>
            <text x={31} y={10} fontSize={7} className="bot-z fill-muted-foreground font-semibold">
              z
            </text>
          </>
        )}
      </svg>
      {presence && (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full border-2",
            size >= 32 ? "size-3.5" : "size-3",
            presence === "online" ? "bg-online" : "bg-faint-foreground",
            ringClassName,
          )}
        />
      )}
    </span>
  );
}

const graphemes = new Intl.Segmenter();

/** 成员按账号 id 固定配色，改名后只更新首字。已离开的成员用灰底问号。 */
export function MemberAvatar({
  member,
  size = 28,
  className,
}: {
  member: Pick<Member, "id" | "name"> | undefined;
  size?: number;
  className?: string;
}) {
  const initial = graphemes.segment(member?.name.trim().toUpperCase() ?? "").containing(0);
  return (
    <span
      aria-hidden="true"
      data-member-color={member && (fnv1a(member.id) % BOT_COLORS.length) + 1}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-normal",
        member ? "bg-member-avatar text-white" : "bg-muted text-muted-foreground",
        size >= 36 ? "text-avatar" : "text-body-md",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {initial?.segment ?? "?"}
    </span>
  );
}
