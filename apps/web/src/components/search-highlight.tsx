/** 结果片段和文件源码用 mark。已有排版的原文用浏览器文字范围，避免改写 React 管理的节点。 */
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/** 只定位第一次命中，文件里的换行和缩进保留。 */
export function Match({ text, q, locate = false }: { text: string; q: string; locate?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (locate) ref.current?.scrollIntoView({ block: "center" });
  }, [locate]);
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark ref={ref} className="rounded-sm bg-brand-container font-medium text-brand">
        {text.slice(at, at + q.length)}
      </mark>
      {text.slice(at + q.length)}
    </>
  );
}

/** 原文可能在路由切换后异步渲染。命中后停止观察，离开页面时移除高亮。 */
export function useSearchHighlight() {
  const { state } = useLocation();
  const q: unknown = state?.highlight;
  const id: unknown = state?.anchor;
  useEffect(() => {
    if (typeof q !== "string" || !q || !CSS.highlights) return;
    const root = document.querySelector("main") ?? document.body;
    const observer = new MutationObserver(find);
    function find() {
      const container =
        typeof id === "string"
          ? document.getElementById(id)
          : root.querySelector("[data-search-source]");
      if (!container) return;
      const nodes = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const term = String(q).toLowerCase();
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        const at = node.nodeValue?.toLowerCase().indexOf(term) ?? -1;
        if (at < 0) continue;
        const range = new Range();
        range.setStart(node, at);
        range.setEnd(node, at + term.length);
        CSS.highlights.set("search-hit", new Highlight(range));
        observer.disconnect();
        const parent = node.parentElement;
        if (parent) {
          parent.scrollIntoView({ block: "center" });
          const box = range.getBoundingClientRect();
          if (box.top < 0 || box.bottom > window.innerHeight) {
            for (let el: HTMLElement | null = parent; el; el = el.parentElement) {
              if (
                el.scrollHeight > el.clientHeight &&
                /auto|scroll/.test(getComputedStyle(el).overflowY)
              ) {
                el.scrollTop += box.top - el.getBoundingClientRect().top - el.clientHeight / 2;
                break;
              }
            }
          }
        }
        break;
      }
    }
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    find();
    return () => {
      observer.disconnect();
      CSS.highlights.delete("search-hit");
    };
  }, [q, id]);
}
