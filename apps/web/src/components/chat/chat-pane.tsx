/**
 * 对话的消息区和固定输入框。往上读时记住视口顶部那条消息，切回来、加载更早的消息、展开详情改变行宽时仍看同一处。
 * 贴底时跟随新消息，自己刚发消息也回到底部。成果「跳到消息」优先于记住的位置，定位后只去掉地址里的 message 参数。
 */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { EventLine } from "./parts.tsx";
import { ExpandedProvider } from "./session.tsx";
import { Button } from "#components/ui/button.tsx";
import { MESSAGE_PARAM, messageAnchor } from "#lib/paths.ts";
import { reportAtBottom, useAtBottom } from "#lib/chats/at-bottom.ts";
import type { ChatState, ReadingPosition } from "#lib/chats/session.ts";

/** 更早的消息。`loading` 是正在取，`error` 是上一次没取到的原因。 */
export type OlderMessages = {
  hasMore: boolean;
  loading: boolean;
  error?: string | undefined;
  onLoad: () => void;
  /** 有旧消息但未能同步时，重新读取当前对话，不重发成员的请求。 */
  resync?: { pending: boolean; retry: () => void } | undefined;
};

/** 窄屏详情抽屉盖住对话时仍然接收消息，但不能把新消息标成已读。 */
export const ChatCovered = createContext(false);

const LOAD_AT = 240;

function position(el: HTMLElement): ReadingPosition | undefined {
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) return undefined;
  const messages = el.querySelectorAll<HTMLElement>("[data-message]");
  // 消息按时间竖排，找第一条底边还在视口内的消息，避免每次滚动都读取整页的布局。
  const top = el.getBoundingClientRect().top;
  let lo = 0;
  let hi = messages.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (messages[mid]!.getBoundingClientRect().bottom < top) lo = mid + 1;
    else hi = mid;
  }
  const message = messages[lo];
  return message && { anchor: message.id, offset: message.getBoundingClientRect().top - top };
}

function restore(el: HTMLElement, saved: ReadingPosition | undefined) {
  if (!saved) {
    el.scrollTop = el.scrollHeight;
    return true;
  }
  const message = document.getElementById(saved.anchor);
  if (!message) return false;
  el.scrollTop +=
    message.getBoundingClientRect().top - el.getBoundingClientRect().top - saved.offset;
  return true;
}

/**
 * @param props.state 当前对话独有的草稿、阅读位置和展开记录
 * @param props.footer 输入框以及它上面的提示，固定在底部
 * @param props.older 有分页时给，翻到顶上时调 `onLoad`
 * @param props.firstId 当前最早一条消息的 id，用来区分翻页和新发的消息
 * @param props.ownId 当前成员自己最近一条消息的 id
 */
export function ChatPane({
  children,
  state,
  footer,
  older,
  firstId,
  ownId,
}: {
  children: ReactNode;
  state: ChatState;
  footer: ReactNode;
  older?: OlderMessages | undefined;
  firstId?: string | undefined;
  ownId?: string | undefined;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const covered = useContext(ChatCovered);
  const atBottom = useAtBottom(state.id);
  const [params] = useSearchParams();
  const { hash, state: locationState } = useLocation();
  const navigate = useNavigate();
  const focusId = params.get(MESSAGE_PARAM);
  const previous = useRef({ firstId, ownId });
  const restoring = useRef(true);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const prepended = firstId !== previous.current.firstId;
    if (!prepended && ownId !== previous.current.ownId) state.remember(undefined);
    previous.current = { firstId, ownId };

    const target = focusId ? { anchor: messageAnchor(focusId), offset: 0 } : state.position;
    if (focusId || restoring.current || prepended || !target) {
      const found = restore(el, target);
      // 消息缓存过期后可能只剩最新一页。等更早的页回来再定位，期间不把对话标成已读。
      restoring.current = !found && Boolean(older?.hasMore);
      if (!restoring.current) {
        if (!found && !focusId) {
          state.remember(undefined);
          restore(el, undefined);
        } else if (found) state.remember(position(el));
      }
    }
    reportAtBottom(!covered && !restoring.current && !state.position ? state.id : undefined);
  });
  useEffect(() => {
    if (restoring.current) {
      if (older && !older.loading && !older.error && !older.resync) older.onLoad();
      return;
    }
    if (!focusId) return;
    const message = document.getElementById(messageAnchor(focusId));
    // 靠近底部的消息滚不到视口顶部，用短暂的底色指明命中的是哪一条。
    if (message) {
      message.setAttribute("data-located", "");
      setTimeout(() => message.removeAttribute("data-located"), 2200);
    }
    const rest = new URLSearchParams(params);
    rest.delete(MESSAGE_PARAM);
    // 保留凭证卡片的锚点，让卡片继续处理焦点。
    void navigate({ search: rest.toString(), hash }, { replace: true, state: locationState });
  });

  useLayoutEffect(() => {
    const el = scroller.current;
    const content = el?.firstElementChild;
    if (!el || !content) return;
    const observer = new ResizeObserver(() => {
      if (!restoring.current) restore(el, state.position);
    });
    observer.observe(el);
    observer.observe(content);
    return () => {
      observer.disconnect();
      reportAtBottom(undefined);
    };
  }, [state]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el || restoring.current) return;
    state.remember(position(el));
    reportAtBottom(!covered && !state.position ? state.id : undefined);
    if (older?.hasMore && !older.loading && !older.error && !older.resync && el.scrollTop < LOAD_AT)
      older.onLoad();
  };
  return (
    // `data-drop-zone`：输入框把拖到这里的文件当附件，提示也盖在这一层上（composer.tsx）。
    <div data-drop-zone className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="pane-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [overflow-anchor:none]"
      >
        <div className="relative mx-auto max-w-content px-2 py-4">
          {older?.hasMore && (
            <div className="flex flex-col items-center gap-2 pb-5">
              {older.error && <EventLine>更早的消息没取到：{older.error}</EventLine>}
              {/* 按钮和「正在读取」放在同样高的一行里，换来换去时下面的内容不动。 */}
              <div className="flex h-8 items-center">
                {older.loading ? (
                  <EventLine>正在读取更早的消息</EventLine>
                ) : (
                  <Button
                    variant={older.error ? "outline" : "ghost"}
                    size="sm"
                    onClick={older.onLoad}
                  >
                    {older.error ? "重试" : "读取更早的消息"}
                  </Button>
                )}
              </div>
            </div>
          )}
          <ExpandedProvider value={state.expanded}>{children}</ExpandedProvider>
        </div>
      </div>
      <div className="px-4 pb-4">
        <div className="mx-auto max-w-content">
          {!atBottom && !covered && !focusId && state.position && (
            <Button
              variant="outline"
              size="sm"
              className="mb-1.5 ml-auto flex"
              onClick={() => {
                const el = scroller.current;
                if (el) el.scrollTop = el.scrollHeight;
              }}
            >
              回到最新
            </Button>
          )}
          {older?.resync && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-center gap-2 pb-2 text-body-sm text-attention"
            >
              消息同步失败，当前内容可能已过时。
              <Button
                size="sm"
                variant="outline"
                disabled={older.resync.pending}
                onClick={older.resync.retry}
              >
                {older.resync.pending ? "正在同步…" : "重新同步"}
              </Button>
            </div>
          )}
          {footer}
        </div>
      </div>
    </div>
  );
}
