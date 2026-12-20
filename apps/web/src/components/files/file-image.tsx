/**
 * server 上的一个文件按图片显示（DESIGN.md「正文里的图片」）：回复正文和 Markdown 文档里单独一行的 `![说明](/api/files/<id>?inline=1)`。
 * 最宽撑满所在的地方、最高 320px，按比例缩放；取不到（文件被删了、不是图片）时换成一行说明，不留破图。
 * 点图：给了 `onOpen` 时交给它（对话里打开占满窗口的预览），没给时在新标签页打开原图。
 */
import { useState } from "react";
import { fileUrl } from "#lib/files/files.ts";

/**
 * 一张图片。
 * @param props.alt 图片的说明，也用在取不到时的那行字和按钮的 `aria-label` 里
 * @param props.onOpen 点图时做什么；不给时点图在新标签页打开原图
 */
export function FileImage({
  fileId,
  alt,
  onOpen,
}: {
  fileId: string;
  alt: string;
  onOpen?: (() => void) | undefined;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="text-label-sm text-muted-foreground">{alt}：图片取不到</p>;
  const src = fileUrl(fileId, true);
  const image = (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className="max-h-80 max-w-full rounded-lg border bg-muted object-contain"
    />
  );
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`预览 ${alt}`}
      className="block max-w-full cursor-pointer"
    >
      {image}
    </button>
  ) : (
    <a
      href={src}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`在新标签页打开 ${alt}`}
      className="block w-fit max-w-full"
    >
      {image}
    </a>
  );
}
