/**
 * 文件卡片（DESIGN.md「文件卡片」）：成果和附件（D2、D7）共用，只认 `FileRef`，不知道它是成果还是附件。
 * 在对话里优先使用工作区，独立列表用预览弹窗。不能预览的直接下载，已删除的禁用。
 * 图片的缩略图用预览地址（server 只对 PNG、JPEG、GIF、WebP 给 `image`）。
 * 这里还导出文件列表也要用的两个零件：文件名（超长在中间省略、保留扩展名）和 32px 的方块。
 */
import type { FileRef } from "@minibot/protocol/api";
import { useState } from "react";
import { useWorkspaceOpen } from "#components/workspace/entry.tsx";
import { FilePreviewDialog } from "./file-preview.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { fileAction, fileUrl, formatFileSize, splitName } from "#lib/files/files.ts";
import { cn } from "#lib/utils.ts";

/** 文件名：超长时省略主体的末尾，扩展名总是看得见。 */
export function FileName({ name, className }: { name: string; className?: string | undefined }) {
  const { base, ext } = splitName(name);
  return (
    <span className={cn("flex min-w-0 text-label-lg", className)} title={name}>
      <span className="truncate">{base}</span>
      {ext && <span className="shrink-0">{ext}</span>}
    </span>
  );
}

/**
 * 32px 的方块：图片是缩略图，别的是 `file` 图标。
 * @param props.removed 文件已删除：图标换成更淡的颜色，不出缩略图
 * @param props.icon 总是显示图标（卡片上面已经有一块大的缩略图时）
 */
export function FileThumb({
  file,
  removed = false,
  icon = false,
}: {
  file: FileRef;
  removed?: boolean;
  icon?: boolean;
}) {
  const [failedId, setFailedId] = useState<string>();
  if (file.preview === "image" && !removed && !icon && failedId !== file.id)
    return (
      <img
        src={fileUrl(file.id, true)}
        alt=""
        loading="lazy"
        onError={() => setFailedId(file.id)}
        className="size-8 shrink-0 rounded-sm bg-muted object-cover"
      />
    );
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-sm bg-muted",
        removed ? "text-faint-foreground" : "text-muted-foreground",
      )}
    >
      <Icon name="file" />
    </span>
  );
}

/** 工作区接管可预览的文件，其他页面的 PDF 仍在新窗口打开。 */
export function useFileOpener(file: FileRef) {
  const [open, setOpen] = useState(false);
  const workspace = useWorkspaceOpen();
  return {
    /** 点文件后做什么；`preview` 时点击要调 `show`。 */
    action: workspace && file.preview ? "preview" : fileAction(file),
    show: () => (workspace ? workspace({ kind: "file", id: file.id }) : setOpen(true)),
    dialog: !workspace && <FilePreviewDialog file={file} open={open} onOpenChange={setOpen} />,
  };
}

/** 下载按钮：28px 的 `download` 图标按钮。 */
export function DownloadButton({ file }: { file: FileRef }) {
  return (
    <Button variant="ghost" size="icon-sm" asChild>
      <a href={fileUrl(file.id)} download={file.name} aria-label={`下载 ${file.name}`}>
        <Icon name="download" />
      </a>
    </Button>
  );
}

/**
 * 一张文件卡片。
 * @param props.note 一句说明（只有成果有），写在大小后面
 * @param props.removed 文件已删除：只留文件名，写明「文件已删除」，不能下载和预览
 */
export function FileCard({
  file,
  note,
  removed = false,
  className,
}: {
  file: FileRef;
  note?: string | undefined;
  removed?: boolean | undefined;
  className?: string;
}) {
  const opener = useFileOpener(file);
  const [failedId, setFailedId] = useState<string>();
  const image = file.preview === "image" && !removed && failedId !== file.id;
  const detail = removed
    ? "文件已删除"
    : [formatFileSize(file.size), note].filter(Boolean).join(" · ");
  const body = (
    <>
      <FileThumb file={file} removed={removed} icon />
      <span className="flex min-w-0 flex-1 flex-col">
        <FileName name={file.name} className={removed ? "text-faint-foreground" : undefined} />
        <span className="truncate text-label-sm text-muted-foreground">{detail}</span>
      </span>
    </>
  );
  const main = "flex min-w-0 flex-1 items-center gap-3 self-stretch pl-3 text-left";
  return (
    <div
      className={cn(
        "w-full max-w-90 overflow-hidden rounded-lg border bg-card text-card-foreground",
        className,
      )}
    >
      {image && (
        <button
          type="button"
          onClick={opener.show}
          aria-label={`预览 ${file.name}`}
          className="block w-full cursor-pointer bg-muted"
        >
          <img
            src={fileUrl(file.id, true)}
            alt={file.name}
            loading="lazy"
            onError={() => setFailedId(file.id)}
            className="mx-auto max-h-60 object-contain"
          />
        </button>
      )}
      <div className={cn("flex h-14 items-center gap-1 pr-2", !removed && "hover:bg-accent")}>
        {removed ? (
          <div className={main}>{body}</div>
        ) : opener.action === "preview" ? (
          <button type="button" onClick={opener.show} className={cn(main, "cursor-pointer")}>
            {body}
          </button>
        ) : opener.action === "pdf" ? (
          <a
            href={fileUrl(file.id, true)}
            target="_blank"
            rel="noopener noreferrer"
            className={main}
          >
            {body}
          </a>
        ) : (
          <a href={fileUrl(file.id)} download={file.name} className={main}>
            {body}
          </a>
        )}
        {!removed && <DownloadButton file={file} />}
      </div>
      {!removed && opener.action === "preview" && opener.dialog}
    </div>
  );
}
