/**
 * 一条对话尚未发送的内容。上传和发送由草稿持有，切走时输入框只取消订阅，切回来能看见最终结果。
 * 原文件只留到上传成功，图片预览留到移除或发送成功。退出登录、删除对话时由外框统一释放。
 */
import { errorText } from "#lib/errors.ts";
import {
  admit,
  attachmentIds,
  canSend,
  type AttachmentAction,
  type PendingAttachment,
  reduceAttachments,
  type Uploader,
} from "./attachments.ts";

type Snapshot = {
  value: string;
  attached: readonly PendingAttachment[];
  notices: string[];
  pending: boolean;
  error?: string | undefined;
};

type Send = (text: string, attachments: string[]) => Promise<unknown> | void;

/** 建一个只在当前页面内存里保存的草稿。设计稿可以传入几份示例附件。 */
export function createDraft(initial: readonly PendingAttachment[] = []) {
  let state: Snapshot = { value: "", attached: initial, notices: [], pending: false };
  let focus = false;
  let nextKey = 0;
  let revision = 0;
  const listeners = new Set<() => void>();
  const sources = new Map<string, { file: File; abort: AbortController }>();

  function update(changes: Partial<Snapshot>) {
    state = { ...state, ...changes };
    for (const listener of listeners) listener();
  }

  function dispatch(action: AttachmentAction) {
    update({ attached: reduceAttachments(state.attached, action) });
  }

  async function start(key: string, file: File, upload: Uploader) {
    const abort = new AbortController();
    sources.set(key, { file, abort });
    const progress = (percent: number) => {
      if (!abort.signal.aborted) dispatch({ type: "progress", key, progress: percent });
    };
    try {
      const ref = await upload(file, progress, abort.signal);
      if (abort.signal.aborted) return;
      sources.delete(key);
      dispatch({ type: "done", key, file: ref });
    } catch (failure) {
      if (!abort.signal.aborted) dispatch({ type: "failed", key, error: errorText(failure) });
    }
  }

  function release(item: PendingAttachment) {
    sources.get(item.key)?.abort.abort();
    sources.delete(item.key);
    if (item.preview) URL.revokeObjectURL(item.preview);
  }

  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    takeFocus() {
      const requested = focus;
      focus = false;
      return requested;
    },
    requestFocus() {
      focus = true;
      update({});
    },
    change(value: string) {
      revision++;
      update({ value });
    },
    attach(files: readonly File[], upload: Uploader) {
      const { accepted, notices } = admit(state.attached.length, files);
      const items = accepted.map((file) => ({
        key: `a${++nextKey}`,
        name: file.name,
        size: file.size,
        ...(file.type.startsWith("image/") && { preview: URL.createObjectURL(file) }),
      }));
      update({ attached: reduceAttachments(state.attached, { type: "add", items }), notices });
      items.forEach((item, i) => void start(item.key, accepted[i]!, upload));
    },
    remove(item: PendingAttachment) {
      release(item);
      dispatch({ type: "remove", key: item.key });
    },
    retry(item: PendingAttachment, upload: Uploader) {
      const source = sources.get(item.key);
      if (!source || item.state !== "failed") return;
      dispatch({ type: "retry", key: item.key });
      void start(item.key, source.file, upload);
    },
    // 快捷提问和手写消息共用发送锁。快捷提问不带上草稿里的附件，也不清草稿。
    async send(onSend: Send, suggestion?: string) {
      const text = suggestion ?? state.value.trim();
      const sent = suggestion === undefined ? state.attached : [];
      if (state.pending || !canSend(text, sent)) return;
      const version = revision;
      update({ pending: true, error: undefined });
      try {
        await onSend(text, attachmentIds(sent));
      } catch (error) {
        update({ pending: false, error: errorText(error) });
        return;
      }
      // 等待响应时可能换了对话、继续输入或附了新文件，只移除这次发出去的内容。
      const keys = new Set(sent.map((item) => item.key));
      const attached = state.attached.filter((item) => {
        if (!keys.has(item.key)) return true;
        release(item);
        return false;
      });
      update({
        pending: false,
        attached,
        ...(suggestion === undefined && version === revision && { value: "" }),
        ...(suggestion === undefined && state.attached === sent && { notices: [] }),
      });
    },
    dispose() {
      for (const item of state.attached) release(item);
      state = { value: "", attached: [], notices: [], pending: false };
    },
  };
}

/** 输入框订阅的草稿，发送可以跨页面完成。 */
export type Draft = ReturnType<typeof createDraft>;
