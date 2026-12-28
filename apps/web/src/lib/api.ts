/**
 * 浏览器发给 server 的 HTTP 请求都从这里走。接口用 `@minibot/protocol/api` 里 `Api` 的键指定（「方法 路径」），
 * 路径参数、请求体、查询参数和响应体的类型都由这个键推出来：路径或字段写错时类型检查会报错。
 * 失败时抛的 `ApiFailure` 在 `errors.ts`，界面要显示失败的原因时只引用那边，不引用这里。
 */
import type { Api, ApiResponse } from "@minibot/protocol/api";
import { ApiFailure } from "./errors.ts";

type PathOf<K> = K extends `${string} ${infer Path}` ? Path : never;

type ParamNames<Path> = Path extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<`/${Rest}`>
  : Path extends `${string}:${infer Name}`
    ? Name
    : never;

type ParamsOf<K> = [ParamNames<PathOf<K>>] extends [never]
  ? unknown
  : { params: Record<ParamNames<PathOf<K>>, string> };

type BodyOf<K extends keyof Api> = Api[K] extends { body: infer Body } ? { body: Body } : unknown;

type QueryOf<K extends keyof Api> = Api[K] extends { query: infer Query }
  ? { query?: Query }
  : unknown;

/**
 * 调一个接口时要给的东西：路径里有 `:xxx` 的给 `params`，带请求体的给 `body`，有查询参数的可以给 `query`。
 * 三样都没有的接口不用传。
 */
type TransportOptions = { signal?: AbortSignal; cache?: RequestCache };
type ApiRequest<K extends keyof Api> = ParamsOf<K> & BodyOf<K> & QueryOf<K> & TransportOptions;

type ApiArgs<K extends keyof Api> =
  Record<never, never> extends ApiRequest<K> ? [request?: ApiRequest<K>] : [request: ApiRequest<K>];

// 调用方的类型已经保证了 `request` 里有什么，这里按最宽的样子读。
type LooseRequest = TransportOptions & {
  params?: Record<string, string>;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
};

function buildUrl(path: string, request: LooseRequest): string {
  const url = path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const value = request.params?.[name];
    if (value === undefined) throw new Error(`缺少路径参数 ${name}`);
    return encodeURIComponent(value);
  });
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(request.query ?? {}))
    if (value !== undefined) search.set(name, String(value));
  return search.size > 0 ? `${url}?${search}` : url;
}

async function failure(res: Response): Promise<ApiFailure> {
  // 出错的响应体按约定是 `{ error }`；反向代理自己返回的错误页不是 JSON，这时只报状态码。
  const body: unknown = await res.json().catch(() => undefined);
  const reason =
    typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
      ? body.error
      : `请求失败（${res.status}）`;
  return new ApiFailure(res.status, reason);
}

/**
 * 调 server 的一个接口。
 * @param key `Api` 里的键，如 `"PATCH /api/bots/:id"`
 * @param request 路径参数、请求体、查询参数，见 `ApiRequest`
 * @returns 成功时的响应体
 * @throws 状态码不是 2xx、或者请求没发出去时抛 `ApiFailure`
 */
export async function api<K extends keyof Api>(
  key: K,
  ...[request]: ApiArgs<K>
): Promise<ApiResponse<K>> {
  const [method, path] = key.split(" ") as [string, string];
  const loose: LooseRequest = request ?? {};
  const init: RequestInit = { method };
  if (loose.signal) init.signal = loose.signal;
  if (loose.cache) init.cache = loose.cache;
  if (loose.body !== undefined) {
    const appCall =
      key === "POST /api/apps/:id/request" || key === "POST /api/apps/:id/preview/request";
    init.headers = { "content-type": "application/json", ...(appCall && { "x-minibot-app": "1" }) };
    init.body = JSON.stringify(loose.body);
  }
  let res: Response;
  try {
    res = await fetch(buildUrl(path, loose), init);
  } catch {
    throw new ApiFailure(0, "连不上 server。确认它在运行、网络是通的，然后重试。");
  }
  if (!res.ok) throw await failure(res);
  return (await res.json()) as ApiResponse<K>;
}
