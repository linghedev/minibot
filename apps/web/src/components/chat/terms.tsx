/** 释义放在正文外，保留原消息的复制、链接和 Markdown 行为。 */
import { matchingTerms, type Term } from "@minibot/protocol/api";
import { createContext, useContext } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";

/** 由登录后的外框提供，术语加载失败也能继续读消息。 */
export const ChatTerms = createContext<readonly Term[]>([]);

/** 同一条消息多次提到一个名称只显示一个入口。 */
export function MessageTerms({ text }: { text: string }) {
  const terms = matchingTerms(useContext(ChatTerms), text);
  if (!terms.length) return null;
  return (
    <div className="flex flex-wrap gap-2 text-label-md text-muted-foreground">
      术语
      {terms.map((t) => (
        <Popover key={t.id}>
          <PopoverTrigger className="cursor-pointer underline decoration-dotted underline-offset-4 hover:text-brand">
            {t.name}
          </PopoverTrigger>
          <PopoverContent className="w-72 max-w-[90vw] space-y-2 p-4 text-body-sm wrap-anywhere">
            <strong>{t.name}</strong>
            <p className="whitespace-pre-wrap">{t.definition}</p>
            {!!t.aliases.length && (
              <p className="text-muted-foreground">别名 · {t.aliases.join("、")}</p>
            )}
            {!!t.avoided.length && (
              <p className="text-destructive">不要使用 · {t.avoided.join("、")}</p>
            )}
          </PopoverContent>
        </Popover>
      ))}
    </div>
  );
}
