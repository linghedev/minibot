/**
 * 文件的预览（DESIGN.md「预览弹窗」）：成果和附件（D2、D7）共用，只认 `FileRef`。
 * 工作区和独立弹窗共用内容区，顶部操作由各自的容器提供。
 * 文字和 Markdown 要先取到文件的内容（只在打开时取），图片直接用预览地址；
 * HTML 同样按纯文本取回，放进允许脚本、但和本站不同源的沙箱 iframe 里渲染（`HTML_PREVIEW_SANDBOX`）：页面能交互，不把文件内容当页面插进本站。
 * 工作区内的 PDF 交给浏览器阅读器，其余不能预览的文件由调用方直接下载。
 *
 * 取内容的不在这里：预览可能开在对话、成果列表等很深的地方，所以由外层用 `FileTextProvider` 放进来一个函数，
 * 它给出取内容的元素，取到后交给 `FileTextView` 显示。正式页面放的那个向 server 取（`pages/shell.tsx`），设计稿放的那个给假内容。
 */
import type { FileRef } from "@minibot/protocol/api";
import { createContext, type ReactNode, useContext, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Loading } from "#components/layout/layout.tsx";
import { Markdown } from "#components/markdown.tsx";
import { Button } from "#components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "#components/ui/dialog.tsx";
import { fileUrl, formatFileSize, HTML_PREVIEW_SANDBOX } from "#lib/files/files.ts";

/**
 * 按文字预览时的内容区：还没取到时是加载中，没取到时是原因和「重试」，取到了按 `file.preview` 显示。
 * @param props.text 文件的内容；还没取到时不传
 * @param props.error 没取到的原因；还在取时不传
 * @param props.onRetry 点了「重试」
 */
export function FileTextView({
  file,
  text,
  error,
  onRetry,
}: {
  file: FileRef;
  text?: string | undefined;
  error?: string | undefined;
  onRetry?: (() => void) | undefined;
}) {
  if (text === undefined)
    return error !== undefined ? (
      <div className="flex flex-col items-center gap-3 py-10 text-body-sm text-muted-foreground">
        <p role="alert">没有取到内容：{error}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
      </div>
    ) : (
      <Loading />
    );
  if (file.preview === "markdown")
    return (
      <div className="mx-auto w-full max-w-content px-4 py-6 md:px-6">
        <Markdown text={text} />
      </div>
    );
  if (file.preview === "html")
    return text ? (
      // 脚本能运行，但不给同源权限：文件里的代码碰不到本站的页面和登录态，取舍见 `HTML_PREVIEW_SANDBOX`。
      <iframe
        title={file.name}
        sandbox={HTML_PREVIEW_SANDBOX}
        referrerPolicy="no-referrer"
        srcDoc={text}
        className="size-full border-0 bg-white"
      />
    ) : (
      <p className="px-4 py-6 text-body-sm text-muted-foreground md:px-6">（空文件）</p>
    );
  return (
    <div className="mx-auto w-full max-w-content px-4 py-6 md:px-6">
      <pre className="rounded-lg bg-muted px-3.5 py-2.5 font-mono text-mono-sm break-words whitespace-pre-wrap">
        {text || "（空文件）"}
      </pre>
    </div>
  );
}

/**
 * 预览里怎么显示文字内容：收到要预览的文件，返回一个元素，这个元素自己取内容，再交给 `FileTextView`。只在预览打开时调用。
 */
type FileTextSource = (file: FileRef) => ReactNode;

// 外层没有放取内容的方法时，内容区一直是加载中。
const FileText = createContext<FileTextSource>((file) => <FileTextView file={file} />);

/** 设定它下面打开的预览怎么取文字内容。 */
export const FileTextProvider = FileText.Provider;

function ImagePreview({ file }: { file: FileRef }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <div className="flex flex-col items-center gap-3 text-body-sm text-muted-foreground">
      <p role="alert">图片加载失败</p>
      <Button variant="outline" size="sm" onClick={() => setFailed(false)}>
        重试
      </Button>
    </div>
  ) : (
    <img
      src={fileUrl(file.id, true)}
      alt={file.name}
      onError={() => setFailed(true)}
      className="max-h-full max-w-full object-contain"
    />
  );
}

/** 同一份成果只在打开期间显示。HTML 始终隔离运行，PDF 保留浏览器自己的阅读控件。 */
export function FilePreviewBody({ file }: { file: FileRef }) {
  const renderText = useContext(FileText);
  const html = file.preview === "html";
  if (file.preview === "pdf")
    return (
      <object
        type="application/pdf"
        className="min-h-0 w-full flex-1 border-0"
        aria-label={file.name}
        data={fileUrl(file.id, true)}
      >
        <p className="p-5 text-body-sm text-muted-foreground">
          当前浏览器无法预览 PDF，请单独打开或下载。
        </p>
      </object>
    );
  return (
    <div className={html ? "min-h-0 flex-1" : "min-h-0 flex-1 overflow-auto"}>
      {file.preview === "image" ? (
        <div className="flex h-full items-center justify-center p-4 md:p-6">
          <ImagePreview key={file.id} file={file} />
        </div>
      ) : (
        renderText(file)
      )}
    </div>
  );
}

/**
 * 预览。`file.preview` 为 `pdf` 或没有值时不该打开它（调用方直接打开或下载）。
 * @param props.open 是否打开；关闭时不取内容
 */
export function FilePreviewDialog({
  file,
  open,
  onOpenChange,
}: {
  file: FileRef;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // 全屏预览不做 `index.css` 里的 surface-enter 淡入：从透明淡入会让底下的整页先闪一下。
        style={{ translate: "none", transform: "none", animation: "none" }}
        className="fixed inset-0 top-0 left-0 flex h-dvh w-full max-w-none grid-cols-none flex-col gap-0 rounded-none border-0 bg-background p-0 shadow-none"
      >
        <div className="flex min-h-14 shrink-0 items-center gap-3 border-b px-4 py-2 md:px-6">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate">{file.name}</DialogTitle>
            <DialogDescription className="text-label-sm">
              {formatFileSize(file.size)}
            </DialogDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <a href={fileUrl(file.id)} download={file.name}>
              <Icon name="download" />
              下载
            </a>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="关闭"
            onClick={() => onOpenChange(false)}
          >
            <Icon name="close" />
          </Button>
        </div>
        {open && <FilePreviewBody file={file} />}
      </DialogContent>
    </Dialog>
  );
}
