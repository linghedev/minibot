/**
 * 每个沙箱窗口只接受一次握手，给这个应用和当前代码的请求创建独立端口。
 * 主站负责加登录信息、限定目标和校验数据，应用无法指定其他项目或访问主站 DOM。
 */
import {
  appRequestSchema,
  appSelectionSchema,
  type AppSelection,
  type HostedApp,
  type ApiBody,
  type ApiResponse,
} from "@minibot/protocol/api";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { cn } from "#lib/utils.ts";

/** 页面按指定模式和版本读取沙箱内容。收到的元素信息只放入草稿。 */
export type FrameProps = {
  app: HostedApp;
  version: number;
  preview: boolean;
  onSelect?: ((selection: AppSelection) => boolean) | undefined;
};
type Loaded = FrameProps & {
  html: string;
  request: (
    body: ApiBody<"POST /api/apps/:id/request">,
    signal: AbortSignal,
  ) => Promise<ApiResponse<"POST /api/apps/:id/request">>;
};

/** 外层按应用、版本和预览模式重建。切换窗口宽度保留页面填写的内容。 */
export function AppFrame({ app, version, preview, onSelect, html, request }: Loaded) {
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null);
  const port = useRef<MessagePort | undefined>(undefined);
  const [compact, setCompact] = useState(false);
  const [reload, setReload] = useState(0);
  const [ready, setReady] = useState(false);
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState("");
  function inspect(enabled: boolean) {
    setPicking(enabled);
    setProblem("");
    port.current?.postMessage({ type: "inspect", enabled }, []);
  }
  const message = useEffectEvent(
    async (channel: MessagePort, data: unknown, signal: AbortSignal) => {
      if (!data || typeof data !== "object" || signal.aborted) return;
      if ("type" in data) {
        if (!picking || !onSelect) return;
        if (data.type === "selected" && "selection" in data) {
          setPicking(false);
          const parsed = appSelectionSchema.safeParse(data.selection);
          if (!parsed.success) setProblem("没能识别这个元素，请换一个位置。");
          else if (!onSelect(parsed.data)) setProblem("上一条消息还在发送，稍后再选。");
        } else if (data.type === "cancel") setPicking(false);
        return;
      }
      if (!("id" in data) || !Number.isSafeInteger(data.id) || !("payload" in data)) return;
      const id = data.id;
      const checked = appRequestSchema.safeParse({ version, request: data.payload });
      if (!checked.success) {
        channel.postMessage({ id, error: "应用请求格式不正确" }, []);
        return;
      }
      try {
        const response = await request(checked.data, signal);
        if (!signal.aborted) channel.postMessage({ id, response }, []);
      } catch {
        if (!signal.aborted) channel.postMessage({ id, error: "无法访问应用，请重新打开" }, []);
      }
    },
  );
  useLayoutEffect(() => {
    if (!frame) return;
    const cancel = new AbortController();
    const current = frame.contentWindow;
    const timer = window.setTimeout(() => setProblem("应用未能加载，请刷新试试。"), 10000);
    function connect(event: MessageEvent) {
      if (
        !current ||
        event.source !== current ||
        event.origin !== "null" ||
        event.data !== "minibot-frame" ||
        event.ports.length !== 1 ||
        port.current
      )
        return;
      const channel = event.ports[0]!;
      port.current = channel;
      channel.addEventListener(
        "message",
        ({ data }) => void message(channel, data, cancel.signal),
        { signal: cancel.signal },
      );
      channel.start();
      window.clearTimeout(timer);
      setReady(true);
      setProblem("");
    }
    window.addEventListener("message", connect);
    return () => {
      window.removeEventListener("message", connect);
      window.clearTimeout(timer);
      cancel.abort();
      port.current?.close();
      port.current = undefined;
    };
  }, [frame]);
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b bg-card px-3 py-2">
        {app.canManage && onSelect && (
          <Button
            size="sm"
            variant={picking ? "default" : "outline"}
            aria-pressed={picking}
            disabled={!ready}
            className="max-md:h-10"
            onClick={() => inspect(!picking)}
          >
            <Icon name="edit" />
            {picking ? "取消点选" : "点选修改"}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto max-md:hidden"
          onClick={() => setCompact(!compact)}
          aria-pressed={compact}
        >
          {compact ? "恢复宽屏" : "窄屏"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="max-md:ml-auto max-md:h-10"
          onClick={() => {
            setReady(false);
            setProblem("");
            setPicking(false);
            setReload((n) => n + 1);
          }}
        >
          刷新
        </Button>
        <Button variant="ghost" size="sm" className="max-md:h-10" asChild>
          <a target="_blank" rel="noopener noreferrer" href={preview ? app.previewUrl : app.url}>
            单独打开
          </a>
        </Button>
      </div>
      <div
        className={cn("relative flex min-h-0 flex-1 justify-center bg-muted", compact && "md:p-3")}
      >
        {!ready && !problem && (
          <span role="status" className="absolute top-1/2 text-body-sm text-muted-foreground">
            正在打开应用
          </span>
        )}
        <iframe
          key={reload}
          sandbox="allow-scripts allow-forms"
          ref={setFrame}
          title={app.name + (preview ? "草稿预览" : "正式应用")}
          srcDoc={html}
          referrerPolicy="no-referrer"
          className={cn(
            "h-full w-full border-0 bg-card",
            compact && "md:max-w-98 md:rounded-md md:ring-1 md:ring-border",
            !ready && "invisible",
          )}
        />
      </div>
      <p
        role={problem ? "alert" : "status"}
        className={cn(
          "shrink-0 border-t bg-card px-4 py-2 text-label-sm text-muted-foreground",
          picking && "bg-brand-container text-brand",
          problem && "text-destructive",
        )}
      >
        {problem ||
          (picking
            ? "点一下要修改的地方，再告诉 Bot 怎么改。"
            : preview
              ? "正在试用草稿，试填的数据不会带到正式应用。"
              : "正在使用正式应用，操作会写入实际数据。")}
      </p>
    </>
  );
}
