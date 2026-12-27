/**
 * 设计稿里附件（D7）的一节：输入框里待发送的附件的各种状态（上传中、传完、没传上、超限的说明）、成员消息里的附件。
 * 上传是假的：进度每 120 毫秒走一截，文件名里有 fail 的传到一半失败；不连 server。
 */
import type { FileRef } from "@minibot/protocol/api";
import { MessageAttachments } from "#components/chat/attachments.tsx";
import { Composer } from "#components/chat/composer.tsx";
import { Bubble } from "#components/chat/parts.tsx";
import { Card, CardDescription, CardTitle } from "#components/ui/card.tsx";
import type { PendingAttachment, Uploader } from "#lib/chats/attachments.ts";

let fakeId = 0;

/** 假的上传：按大小走进度，文件名里有 fail 的走到一半失败。设计稿里的对话也用它。 */
export const designUpload: Uploader = (file, onProgress, signal) =>
  new Promise((resolve, reject) => {
    let progress = 0;
    const timer = setInterval(() => {
      progress += Math.max(4, 40 - file.size / 200_000);
      if (file.name.includes("fail") && progress > 50) {
        clearInterval(timer);
        return reject(new Error("连不上 server"));
      }
      if (progress < 100) return onProgress(progress);
      clearInterval(timer);
      resolve({ id: `f-${++fakeId}`, name: file.name, size: file.size, mime: file.type });
    }, 120);
    signal.addEventListener("abort", () => {
      clearInterval(timer);
      reject(new DOMException("已取消", "AbortError"));
    });
  });

const done = (key: string, name: string, size: number): PendingAttachment => ({
  key,
  name,
  size,
  state: "done",
  file: { id: key, name, size, mime: "text/plain" },
});

// 一张 1x1 的灰色 PNG，当图片附件的缩略图。
const THUMB =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8/+F9PQAI8wNPvd7POQAAAABJRU5ErkJggg==";

const SEVERAL: PendingAttachment[] = [
  done("p1", "nginx-error.log", 48 * 1024),
  { ...done("p2", "paste-1002.png", 230 * 1024), preview: THUMB },
  {
    key: "p3",
    name: "slow-query-2026-12-18.csv",
    size: 3_400_000,
    state: "uploading",
    progress: 42,
  },
  {
    key: "p4",
    name: "a-very-long-backup-script-name-for-db-01.sh",
    size: 2048,
    state: "failed",
    error: "连不上 server",
  },
];

const FILES: FileRef[] = [
  { id: "m1", name: "nginx-error.log", size: 48 * 1024, mime: "text/plain", preview: "text" },
  { id: "m2", name: "paste-1002.png", size: 230 * 1024, mime: "image/png", preview: "image" },
];

/** 设计稿首页里「附件」的那一节。 */
export function AttachmentsGallery() {
  return (
    <div className="grid gap-4">
      <Card>
        <CardTitle>输入框 · 没有附件</CardTitle>
        <CardDescription>
          点左边的按钮选文件（可以多选），把文件拖进下面这块，或者在输入框里粘贴图片。文件名里带
          fail 的会传到一半失败。
        </CardDescription>
        <div data-drop-zone className="relative rounded-xl p-2">
          <Composer placeholder="跟备份助手说点什么" upload={designUpload} onSend={() => {}} />
        </div>
      </Card>
      <Card>
        <CardTitle>输入框 · 几个附件</CardTitle>
        <CardDescription>
          传完的、图片、上传中、没传上。还有在传或没传上的，发送按钮是禁用态。
        </CardDescription>
        <Composer
          placeholder="备份助手还在做，可以接着补充"
          upload={designUpload}
          initial={SEVERAL}
          onSend={() => {}}
        />
      </Card>
      <Card>
        <CardTitle>消息里的附件</CardTitle>
        <CardDescription>在文字气泡上面，和气泡同一侧；只发了附件时没有气泡。</CardDescription>
        <div className="flex flex-col items-end gap-1.5">
          <MessageAttachments files={FILES} self />
          <Bubble self>看看这个日志里有什么报错</Bubble>
        </div>
        <div className="flex flex-col items-start gap-1.5">
          <MessageAttachments files={FILES.slice(0, 1)} self={false} />
        </div>
      </Card>
    </div>
  );
}
