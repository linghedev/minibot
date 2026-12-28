/**
 * 全站的图标图形，只在这一个文件里定义。画新图标、改图标之前先读 .agents/skills/minibot-icons/SKILL.md。
 * 图形是普通数据而不是 JSX，这样预览脚本（icon-preview.ts）不经过构建就能读到。
 */

/** 每个图标的 `<svg>` 上都带的属性：16×16 的画布、跟随文字颜色的 1.75 线条、圆头圆角（DESIGN.md 的 Shapes 一节）。 */
export const ICON_ATTRS = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** 图形里的一个元素。只有这三种、只有这些属性：颜色、线宽、填充和变换都不能单独指定。 */
export type Shape =
  | ["path", { d: string }]
  | ["rect", { x: number; y: number; width: number; height: number; rx: number }]
  | ["circle", { cx: number; cy: number; r: number }];

/** 图标名到图形的对照表。 */
export const GLYPHS = {
  target: [
    ["circle", { cx: 8, cy: 8, r: 6 }],
    ["circle", { cx: 8, cy: 8, r: 3 }],
    ["path", { d: "M8 8h.01" }],
  ],
  terminal: [
    ["rect", { x: 2.5, y: 3.5, width: 11, height: 9, rx: 2 }],
    ["path", { d: "M5.25 6.5 6.75 8l-1.5 1.5M8.5 9.5h2.25" }],
  ],
  file: [
    [
      "path",
      {
        d: "M9 2.5H5c-.83 0-1.5.67-1.5 1.5v8c0 .83.67 1.5 1.5 1.5h6c.83 0 1.5-.67 1.5-1.5V6L9 2.5ZM6 8.5h4M6 10.5h2",
      },
    ],
  ],
  clock: [
    ["circle", { cx: 8, cy: 8, r: 5.5 }],
    ["path", { d: "M8 5v3l2 1.5" }],
  ],
  machine: [
    ["rect", { x: 2.5, y: 2.5, width: 11, height: 8, rx: 1.5 }],
    ["path", { d: "M5.5 13.5h5M8 10.5v3" }],
  ],
  memory: [
    [
      "path",
      {
        d: "M12.5 9.5V4c0-.83-.67-1.5-1.5-1.5H5c-.83 0-1.5.67-1.5 1.5v8c0 .83.67 1.5 1.5 1.5h4ZM12.5 9.5h-2c-.83 0-1.5.67-1.5 1.5v2.5M6 5.5h4M6 7.5h2",
      },
    ],
  ],
  settings: [
    ["path", { d: "M2.5 5.5h6M7.5 10.5h6" }],
    ["circle", { cx: 10.5, cy: 5.5, r: 2 }],
    ["circle", { cx: 5.5, cy: 10.5, r: 2 }],
  ],
  send: [["path", { d: "M8 13V3.5M4 7.5l4-4 4 4" }]],
  "chevron-right": [["path", { d: "M6.5 4l4 4-4 4" }]],
  "chevron-down": [["path", { d: "M4 6.5l4 4 4-4" }]],
  search: [
    ["circle", { cx: 6.75, cy: 6.75, r: 4.75 }],
    ["path", { d: "M10 10l3.75 3.75" }],
  ],
  plus: [["path", { d: "M8 3v10M3 8h10" }]],
  close: [["path", { d: "M4 4l8 8M12 4l-8 8" }]],
  check: [["path", { d: "M3 8.5 6.5 12 13 5" }]],
  copy: [
    ["rect", { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 }],
    ["path", { d: "M3.5 10.5c-.55 0-1-.45-1-1V4c0-.83.67-1.5 1.5-1.5h5.5c.55 0 1 .45 1 1" }],
  ],
  trash: [
    [
      "path",
      {
        d: "M3 4.5h10M6.5 2.5h3M4.5 4.5V12c0 .83.67 1.5 1.5 1.5h4c.83 0 1.5-.67 1.5-1.5V4.5",
      },
    ],
  ],
  menu: [["path", { d: "M3 4.5h10M3 8h10M3 11.5h10" }]],
  edit: [["path", { d: "M3 13l.5-2.5L11 3a1.5 1.5 0 0 1 2 2l-7.5 7.5L3 13ZM9.5 4.5l2 2" }]],
  link: [["path", { d: "M6.5 4.5h-1a3.5 3.5 0 0 0 0 7h1M9.5 4.5h1a3.5 3.5 0 0 1 0 7h-1M5.5 8h5" }]],
  pause: [
    ["circle", { cx: 8, cy: 8, r: 5.5 }],
    ["path", { d: "M6.5 6v4M9.5 6v4" }],
  ],
  board: [
    ["rect", { x: 2.5, y: 3.5, width: 11, height: 9, rx: 1.5 }],
    ["path", { d: "M8.5 3.5v9M8.5 8h5" }],
  ],
  skill: [
    [
      "path",
      {
        d: "M8 5.5a2 2 0 0 0-2-2H2.5V12H6.5c.83 0 1.5.67 1.5 1.5M8 5.5a2 2 0 0 1 2-2h3.5V12H9.5c-.83 0-1.5.67-1.5 1.5M8 5.5v8",
      },
    ],
  ],
  plug: [["path", { d: "M6 2.5v3M10 2.5v3M4 5.5h8V8a4 4 0 0 1-8 0V5.5ZM8 12v1.5" }]],
  attach: [["path", { d: "M10.5 5v5.5a3 3 0 0 1-6 0v-6a2 2 0 0 1 4 0v5a1 1 0 0 1-2 0V5.5" }]],
  download: [
    [
      "path",
      {
        d: "M8 2.5V10M4.5 6.5 8 10l3.5-3.5M2.5 10.5V12c0 .83.67 1.5 1.5 1.5h8c.83 0 1.5-.67 1.5-1.5v-1.5",
      },
    ],
  ],
  key: [
    ["circle", { cx: 5.5, cy: 10.5, r: 3 }],
    ["path", { d: "M7.75 8.25 13.5 2.5M11.5 4.5l2 2M9.5 6.5l1.5 1.5" }],
  ],
  bell: [
    [
      "path",
      {
        d: "M3 11.5c.83 0 1.5-.67 1.5-1.5V7a3.5 3.5 0 0 1 7 0v3c0 .83.67 1.5 1.5 1.5H3ZM8 2.5v1M6.5 13.5h3",
      },
    ],
  ],
} satisfies Record<string, Shape[]>;
