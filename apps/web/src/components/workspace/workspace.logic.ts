/**
 * 工作区只记来源和位置。名称、权限和内容随原消息或目录更新，不能从标签恢复已撤回的内容。
 * 同一应用的草稿和正式版、同一文档的在线版和留档都能并排保留。
 */

/** 代码块在同一条消息中按段落和块定位，避免两段正文一样的代码被合并。 */
export type Target =
  | { kind: "app"; id: string; preview: boolean }
  | { kind: "doc"; id: string; seq?: number | undefined }
  | { kind: "file"; id: string }
  | { kind: "code"; part: number; block: number };

/** 从不同消息打开同一项时，下一次引用以最后点击的消息为准。 */
export type Entry = { key: string; source: string; target: Target };

/** 当前项总是在列表内，最后一项关闭后回到对话。 */
export type Tabs = { items: readonly Entry[]; active: string | undefined };

/** 打开已存在的内容只更新来源和焦点，保留原顺序和已挂载的页面。 */
export function openTab(tabs: Tabs, source: string, target: Target): Tabs {
  const key = JSON.stringify(
    target.kind === "code"
      ? ["code", source, target.part, target.block]
      : [
          target.kind,
          target.id,
          target.kind === "app" ? target.preview : target.kind === "doc" ? target.seq : null,
        ],
  );
  const next = { key, source, target };
  const items = tabs.items.some((item) => item.key === key)
    ? tabs.items.map((item) => (item.key === key ? next : item))
    : [...tabs.items, next];
  return { items, active: key };
}

/** 关闭当前标签优先选右边的相邻项，关闭其他标签不移走焦点。 */
export function closeTab(tabs: Tabs, key: string): Tabs {
  const index = tabs.items.findIndex((item) => item.key === key);
  if (index < 0) return tabs;
  const items = tabs.items.filter((item) => item.key !== key);
  const active = tabs.active === key ? (items[index] ?? items.at(-1))?.key : tabs.active;
  return { items, active };
}

/** 拖动时给两侧各留出可操作的最小宽度，窗口变窄时保留上次选的比例。 */
export function splitWidth(width: number, percent: number) {
  return Math.min(width - 360, Math.max(400, Math.round((width * percent) / 100)));
}
