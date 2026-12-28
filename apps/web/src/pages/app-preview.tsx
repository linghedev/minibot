/** 只在对话实际打开应用时加载沙箱页面。只有当前应用和打开的模式能收到页面的请求。 */
import { useQuery } from "@tanstack/react-query";
import { AppFrame, type FrameProps } from "#components/chat/app-frame.tsx";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { api } from "#lib/api.ts";
import { appQueries } from "#lib/apps/queries.ts";
import { errorText } from "#lib/errors.ts";

/** 发布、换草稿和关闭窗口都释放原来的通信端口和请求。 */
export function AppPreview(props: FrameProps) {
  const {
    app: { id },
    version,
    preview,
  } = props;
  const page = useQuery(appQueries.frame(id, preview, version));
  if (page.error)
    return (
      <LoadError what="应用" error={errorText(page.error)} onRetry={() => void page.refetch()} />
    );
  if (!page.data) return <Loading />;
  return (
    <AppFrame
      {...props}
      html={page.data.html}
      request={(body, signal) =>
        api(preview ? "POST /api/apps/:id/preview/request" : "POST /api/apps/:id/request", {
          params: { id },
          body,
          signal,
        })
      }
    />
  );
}
