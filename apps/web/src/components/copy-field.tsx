/**
 * 可以一键复制的内容：设备操作参数、webhook 链接、配对码（DESIGN.md「可复制的内容」一条）。
 * 复制结果在按钮上原地显示两秒，不用 toast。
 */
import { useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { cn } from "#lib/utils.ts";

/** 非安全上下文没有剪贴板接口时使用临时文本框。调用方负责显示复制结果和失败。 */
export async function writeClipboard(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => true);
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  try {
    return document.execCommand("copy");
  } finally {
    area.remove();
  }
}

/**
 * 等宽显示一段文字，右边一个复制按钮。`multiline` 时按钮顶部对齐。`wrap` 让长内容换行，其余可以横向滚动，不截断。
 * `secret` 默认遮挡密钥，复制始终取原文。调用方用密钥作 React 的 `key`，更换时重置显示和复制状态。
 */
export function CopyField({
  value,
  label = "复制",
  multiline = false,
  wrap = false,
  secret = false,
  className,
}: {
  value: string;
  label?: string;
  multiline?: boolean;
  wrap?: boolean;
  secret?: boolean;
  className?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const masked = secret && !revealed;
  const failure = masked || wrap ? "复制失败" : "复制失败，请手动选中";
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const caption = state === "copied" ? "已复制" : state === "failed" ? failure : label;
  const copy = async () => {
    const ok = await writeClipboard(value).catch(() => false);
    setState(ok ? "copied" : "failed");
    setTimeout(() => setState("idle"), 2000);
  };
  return (
    <div
      className={cn(
        "flex gap-2 rounded-md bg-muted py-2 pr-2 pl-3",
        multiline ? "items-start" : "items-center",
        className,
      )}
    >
      <pre
        aria-hidden={masked}
        className={cn(
          "min-w-0 flex-1 overflow-x-auto py-1 font-mono text-mono-md",
          wrap && "wrap-anywhere whitespace-pre-wrap",
          masked && "select-none",
        )}
      >
        {masked ? "••••••••••••" : value}
      </pre>
      {secret && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={revealed ? "隐藏密钥" : "显示密钥"}
          aria-expanded={revealed}
          onClick={() => setRevealed(!revealed)}
        >
          {revealed ? "隐藏" : "显示"}
        </Button>
      )}
      <Button variant="outline" size="sm" onClick={copy} aria-label={caption} aria-live="polite">
        <Icon name={state === "copied" ? "check" : "copy"} />
        <span className={cn(wrap && state === "idle" && "max-md:sr-only")}>{caption}</span>
      </Button>
    </div>
  );
}
