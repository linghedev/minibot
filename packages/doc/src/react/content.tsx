/**
 * 用 marked 识别 Markdown，只渲染明确支持的语义。HTML 原样显示，链接和图片不接受脚本地址。
 * 数据插值发生在文本分词之后，记录值不能变成新的标记。
 */
import { marked, type MarkedToken, type Tokens, type Token } from "marked";
import { Fragment, type ReactNode, useState, useMemo } from "react";

function safeUrl(href: string, image = false) {
  if (/^https?:\/\/[^\s]+$/i.test(href)) return href;
  if (
    !image &&
    (/^(mailto:|tel:|#)/i.test(href) ||
      /^\/(?:docs|api\/files)\/[\w-]+(?:[?#][\w=&-]+)?$/.test(href))
  )
    return href;
  if (image && /^data:image\/(?:png|jpeg|gif|webp);base64,[\w+/=]+$/i.test(href)) return href;
  return undefined;
}

function render(tokens: Token[], fill: (text: string) => string): ReactNode {
  const inline = (items: Token[]) => render(items, fill);
  function part(t: MarkedToken): ReactNode {
    switch (t.type) {
      case "text":
        return t.tokens ? inline(t.tokens) : fill(t.text);
      case "escape":
        return t.text;
      case "hr":
        return <hr />;
      case "br":
        return <br />;
      case "paragraph":
        return <p>{inline(t.tokens)}</p>;
      case "strong":
        return <strong>{inline(t.tokens)}</strong>;
      case "em":
        return <em>{inline(t.tokens)}</em>;
      case "del":
        return <del>{inline(t.tokens)}</del>;
      case "heading": {
        const Heading = (["h1", "h2", "h3", "h4", "h5", "h6"] as const)[t.depth - 1] ?? "h3";
        return <Heading>{inline(t.tokens)}</Heading>;
      }
      case "blockquote":
        return <blockquote>{inline(t.tokens)}</blockquote>;
      case "codespan":
        return <code>{t.text}</code>;
      case "code":
        return (
          <pre>
            <code>{t.text}</code>
          </pre>
        );
      case "list":
        return t.ordered ? (
          <ol start={t.start || 1}>{inline(t.items)}</ol>
        ) : (
          <ul>{inline(t.items)}</ul>
        );
      case "list_item":
        return <li>{inline(t.tokens)}</li>;
      case "checkbox":
        return <input type="checkbox" disabled checked={t.checked} />;
      case "link":
        return safeUrl(t.href) ? (
          <a href={t.href} target="_blank" rel="noopener noreferrer">
            {inline(t.tokens)}
          </a>
        ) : (
          inline(t.tokens)
        );
      case "image":
        return safeUrl(t.href, true) ? (
          <img src={t.href} alt={t.text} loading="lazy" referrerPolicy="no-referrer" />
        ) : (
          t.text
        );
      case "table": {
        const cell = (c: Tokens.TableCell) => ({
          value: fill(c.text),
          body: inline(c.tokens),
          align: c.align,
        });
        return (
          <Grid key={t.raw} header={t.header.map(cell)} rows={t.rows.map((row) => row.map(cell))} />
        );
      }
      case "def":
      case "space":
        return null;
      default:
        return t.raw;
    }
  }
  return tokens.map((token, i) => <Fragment key={i}>{part(token as MarkedToken)}</Fragment>);
}

/** 不生成原始 HTML，只将令牌转换成 React 元素。 */
export function Markdown({ text, fill }: { text: string; fill: (text: string) => string }) {
  const tokens = useMemo(() => marked.lexer(text, { gfm: true }), [text]);
  return <div className="mdoc-text">{render(tokens, fill)}</div>;
}
type GridCell = {
  value: string;
  body: ReactNode;
  align: "left" | "right" | "center" | null | undefined;
};
function Grid({ header, rows }: { header: GridCell[]; rows: GridCell[][] }) {
  const [filter, search] = useState("");
  const [sort, order] = useState({ index: -1, direction: 1 });
  const [metric, plot] = useState<number>();
  const visible = rows.filter((row) =>
    row.some((cell) => cell.value.toLowerCase().includes(filter.trim().toLowerCase())),
  );
  if (sort.index >= 0)
    visible.sort((a, b) => {
      const left = a[sort.index]?.value ?? "",
        right = b[sort.index]?.value ?? "";
      return (
        sort.direction *
        ([left, right].every((n) => n.trim() && Number.isFinite(Number(n)))
          ? Number(left) - Number(right)
          : left.localeCompare(right, "zh-CN", { numeric: true }))
      );
    });
  const measures = header.flatMap((_, i) =>
    rows.some((row) => row[i]?.value.trim()) &&
    rows.every((row) => !row[i]?.value.trim() || Number.isFinite(Number(row[i]?.value)))
      ? [i]
      : [],
  );
  const column = metric ?? measures[0];
  const chart =
    column !== undefined && measures.includes(column)
      ? visible.flatMap((row, i) =>
          row[column]?.value.trim()
            ? [
                {
                  label: row[column === 0 ? 1 : 0]?.value || String(i + 1),
                  value: Number(row[column].value),
                },
              ]
            : [],
        )
      : [];
  const max = chart.reduce((n, item) => Math.max(n, Math.abs(item.value)), 0) || 1;
  return (
    <div className="mdoc-grid-data">
      <div className="mdoc-grid-controls">
        <input
          type="search"
          aria-label="筛选表格"
          placeholder="筛选表格"
          value={filter}
          onChange={(e) => search(e.target.value)}
        />
        <small>
          {visible.length} / {rows.length} 行
        </small>
        {!!measures.length && (
          <select
            aria-label="图表指标"
            value={column}
            onChange={(e) => plot(Number(e.target.value))}
          >
            <option value={-1}>隐藏图表</option>
            {measures.map((i) => (
              <option key={i} value={i}>
                条形图 · {header[i]?.value}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="mdoc-scroll">
        <table>
          <thead>
            <tr>
              {header.map((cell, i) => (
                <th
                  key={i}
                  style={{ textAlign: cell.align ?? "left" }}
                  aria-sort={
                    sort.index === i ? (sort.direction === 1 ? "ascending" : "descending") : "none"
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      order({ index: i, direction: sort.index === i ? -sort.direction : 1 })
                    }
                  >
                    {cell.body} {sort.index === i ? (sort.direction === 1 ? "↑" : "↓") : "↕"}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} style={{ textAlign: cell.align ?? "left" }}>
                    {cell.body}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && <small>没有匹配的记录</small>}
      {!!chart.length && (
        <figure aria-label={header[column!]?.value}>
          {chart.map(({ label, value }, i) => (
            <div key={i}>
              <span>{label}</span>
              <span>
                <i
                  style={{
                    width: (Math.abs(value) / max) * 100 + "%",
                    background: value < 0 ? "var(--mdoc-bad)" : "var(--mdoc-brand)",
                  }}
                />
              </span>
              <strong>{value}</strong>
            </div>
          ))}
        </figure>
      )}
    </div>
  );
}
