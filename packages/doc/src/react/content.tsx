/**
 * 用 marked 识别 Markdown，只渲染明确支持的语义。HTML 原样显示，链接和图片不接受脚本地址。
 * 数据插值发生在文本分词之后，记录值不能变成新的标记。
 */
import { marked, type MarkedToken, type Token } from "marked";
import { Fragment, type ReactNode, useMemo } from "react";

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
      case "table":
        return (
          <div className="mdoc-scroll">
            <table>
              <thead>
                <tr>
                  {t.header.map((cell, i) => (
                    <th key={i} style={{ textAlign: cell.align ?? "left" }}>
                      {inline(cell.tokens)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((cells, i) => (
                  <tr key={i}>
                    {cells.map((cell, j) => (
                      <td key={j} style={{ textAlign: cell.align ?? "left" }}>
                        {inline(cell.tokens)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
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
