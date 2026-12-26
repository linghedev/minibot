/**
 * Bot 头像的图形数据：六种身体和两只眼睛的画法，以及把头像拼成一份独立 SVG 的 `botAvatarFavicon`（浏览器标签页图标用）。
 * 不写 JSX，`bot-avatar.tsx` 按同一份数据画页面里的头像，两边图形保持一致。
 * 颜色由调用方传入，和 index.css 的 `--bot-*` 一致；模块加载时不碰浏览器全局对象，`node --test` 能直接跑。
 */
import type { BotAvatarLook } from "@minibot/protocol/api";

/** 身体的形状。 */
export type BotShape = BotAvatarLook["shape"];

/** 全部身体形状，按这个顺序在设计稿和选头像的面板里展示。 */
export const BOT_SHAPES: readonly BotShape[] = [
  "round",
  "squircle",
  "pill",
  "cloud",
  "gear",
  "pebble",
];

/** 两只眼睛的中心 x。眼睛大一点、间距宽一点才显得可爱；20px 的头像上也要看得出是两只眼睛。 */
export const BOT_EYE_XS = [15, 25] as const;

/** 睁开的眼睛：半宽、半高和圆角。 */
export const BOT_EYE = { halfWidth: 2.1, halfHeight: 3.8, radius: 2.1 } as const;

/** 身体的一部分：圆、圆角矩形（`rotate` 绕画布中心 20,20 旋转）或路径。 */
export type BotBodyPart =
  | { kind: "circle"; cx: number; cy: number; r: number }
  | {
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      rx: number;
      rotate?: number;
    }
  | { kind: "path"; d: string };

/** 每种身体的画法：眼睛的中心高度和组成身体的图形，画布 40×40。眼睛略低于正中，看起来更像小孩子。 */
export const BOT_BODIES: Record<BotShape, { eyeY: number; parts: readonly BotBodyPart[] }> = {
  round: { eyeY: 21, parts: [{ kind: "circle", cx: 20, cy: 20, r: 18 }] },
  squircle: { eyeY: 21, parts: [{ kind: "rect", x: 3, y: 3, width: 34, height: 34, rx: 12 }] },
  pill: { eyeY: 20, parts: [{ kind: "rect", x: 1.5, y: 8, width: 37, height: 24, rx: 12 }] },
  cloud: {
    eyeY: 23,
    parts: [
      { kind: "circle", cx: 12.5, cy: 23, r: 9 },
      { kind: "circle", cx: 21, cy: 15.5, r: 10.5 },
      { kind: "circle", cx: 28.5, cy: 22.5, r: 9.5 },
      { kind: "rect", x: 12.5, y: 21, width: 16, height: 11, rx: 0 },
    ],
  },
  // 六个又宽又短的齿：齿多、齿细时看起来像病菌而不是齿轮。
  gear: {
    eyeY: 20.5,
    parts: [
      { kind: "circle", cx: 20, cy: 20, r: 14 },
      ...[0, 60, 120, 180, 240, 300].map((rotate): BotBodyPart => ({
        kind: "rect",
        x: 15,
        y: 1.5,
        width: 10,
        height: 8,
        rx: 2.5,
        rotate,
      })),
    ],
  },
  pebble: {
    eyeY: 21,
    parts: [
      {
        kind: "path",
        d: "M20 3.5c8.8 0 16.5 6.2 16.5 15.8 0 10-7.4 17.2-16.8 17.2C10.4 36.5 3.5 30 3.5 20.6 3.5 10.6 11 3.5 20 3.5Z",
      },
    ],
  },
};

// 形状数据里的值都是常量；颜色来自 index.css 的 token，仍然转义一次再放进属性。
const escapeAttribute = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

function formatPart(part: BotBodyPart): string {
  if (part.kind === "circle") return `<circle cx="${part.cx}" cy="${part.cy}" r="${part.r}"/>`;
  if (part.kind === "path") return `<path d="${part.d}"/>`;
  const rotate = part.rotate === undefined ? "" : ` transform="rotate(${part.rotate} 20 20)"`;
  return `<rect x="${part.x}" y="${part.y}" width="${part.width}" height="${part.height}" rx="${part.rx}"${rotate}/>`;
}

// 标签页图标里只有身体和睁着的两只白眼睛，不带动画和神态。
function botAvatarSvg(look: BotAvatarLook, color: string): string {
  const { eyeY, parts } = BOT_BODIES[look.shape];
  const body = parts.map(formatPart).join("");
  const eyes = BOT_EYE_XS.map(
    (x) =>
      `<rect x="${x - BOT_EYE.halfWidth}" y="${eyeY - BOT_EYE.halfHeight}" width="${BOT_EYE.halfWidth * 2}" height="${BOT_EYE.halfHeight * 2}" rx="${BOT_EYE.radius}" fill="#ffffff"/>`,
  ).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><g fill="${escapeAttribute(color)}">${body}</g>${eyes}</svg>`;
}

/**
 * 这个头像作为浏览器标签页图标的地址。
 * @param look 形状和颜色
 * @param color 身体颜色的 CSS 值（通常从 `--bot-*` 读出来）
 */
export function botAvatarFavicon(look: BotAvatarLook, color: string): string {
  return `data:image/svg+xml,${encodeURIComponent(botAvatarSvg(look, color))}`;
}
