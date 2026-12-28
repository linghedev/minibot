/**
 * 成果的取法和删除（D2）、文件占用、按文字预览时文件的内容（D2、D7），以及附件的上传（D7）。下载和预览的地址在 `files.ts`。
 * 成果有变化时 server 发 `changed: deliverables`，`lib/live/events.ts` 作废 `fileQueries.allDeliverables()` 下面的全部缓存
 * （全团队的、每个 Bot 的、文件占用）。
 */
import { FILE_MAX_BYTES } from "@minibot/protocol";
import type { ApiError, DeliverablesQuery, FileRef, RawApi } from "@minibot/protocol/api";
import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import type { Uploader } from "#lib/chats/attachments.ts";
import { importSnapshot } from "#lib/docs/exports.ts";
import { ApiFailure } from "#lib/errors.ts";
import { fileUrl } from "./files.ts";

const PAGE_SIZE = 50;

/**
 * 只在打开预览时读取文件。文档归档必须按字节读取，不能先解码成文字。
 * 和 `lib/api.ts` 的 `api()` 一样，失败时抛带中文原因的错误。
 */
export async function fetchPreview(id: string, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(fileUrl(id, true), { signal });
  } catch (error) {
    throw new Error("连不上 server，检查网络后重试", { cause: error });
  }
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => undefined);
    const reason =
      typeof body === "object" && body !== null && "error" in body
        ? String((body as { error: unknown }).error)
        : `读取失败（${res.status}）`;
    throw new Error(reason);
  }
  return res;
}

/**
 * 文件这一类数据的查询。资料库各个范围和筛选条件的分页结果、文件占用都用 `allDeliverables` 作前缀。
 * 交付和删除成果后一起作废，查询之间不共用游标。
 */
export const fileQueries = {
  artifacts: () =>
    queryOptions({
      queryKey: [...fileQueries.allDeliverables(), "artifacts"],
      queryFn: () => api("GET /api/artifacts"),
      staleTime: 0,
    }),
  allDeliverables: () => ["deliverables"] as const,
  /** 团队和 Bot 资料库都按时间倒序翻页。一页不满就是取完了。 */
  library: (botId: string | undefined, filter: Pick<DeliverablesQuery, "kind" | "q">) =>
    infiniteQueryOptions({
      queryKey: [...fileQueries.allDeliverables(), "library", botId, filter] as const,
      queryFn: ({ pageParam }) => {
        const query = { ...filter, limit: PAGE_SIZE, before: pageParam };
        return botId === undefined
          ? api("GET /api/deliverables", { query })
          : api("GET /api/bots/:id/deliverables", { params: { id: botId }, query });
      },
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (last) => (last.length < PAGE_SIZE ? undefined : last.at(-1)?.id),
    }),
  /** server 上的文件一共占多大。放在成果下面，`changed: deliverables` 时一起重新取。 */
  usage: () =>
    queryOptions({
      queryKey: [...fileQueries.allDeliverables(), "usage"] as const,
      queryFn: () => api("GET /api/files/usage"),
    }),
  /** 按文字预览的文件内容。内容不会变，取过一次就不再重取。 */
  text: (fileId: string) =>
    queryOptions({
      queryKey: ["files", fileId, "text"] as const,
      queryFn: async ({ signal }) => (await fetchPreview(fileId, signal)).text(),
      staleTime: Infinity,
    }),
  /** 只在浏览器里校验归档，不导入资料库。关掉预览后释放完整数据。 */
  archive: (fileId: string) =>
    queryOptions({
      queryKey: ["files", fileId, "mdoc"] as const,
      queryFn: async ({ signal }) => {
        const res = await fetchPreview(fileId, signal);
        const file = await res.blob();
        try {
          return await importSnapshot(file);
        } catch (cause) {
          throw new Error("无法读取 .mdoc 文件，请确认文件完整", { cause });
        }
      },
      staleTime: Infinity,
      gcTime: 0,
      retry: false,
    }),
};

/** 删除一份成果。成功后重新取成果的列表（对话里的卡片由 `part` 事件改成已删除）。 */
export function useDeleteDeliverable() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api("DELETE /api/deliverables/:id", { params: { id } }),
    onSuccess: () => void client.invalidateQueries({ queryKey: fileQueries.allDeliverables() }),
  });
}

/**
 * 上传一个附件（D7）：发消息前先上传，拿到文件 id 放进 `SendMessageBody.attachments`。格式见 `@minibot/protocol/api` 的 `RawApi`。
 * 页面把它交给输入框（`Uploader` 的说明见 `lib/chats/attachments.ts`）。
 * 请求体是原始内容，文件名放在 `X-File-Name`。超过 `FILE_MAX_BYTES` 的不发请求，直接失败。
 * 用 `XMLHttpRequest` 而不是 `fetch`：要显示上传进度，`fetch` 拿不到上传方向的进度。不经 TanStack Query：
 * 上传的结果只属于这一个输入框，不进缓存。
 * @throws 状态码不是 2xx 时抛 `ApiFailure`，原因是 server 给的那句；网络断了也是 `ApiFailure`（状态码 0）
 */
export const uploadFile: Uploader = (file, onProgress, signal) =>
  new Promise<RawApi["POST /api/uploads"]["response"]>((resolve, reject) => {
    if (file.size > FILE_MAX_BYTES) return reject(new ApiFailure(413, "文件超过 20 MB 的上限"));
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/uploads");
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.responseType = "json";
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable && e.total > 0) onProgress((e.loaded / e.total) * 100);
    });
    xhr.addEventListener("load", () => {
      const body = xhr.response as FileRef | ApiError | null;
      if (xhr.status >= 200 && xhr.status < 300 && body && "id" in body) resolve(body);
      else
        reject(
          new ApiFailure(
            xhr.status,
            (body && "error" in body && body.error) || `上传失败（${xhr.status}）`,
          ),
        );
    });
    xhr.addEventListener("error", () => reject(new ApiFailure(0, "连不上 server")));
    xhr.addEventListener("abort", () => reject(new DOMException("已取消", "AbortError")));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
