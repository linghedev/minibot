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
  const location = useLocation();
  useEffect(() => {
    const q: unknown = location.state?.highlight;
    const id: unknown = location.state?.anchor;
    if (typeof q !== "string" || !q || !CSS.highlights) return;
    const root = document.querySelector("main") ?? document.body;
    const observer = new MutationObserver(find);
    // 原文可能已被修改或移除，不能让每一条流式增量都触发遍历。
    const timeout = window.setTimeout(() => observer.disconnect(), 15_000);
    function find() {
      const container =
        typeof id === "string"
          ? document.getElementById(id)
          : root.querySelector("[data-search-source]");
      if (!container) return;
      const nodes = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const term = String(q).toLowerCase();
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        // 引用可能与正文命中同一个词，定位时只认本条消息自己的气泡。
        if (typeof id === "string" && !node.parentElement?.closest("[data-bubble]")) continue;
        const at = node.nodeValue?.toLowerCase().indexOf(term) ?? -1;
        if (at < 0 || at + term.length > (node.nodeValue?.length ?? 0)) continue;
        const range = new Range();
        range.setStart(node, at);
        range.setEnd(node, at + term.length);
        CSS.highlights.set("search-hit", new Highlight(range));
        observer.disconnect();
        window.clearTimeout(timeout);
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
      window.clearTimeout(timeout);
      observer.disconnect();
      CSS.highlights.delete("search-hit");
    };
  }, [location]);
}
