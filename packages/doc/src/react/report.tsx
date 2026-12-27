/**
 * 简报和验收都从阅读视图取值。验收只挂载当前一条记录，切题不会执行动作，
 * 也不会把上一条记录的表单字段带到下一题。
 */
import { useState, type ReactNode } from "react";
import type { Values } from "#schema/index";
import { display, selection, status, type Item, type Props } from "#runtime/data";
import { measure } from "#runtime/diagram";
import type { ReadingView } from "#runtime/view";
import { Papers, Shelf } from "./illustrations.tsx";
import { Stage } from "./visual.tsx";

/** 标题内的成对双星号只用于强调，作者不能插入任意 HTML。 */
export function Brief({ props: p, children }: { props: Props; children: ReactNode }) {
  const ready = p.tone === "positive";
  const art = p.illustration;
  return (
    <section className="mdoc-brief" data-tone={p.tone} data-color={ready ? "teal" : "orange"}>
      {(p.title || p.kicker) && (
        <header>
          <strong>{p.title}</strong>
          <span>{p.kicker}</span>
        </header>
      )}
      {(p.headline || p.description) && (
        <div className="mdoc-hero">
          <div>
            {p.headline && (
              <h2>
                {p.headline
                  .split(/(\*\*[^*]+\*\*)/g)
                  .map((s, i) => (i % 2 ? <em key={i}>{s.slice(2, -2)}</em> : s))}
              </h2>
            )}
            {p.description && <p>{p.description}</p>}
          </div>
          {art !== "none" &&
            (art && art !== "papers" ? (
              <Shelf kind={art} progress={ready ? 1 : 0} />
            ) : (
              <Papers ready={ready} />
            ))}
        </div>
      )}
      {children}
    </section>
  );
}

/** 小目标一格代表一项，大目标最多绘制一百格，旁边总是显示实际数值。 */
export function Segments({ props: p }: { props: Props }) {
  const { text, fraction } = measure(p);
  const total = Math.min(100, Math.ceil(Number(p.max)));
  const count = fraction === undefined ? 0 : Math.max(1, total);
  return (
    <div
      className="mdoc-segments"
      data-color={
        p.tone === "warning"
          ? "orange"
          : p.tone === "negative"
            ? "rose"
            : p.tone === "brand"
              ? "blue"
              : "teal"
      }
    >
      <div>
        <span>{p.label}</span>
        <strong>{text || "—"}</strong>
      </div>
      {fraction !== undefined && (
        <span className="mdoc-segment-line" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <i key={i}>
              <span style={{ width: Math.min(1, Math.max(0, fraction * count - i)) * 100 + "%" }} />
            </i>
          ))}
        </span>
      )}
      {p.hint && <small>{p.hint}</small>}
    </div>
  );
}

const number = (i: number) => String(i + 1).padStart(2, "0");

/** 选题使用记录 ID 或声明的选择列，排序后保留读者选择。没有选择时优先定位首个未通过项。 */
export function Checks({
  view,
  props: p,
  rows,
  focusRow,
  render,
}: {
  view: ReadingView;
  props: Props;
  rows: Item[];
  focusRow: string | undefined;
  render: (row: Values) => ReactNode;
}) {
  const pick = selection(view, p);
  const [local, select] = useState<string>();
  const [dismissed, dismiss] = useState<string>();
  const title = (item: Item) => display(item.values[p.label ?? "title"]);
  const state = (item: Item) => status(item.values[p.status ?? "status"]);
  const passed = (item: Item) => state(item).tone === "positive";
  const complete = rows.filter(passed).length;
  const current =
    rows.find((i) => i.id === focusRow && focusRow !== dismissed) ??
    rows.find((i) => (pick.path ? pick.active(i) : i.id === local)) ??
    rows.find((i) => !passed(i)) ??
    rows[0];
  if (!current) return <p className="mdoc-empty">暂无验收记录</p>;
  const index = rows.indexOf(current);
  const page = 50;
  const start = Math.floor(index / page) * page;

  function choose(item: Item) {
    dismiss(focusRow);
    if (pick.path) {
      if (!pick.active(item)) pick.select(item);
    } else select(item.id);
  }
  return (
    <section className="mdoc-checks">
      <div className="mdoc-between">
        <h3>{p.title ?? "逐项验收"}</h3>
        <span>
          <strong>{complete}</strong> / {rows.length} 项通过
        </span>
      </div>
      <div className="mdoc-cases" role="group" aria-label={p.title ?? "选择验收项"}>
        {rows.slice(start, start + page).map((item, i) => {
          const s = state(item);
          return (
            <button
              type="button"
              key={item.id}
              data-tone={s.tone}
              aria-pressed={current === item}
              aria-label={`第 ${i + start + 1} 项，${title(item)}，${s.text}`}
              title={title(item)}
              onClick={() => choose(item)}
            >
              {number(i + start)}
            </button>
          );
        })}
      </div>
      {rows.length > page && (
        <div className="mdoc-pager">
          <button type="button" disabled={!start} onClick={() => choose(rows[start - page]!)}>
            上一页
          </button>
          <button
            type="button"
            disabled={start + page >= rows.length}
            onClick={() => choose(rows[start + page]!)}
          >
            下一页
          </button>
        </div>
      )}
      <div
        className="mdoc-evidence"
        key={current.id}
        data-highlight={current.id === focusRow ? "row" : undefined}
        aria-live="polite"
        data-color={passed(current) ? "teal" : "orange"}
      >
        <div>
          <small>{number(index)}</small>
          <h3>{title(current)}</h3>
          <Stage value={state(current).text} />
        </div>
        {render(current.values)}
      </div>
    </section>
  );
}
