/** 各来源共用一次读取的截止时间和字节上限。只走固定的开放平台，错误里不转发请求、响应或底层异常。 */
import type { z } from "zod";
import { AppError } from "#core/errors.ts";

const ORIGINS = new Set([
  "https://api.github.com",
  "https://open.feishu.cn",
  "https://open.larksuite.com",
]);
const PAGE_BYTES = 2 * 1024 * 1024;
const TOTAL_BYTES = 5 * 1024 * 1024;

/** 内容监控超过分页上限时放弃本次判断。 */
export const MAX_PAGES = 5;

/** 非法响应不能用空列表或默认值代替，否则恢复后会误报新增。 */
export function invalidData() {
  return new AppError("invalid", "来源返回的数据不完整或格式不对，请稍后重试并核对原文。");
}

/** 只保留通过提供方响应校验的字段。 */
export function validate<T>(schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw invalidData();
  return parsed.data;
}

/** 建议换用更小的视图或缩短日历范围。 */
export function tooLarge() {
  return new AppError(
    "too-large",
    "来源内容过多，未使用不完整的结果。请指定较小的视图、单条记录或缩短日期范围。",
  );
}

/** 限流时不在本次读取内重试。 */
export function rateLimited() {
  return new AppError("too-many", "来源暂时限制了请求次数，请稍后重试或调低检查频率。");
}

/** 授权过期的修复步骤与资料未共享不同。 */
export function invalidFeishuAccess() {
  return new AppError(
    "unauthenticated",
    "飞书应用授权已失效，请在这个 Bot 设置的「接入聊天软件」里重新接入飞书。",
  );
}

function rejected(response: Response, url: URL) {
  const { status, headers } = response;
  const github = url.hostname === "api.github.com";
  if (
    status === 429 ||
    (status === 403 && (headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after")))
  )
    return rateLimited();
  if (
    !github &&
    (status === 401 ||
      ((status === 400 || status === 403) &&
        url.pathname.endsWith("/tenant_access_token/internal")))
  )
    return invalidFeishuAccess();
  if (status === 401 || status === 403 || status === 404 || status === 400)
    return github
      ? new AppError("not-found", "无法读取 GitHub 资源，请核对仓库名、编号并确认仓库公开。")
      : new AppError(
          "invalid",
          "飞书无法读取该资源。请核对编号、应用接入及读取权限，确认已把资源共享给该应用。",
        );
  if (status >= 300 && status < 400)
    return new AppError("invalid", "来源返回了重定向，请核对最新的资源编号。");
  return new AppError("invalid", "来源暂时不可用，请稍后重试。");
}

/** 同次读取的授权、分页共用 15 秒，任务取消时连同响应流一起停止。 */
export function createSourceHttp(request: typeof fetch, cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(15_000);
  const signal = cancel ? AbortSignal.any([timeout, cancel]) : timeout;
  let remaining = TOTAL_BYTES;
  return async (url: URL, init?: RequestInit): Promise<unknown> => {
    if (!ORIGINS.has(url.origin) || url.username || url.password)
      throw new AppError("invalid", "不支持该业务来源。");
    try {
      signal.throwIfAborted();
      const response = await request(url, { ...init, signal, redirect: "manual" });
      const body = response.body;
      if (response.status !== 200 || response.redirected || !body) {
        await body?.cancel();
        throw rejected(response, url);
      }
      const limit = Math.min(remaining, PAGE_BYTES);
      if (Number(response.headers.get("content-length")) > limit) {
        await body.cancel();
        throw tooLarge();
      }
      const reader = body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > limit) {
            await reader.cancel();
            throw tooLarge();
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      signal.throwIfAborted();
      remaining -= size;
      try {
        return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
      } catch {
        throw invalidData();
      }
    } catch (error) {
      if (cancel?.aborted) throw new AppError("gone", "已停止读取业务资料。");
      if (timeout.aborted) throw new AppError("invalid", "读取业务资料超时，请稍后重试。");
      if (error instanceof AppError) throw error;
      throw new AppError("invalid", "连接业务来源失败，请检查网络后重试。");
    }
  };
}

/** 由服务为本次读取单独创建，禁止跨任务共用。 */
export type SourceHttp = ReturnType<typeof createSourceHttp>;
