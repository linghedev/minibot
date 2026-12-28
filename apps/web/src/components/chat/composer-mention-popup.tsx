/** 提及选单按 textarea 内的文字定位。用同样的字体和换行规则测量光标，浮层随输入框和可见视口移动。 */
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

const TEXT_STYLES = [
  "direction",
  "font-family",
  "font-feature-settings",
  "font-kerning",
  "font-size",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-weight",
  "letter-spacing",
  "line-height",
  "overflow-wrap",
  "padding",
  "tab-size",
  "text-align",
  "text-indent",
  "text-transform",
  "word-break",
  "word-spacing",
];
const EDGE = 8;
const GAP = 6;

/** 光标与 `@` 同一行时按 `@` 横向对齐；换行后跟随光标。松开屏幕键盘或滚动时重新计算可用范围。 */
export function ComposerMentionPopup({
  area,
  start,
  caret,
  value,
  children,
}: {
  area: RefObject<HTMLTextAreaElement | null>;
  start: number;
  caret: number;
  value: string;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const input = area.current;
    const popup = host.current;
    if (!input || !popup) return;

    const mirror = document.createElement("div");
    mirror.setAttribute("aria-hidden", "true");
    mirror.className =
      "pointer-events-none invisible fixed top-0 left-0 box-border whitespace-pre-wrap";
    // 光标在最后一个换行符之后时，Range 仍需有一行可测。
    const content = document.createTextNode(`${value}\u200b`);
    mirror.append(content);
    document.body.append(mirror);
    const range = document.createRange();
    function at(offset: number) {
      range.setStart(content, Math.min(offset, value.length));
      range.collapse(true);
      return range.getBoundingClientRect();
    }

    const viewport = window.visualViewport;
    const position = () => {
      const style = getComputedStyle(input);
      for (const name of TEXT_STYLES) mirror.style.setProperty(name, style.getPropertyValue(name));
      mirror.style.width = `${input.clientWidth}px`;
      const bounds = input.getBoundingClientRect();
      const mirrorBounds = mirror.getBoundingClientRect();
      const cursor = at(caret);
      const trigger = at(start);
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const right = left + (viewport?.width ?? document.documentElement.clientWidth);
      const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
      const x =
        bounds.left +
        (cursor.top === trigger.top ? trigger.left : cursor.left) -
        mirrorBounds.left -
        input.scrollLeft;
      const y = bounds.top + cursor.top - mirrorBounds.top - input.scrollTop;
      const visibleTop = Math.min(bottom, Math.max(top, bounds.top));
      const visibleBottom = Math.max(visibleTop, Math.min(bottom, bounds.bottom));
      const lineTop = Math.min(visibleBottom, Math.max(visibleTop, y));
      const lineBottom = Math.min(visibleBottom, Math.max(lineTop, y + cursor.height));
      const above = lineTop - top - GAP - EDGE;
      const below = bottom - lineBottom - GAP - EDGE;
      const placeAbove = above >= 160 || above >= below;
      popup.toggleAttribute("data-above", placeAbove);
      popup.style.setProperty("--mention-room", `${Math.max(0, placeAbove ? above : below)}px`);
      popup.style.maxWidth = `${Math.max(0, right - left - 2 * EDGE)}px`;
      popup.style.left = `${Math.max(left + EDGE, Math.min(x - EDGE, right - EDGE - popup.offsetWidth))}px`;
      popup.style.top = `${placeAbove ? lineTop - GAP : lineBottom + GAP}px`;
    };

    let frame = 0;
    const schedule = (event?: Event) => {
      if (event?.target instanceof Node && popup.contains(event.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    position();
    const observer = new ResizeObserver(() => schedule());
    observer.observe(input);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
      mirror.remove();
    };
  }, [area, caret, start, value]);

  return createPortal(
    <div ref={host} className="fixed z-30 w-88 data-above:-translate-y-full">
      {children}
    </div>,
    area.current?.closest('[role="dialog"]') ?? document.body,
  );
}
