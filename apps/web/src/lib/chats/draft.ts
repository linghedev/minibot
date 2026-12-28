/**
 * 一条对话尚未发送的内容。上传和发送由草稿持有，切走时输入框只取消订阅，切回来能看见最终结果。
 * 原文件只留到上传成功，图片预览留到移除或发送成功。退出登录、删除对话时由外框统一释放。
 */
import type { AppTarget, MessageReference, TaskDeviceTarget } from "@minibot/protocol/api";
import { ApiFailure, errorText } from "#lib/errors.ts";
import { randomId } from "#lib/id.ts";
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
  unconfirmed?: boolean | undefined;
  attempt?: { id: string; payload: string } | undefined;
  reference?: MessageReference | undefined;
  app?: { name: string; target: Exclude<AppTarget, "new"> } | undefined;
  action?: string | undefined;
  review?: boolean | undefined;
  autoMention?: string | undefined;
  deviceTargets?: TaskDeviceTarget[] | undefined;
};

/** 原文由服务端读取。发送结果不明确时，同一份正文、附件、引用和设备范围继续使用同一个请求 id。 */
export type Send = (
  text: string,
  attachments: string[],
  replyTo: string | undefined,
  clientMessageId: string,
  deviceTargets?: TaskDeviceTarget[],
  appTarget?: AppTarget,
) => Promise<unknown> | void;

/** 建一个只在当前页面内存里保存的草稿。设计稿可以传入几份示例附件。 */
export function createDraft(initial: readonly PendingAttachment[] = []) {
  let state: Snapshot = { value: "", attached: initial, notices: [], pending: false };
  const previous: Snapshot[] = [];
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
    // 预填指令时，原草稿里正在上传的附件继续接收进度，不能挪到新指令里。
    if ("key" in action) {
      const saved = previous.find((item) => item.attached.some((file) => file.key === action.key));
      if (saved) {
        saved.attached = reduceAttachments(saved.attached, action);
        return;
      }
    }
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

  function resume() {
    state = previous.pop() ?? { value: "", attached: [], notices: [], pending: false };
    revision++;
    update({});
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
    // 空数组明确限定在工作环境。只有恢复自动选择时才去掉范围。
    selectDevices(deviceTargets: TaskDeviceTarget[] | undefined) {
      if (state.pending) return;
      update({ deviceTargets });
    },
    selectApp(app?: Snapshot["app"]) {
      if (state.pending) return false;
      focus = true;
      update({ app });
      return true;
    },
    quote(reference?: MessageReference, mention = "") {
      focus = true;
      const autoMention =
        reference && (!state.value || state.value === state.autoMention) ? mention : undefined;
      const value = autoMention ?? (state.value === state.autoMention ? "" : state.value);
      if (value !== state.value) revision++;
      update({ reference, value, autoMention });
    },
    // 摘录作为可编辑的引用段落加入草稿，里面的 @ 名称不能改变群聊收件人。
    quoteWorkspace(reference: MessageReference, excerpt: string, group: boolean) {
      if (state.pending) return false;
      const text = excerpt.trim();
      const value = state.value === state.autoMention ? "" : state.value;
      const short =
        text.length > 1000 ? text.slice(0, 1000).replace(/[\uD800-\uDBFF]$/, "") + "…" : text;
      const snippet = (group ? short.replace(/(?<![A-Za-z0-9._-])@/gu, "＠") : short).replace(
        /^/gm,
        "> ",
      );
      const next = text ? (value ? value + "\n" : "") + snippet + "\n" : value;
      if (next !== state.value) revision++;
      focus = true;
      update({ app: undefined, reference, value: next, autoMention: undefined });
      return true;
    },
    // 预填内容由成员确认后发送，不能混入旧草稿的文字、附件或群聊提及。
    prepare(action: string, value: string, reference?: MessageReference, review = false) {
      if (state.pending) return false;
      if (
        state.value ||
        state.reference ||
        state.attached.length ||
        state.action ||
        state.deviceTargets ||
        state.app
      )
        previous.push(state);
      focus = true;
      revision++;
      state = { action, value, reference, review, pending: false, attached: [], notices: [] };
      update({});
      return true;
    },
    cancelAction() {
      if (state.pending || !state.action) return;
      for (const item of state.attached) release(item);
      focus = true;
      resume();
    },
    hasSaved: () => previous.length > 0,
    change(value: string) {
      revision++;
      update({ value, autoMention: undefined });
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
    async send(onSend: Send) {
      const text = state.value.trim();
      const sent = state.attached;
      if (state.pending || !canSend(text, sent)) return;
      const reference = state.reference;
      const version = revision;
      const ids = attachmentIds(sent);
      const { deviceTargets, app } = state;
      const payload = JSON.stringify([text, ids, reference?.id, deviceTargets, app?.target]);
      const attempt =
        state.attempt?.payload === payload ? state.attempt : { id: randomId(), payload };
      update({ pending: true, error: undefined, unconfirmed: undefined, attempt });
      try {
        await onSend(
          text,
          ids,
          reference?.id,
          attempt.id,
          deviceTargets,
          ...(app ? [app.target] : []),
        );
      } catch (error) {
        const rejected =
          error instanceof ApiFailure &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408;
        update({ pending: false, error: errorText(error), unconfirmed: !rejected });
        return;
      }
      // 等待响应时可能换了对话、继续输入或附了新文件，只移除这次发出去的内容。
      const keys = new Set(sent.map((item) => item.key));
      const attached = state.attached.filter((item) => {
        if (!keys.has(item.key)) return true;
        release(item);
        return false;
      });
      const sameText = version === revision;
      if (state.action && sameText && !attached.length && reference === state.reference) {
        resume();
        return;
      }
      update({
        pending: false,
        attempt: undefined,
        deviceTargets: undefined,
        app: undefined,
        attached,
        ...(reference && reference === state.reference && { reference: undefined }),
        ...(sameText && { value: "" }),
        ...(state.attached === sent && { notices: [] }),
      });
    },
    dispose() {
      for (const draft of [state, ...previous]) for (const item of draft.attached) release(item);
      previous.length = 0;
      state = { value: "", attached: [], notices: [], pending: false };
    },
  };
}

/** 输入框订阅的草稿，发送可以跨页面完成。 */
export type Draft = ReturnType<typeof createDraft>;
