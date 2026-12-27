/**
 * 拼接 className 的工具（shadcn/ui 的 `cn`）。
 * tailwind-merge 默认不认识 index.css 里自定义的字号 token，会把 `text-body-md` 当成颜色，
 * 和 `text-muted-foreground` 互相覆盖，所以这里把字号 token 登记给它。
 */
import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        "display",
        "headline-lg",
        "headline-md",
        "headline-sm",
        "title",
        "avatar",
        "body-lg",
        "body-md",
        "body-sm",
        "label-lg",
        "label-md",
        "label-sm",
        "mono-md",
        "mono-sm",
      ],
    },
  },
});

/**
 * 合并 className：后面的类覆盖前面同一类的（`px-2` 和 `px-4` 只留后者），字号和颜色互不影响。
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
