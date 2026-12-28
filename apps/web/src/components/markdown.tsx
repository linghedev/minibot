/**
 * 显示 Markdown：团队记忆整篇显示；对话里由 `chat/conversation.tsx` 拆成块，一块一个气泡。
 * 解析在 `lib/text/markdown.ts`。`@名称` 只有是已知的 Bot 或成员时才高亮。
 * 单独一行的图片只显示 server 上的文件（`fileIdOfImageSrc`），点了在新标签页打开；别的地址按原文显示，不去加载。
 */
import { fileIdOfImageSrc } from "@minibot/protocol";
import { Fragment } from "react";
import { FileImage } from "#components/files/file-image.tsx";
import { type Block, type ListItem, parseBlocks, parseInline } from "#lib/text/markdown.ts";
import { cn } from "#lib/utils.ts";

/** 一行文字里的加粗、行内代码和 @提及。`onPrimary` 表示在自己发出的气泡里，提及额外加下划线。 */
export function InlineText({
  text,
  mentions,
  onPrimary = false,
}: {
  text: string;
  mentions?: ReadonlySet<string> | undefined;
  onPrimary?: boolean | undefined;
}) {
  // 一段文字里的片段顺序固定，可以用下标当 key。
  return parseInline(text).map((piece, i) => {
    // 加粗里还可能有行内代码和提及，再拆一次；拆出来的文字比原来短，不会无限递归。
    if (piece.kind === "bold")
      return (
        <strong key={i} className="font-semibold">
          <InlineText text={piece.text} mentions={mentions} onPrimary={onPrimary} />
        </strong>
      );
    if (piece.kind === "source")
      return (
        <a key={i} href={piece.href} className="text-brand hover:underline">
          {piece.text}
        </a>
      );
    if (piece.kind === "code")
      return (
        <code key={i} className="rounded-sm bg-current/5 px-1 py-0.5 font-mono text-mono-md">
          {piece.text}
        </code>
      );
    if (piece.kind === "mention" && mentions?.has(piece.name))
      return (
        <span
          key={i}
          className={cn(
            "font-medium",
            onPrimary ? "text-brand-on-primary underline underline-offset-2" : "text-brand",
          )}
        >
          @{piece.name}
        </span>
      );
    return <Fragment key={i}>{piece.kind === "mention" ? `@${piece.name}` : piece.text}</Fragment>;
  });
}

// 列表项下面的一层子列表。
function SubList({
  sub,
  mentions,
  onPrimary,
}: {
  sub: NonNullable<ListItem["sub"]>;
  mentions?: ReadonlySet<string> | undefined;
  onPrimary?: boolean | undefined;
}) {
  const Tag = sub.ordered ? "ol" : "ul";
  return (
    <Tag className={cn("mt-0.5 space-y-0.5 pl-5", sub.ordered ? "list-decimal" : "list-disc")}>
      {sub.items.map((text, i) => (
        <li key={i} className="whitespace-pre-wrap">
          <InlineText text={text} mentions={mentions} onPrimary={onPrimary} />
        </li>
      ))}
    </Tag>
  );
}

const headingTags = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
const headingSizes = ["text-headline-lg", "text-headline-md", "text-headline-sm"];

/** 显示一个块。 */
export function MarkdownBlock({
  block,
  mentions,
  onPrimary,
}: {
  block: Block;
  mentions?: ReadonlySet<string>;
  onPrimary?: boolean;
}) {
  const inline = (text: string) => (
    <InlineText text={text} mentions={mentions} onPrimary={onPrimary} />
  );
  switch (block.kind) {
    case "heading": {
      const Heading = headingTags[block.level - 1]!;
      return (
        <Heading className={headingSizes[block.level - 1] ?? "text-body-md font-semibold"}>
          {inline(block.text)}
        </Heading>
      );
    }
    case "paragraph":
      return <p className="text-pretty whitespace-pre-wrap">{inline(block.text)}</p>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          start={block.ordered ? block.start : undefined}
          className={cn("space-y-0.5 pl-5", block.ordered ? "list-decimal" : "list-disc")}
        >
          {block.items.map((item, i) => (
            <li key={i}>
              <span className="whitespace-pre-wrap">{inline(item.text)}</span>
              {item.sub && <SubList sub={item.sub} mentions={mentions} onPrimary={onPrimary} />}
            </li>
          ))}
        </List>
      );
    }
    case "code":
      return (
        <pre className="overflow-x-auto rounded-md border bg-card px-3 py-2 font-mono text-mono-md text-card-foreground">
          {block.text}
        </pre>
      );
    case "table":
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-body-md">
            <thead>
              <tr>
                {block.head.map((cell, i) => (
                  <th key={i} className="px-2 py-1.5 text-left font-semibold first:pl-0 last:pr-0">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r} className="border-t border-current/10">
                  {row.map((cell, c) => (
                    <td key={c} className="px-2 py-1.5 tabular-nums first:pl-0 last:pr-0">
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "image": {
      const fileId = fileIdOfImageSrc(block.src);
      return fileId ? (
        <FileImage fileId={fileId} alt={block.alt || "图片"} />
      ) : (
        <p className="whitespace-pre-wrap">{`![${block.alt}](${block.src})`}</p>
      );
    }
  }
}

/** 整篇显示，块与块之间空一行。 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    // 长路径、长链接这类没有空格的串在哪里都可以断开，不撑出气泡（`break-words` 在 flex 里不起作用）。
    <div className={cn("space-y-3 text-body-md wrap-anywhere", className)}>
      {parseBlocks(text).map((block, i) => (
        <MarkdownBlock key={i} block={block} />
      ))}
    </div>
  );
}
