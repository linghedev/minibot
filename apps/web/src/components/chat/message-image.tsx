/**
 * 回复正文里的图片（DESIGN.md「正文里的图片」）：Bot 交付了一张图片、又把 `![说明](/api/files/<文件 id>?inline=1)` 单独一行写进正文时，
 * 图片显示在正文的这个位置，不放在气泡里，和气泡同一侧。
 * 这条回复里有交付它的成果时，点图打开和文件卡片同一种预览，成果被删后只留一行「图片已删除」；
 * 引用的是别处的文件时，点图在新标签页打开原图。
 */
import { useWorkspaceOpen } from "#components/workspace/entry.tsx";
import { useState } from "react";
import { FileImage } from "#components/files/file-image.tsx";
import { FilePreviewDialog } from "#components/files/file-preview.tsx";
import type { DeliverablePart } from "#lib/chats/deliverables.ts";
import { cn } from "#lib/utils.ts";

/**
 * 正文里的一张图片。
 * @param props.alt 正文里写的说明；没写时用文件名
 * @param props.self 是不是当前成员自己的消息（靠右）
 * @param props.deliverable 这条回复里交付这个文件的成果；引用的是别处的文件时不传
 */
export function MessageImage({
  fileId,
  alt,
  self,
  deliverable,
}: {
  fileId: string;
  alt: string;
  self: boolean;
  deliverable?: DeliverablePart | undefined;
}) {
  const [open, setOpen] = useState(false);
  const workspace = useWorkspaceOpen();
  const label = alt || deliverable?.file.name || "图片";
  if (deliverable?.removed)
    return (
      <p className={cn("text-label-sm text-muted-foreground", self && "self-end")}>
        {label}：图片已删除
      </p>
    );
  return (
    <div className={cn("w-full max-w-120", self && "flex justify-end self-end")}>
      <FileImage
        fileId={fileId}
        alt={label}
        onOpen={
          deliverable
            ? () => (workspace ? workspace({ kind: "file", id: fileId }) : setOpen(true))
            : undefined
        }
      />
      {deliverable && !workspace && (
        <FilePreviewDialog file={deliverable.file} open={open} onOpenChange={setOpen} />
      )}
    </div>
  );
}
