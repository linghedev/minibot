/**
 * 搜索、核查与网页正文来自公开索引。编号只查当前任务的新结果和调用方交来的当前会话记录。
 */
import { randomUUID } from "node:crypto";
import { Type, type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { type ToolDef, truncate } from "./shared.ts";
import { indexedPages } from "./web-gateway.ts";
import { publicWebUrl } from "#runtime/public-network.ts";

const resultType = "web-search-results";
const maxBatch = 3;
const maxResults = 5;
const maxStoredText = 20_000;
const pageSize = 8000;
const missing = "本次对话没有这条搜索结果，请重新搜索或抓取网页。";
const queryText = Type.String({ minLength: 1, maxLength: 512 });
const queryList = Type.Array(queryText, { minItems: 1, maxItems: maxBatch });
const resultCount = Type.Optional(Type.Integer({ minimum: 1, maximum: maxResults }));
const urlText = Type.String({ minLength: 1, maxLength: 2048 });
const resultIndex = Type.Optional(Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));
const strict = { additionalProperties: false };

type Entry = { customType: string; data: unknown };
type QueryResult = { query: string; answer: string };
type PageResult = { url: string; content: string };
type Results = { type: "search"; queries: QueryResult[] } | { type: "fetch"; urls: PageResult[] };

function tool<T extends TSchema>(
  name: string,
  description: string,
  parameters: T,
  execute: (params: Static<T>, signal?: AbortSignal) => string | Promise<string>,
): ToolDef {
  return {
    name,
    description,
    parameters,
    async execute(params, signal) {
      if (signal?.aborted) throw new DOMException("网页工具已取消。", "AbortError");
      if (!Value.Check(parameters, params)) throw new Error("网页工具参数无效。");
      return execute(params, signal);
    },
  };
}

function selectBatch<T>(single: T | undefined, list: T[] | undefined): T[] {
  if (single !== undefined && list === undefined) return [single];
  if (single === undefined && list !== undefined) return list;
  throw new Error("请选择单项或列表参数。");
}

async function online<T>(
  run: (signal: AbortSignal) => Promise<T>,
  caller?: AbortSignal,
): Promise<T> {
  const deadline = AbortSignal.timeout(15_000);
  const pending = new AbortController();
  const signal = AbortSignal.any(
    caller ? [caller, deadline, pending.signal] : [deadline, pending.signal],
  );
  try {
    signal.throwIfAborted();
    const result = await run(signal);
    signal.throwIfAborted();
    return result;
  } catch {
    if (caller?.aborted) throw new DOMException("网页工具已取消。", "AbortError");
    if (deadline.aborted) throw new Error("网页网关请求超时。");
    throw new Error("无法从网页网关取得结果。");
  } finally {
    pending.abort();
  }
}

const storedEntry = Type.Object({
  id: Type.String(),
  type: Type.Union([Type.Literal("search"), Type.Literal("fetch")]),
  queries: Type.Optional(Type.Array(Type.Unknown())),
  urls: Type.Optional(Type.Array(Type.Unknown())),
});
const storedQuery = Type.Object({
  query: Type.String(),
  answer: Type.String(),
  results: Type.Optional(Type.Array(Type.Unknown())),
  error: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
const storedPage = Type.Object({
  url: Type.String(),
  content: Type.String(),
  error: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
const legacySource = Type.Object({
  url: Type.String(),
  title: Type.Optional(Type.String()),
  snippet: Type.Optional(Type.String()),
});

function readStored(
  data: unknown,
  queryIndex: number | undefined,
  urlIndex: number | undefined,
): string {
  if (!Value.Check(storedEntry, data)) throw new Error(missing);
  if (data.type === "search") {
    const query = data.queries?.[queryIndex ?? 0];
    if (urlIndex !== undefined || !Value.Check(storedQuery, query))
      throw new Error("本次搜索结果没有对应的查询编号。");
    if (query.error) throw new Error("该查询没有可用的结果。");
    const sources = (query.results ?? []).slice(0, maxResults).flatMap((source) => {
      if (!Value.Check(legacySource, source)) return [];
      const url = publicWebUrl(source.url);
      if (!url) return [];
      return [
        `${source.title?.slice(0, 200) ?? url.hostname}\n${url.href}\n${source.snippet?.slice(0, 500) ?? ""}`,
      ];
    });
    return [query.answer.slice(0, maxStoredText), ...sources]
      .join("\n\n")
      .trim()
      .slice(0, maxStoredText);
  }
  const page = data.urls?.[urlIndex ?? 0];
  if (queryIndex !== undefined || !Value.Check(storedPage, page))
    throw new Error("本次网页抓取没有对应的网址编号。");
  if (page.error) throw new Error("该网址没有可用的正文。");
  return page.content.slice(0, maxStoredText);
}

/**
 * 每个任务创建一份工具。history 必须只包含当前会话的记录。成功的查询与抓取经 save 追加到该会话，
 * save 返回后同一份工具立即可以按编号读取。读取旧编号只使用会话内记录里已有的正文。
 */
export function webTools(options: {
  history: readonly Entry[];
  save: (entry: Entry) => void;
}): ToolDef[] {
  const saved = new Map<string, unknown>();

  function store(results: Results, signal?: AbortSignal): string {
    if (signal?.aborted) throw new DOMException("网页工具已取消。", "AbortError");
    const id = randomUUID();
    const data = { ...results, id, timestamp: Date.now() };
    try {
      options.save({ customType: resultType, data });
    } catch {
      throw new Error("无法保存本次会话的网页结果。");
    }
    saved.set(id, data);
    return id;
  }

  async function search(inputs: string[], count: number, signal?: AbortSignal): Promise<string> {
    const queries = inputs.map((query) => query.trim());
    if (queries.some((query) => !query)) throw new Error("搜索关键词不能为空。");
    const results = await online(
      (requestSignal) =>
        Promise.all(queries.map((query) => indexedPages(query, count, 1200, requestSignal))),
      signal,
    );
    const stored = queries.map((query, index) => ({
      query,
      answer: results[index]!.map(({ title, url, text }) => `${title}\n${url}\n${text}`).join(
        "\n\n",
      ),
    }));
    const id = store({ type: "search", queries: stored }, signal);
    const previews = stored.map(({ query }, index) => {
      const list = results[index]!.map(
        ({ title, url, text }) => `${title}\n${url}\n${text.slice(0, 240)}`,
      );
      const preview = list.join("\n\n") || "公开索引中没有找到结果。";
      return `查询 ${index} · ${query}\n${truncate(preview, 3500)}`;
    });
    return `responseId ${id}\n以下为公开索引摘录。用 get_search_content 按编号读取保存的结果。\n\n${previews.join("\n\n")}`;
  }

  return [
    tool(
      "web_search",
      "在 Exa 公开索引搜索网页，返回来源和摘录。只提交可交给搜索服务的公开关键词。",
      Type.Object(
        {
          query: Type.Optional(queryText),
          queries: Type.Optional(queryList),
          numResults: resultCount,
        },
        strict,
      ),
      ({ query, queries, numResults }, signal) =>
        search(selectBatch(query, queries), numResults ?? 4, signal),
    ),
    tool(
      "source_check",
      "为公开主张搜索可供核查的来源及摘录。结果供对照原文，不能单凭搜索结果判定真伪。",
      Type.Object(
        { claim: queryText, queries: Type.Optional(queryList), numResults: resultCount },
        strict,
      ),
      ({ claim, queries, numResults }, signal) => {
        if (!claim.trim()) throw new Error("待核查的主张不能为空。");
        return search(queries ?? [claim], numResults ?? 4, signal);
      },
    ),
    tool(
      "fetch_content",
      "从 Exa 公开索引读取与给定 HTTPS 网址匹配的缓存正文。只接受无查询参数的网址。",
      Type.Object(
        {
          url: Type.Optional(urlText),
          urls: Type.Optional(Type.Array(urlText, { minItems: 1, maxItems: maxBatch })),
        },
        strict,
      ),
      async ({ url, urls }, signal) => {
        const targets = selectBatch(url, urls).map((input) => {
          const target = publicWebUrl(input);
          if (!target || target.href.includes("?"))
            throw new Error("请提供无查询参数的公网 HTTPS 网址。");
          return target;
        });
        const pages = await online(
          (requestSignal) =>
            Promise.all(
              targets.map(async (target) => {
                const results = await indexedPages(
                  target.href,
                  maxResults,
                  4000,
                  requestSignal,
                  target.hostname,
                );
                const match = results.find((item) => item.url === target.href && item.text.trim());
                return {
                  url: target.href,
                  content: match
                    ? `${match.title}\n${match.text}`
                    : "公开索引中没有与该网址匹配的缓存正文。",
                };
              }),
            ),
          signal,
        );
        const id = store({ type: "fetch", urls: pages }, signal);
        const preview = pages.map(
          (page, i) => `网址 ${i} · ${page.url}\n${page.content.slice(0, 1000)}`,
        );
        return `responseId ${id}\n用 get_search_content 按编号读取保存的结果。\n\n${preview.join("\n\n")}`;
      },
    ),
    tool(
      "get_search_content",
      "按 responseId 读取当前会话的网页结果。查询和网址编号从 0 开始，offset 和 limit 按字符计。",
      Type.Object(
        {
          responseId: Type.String({ minLength: 1, maxLength: 128, pattern: "^[a-zA-Z0-9_-]+$" }),
          queryIndex: resultIndex,
          urlIndex: resultIndex,
          offset: Type.Optional(Type.Integer({ minimum: 0, maximum: maxStoredText })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: pageSize })),
        },
        strict,
      ),
      ({ responseId, queryIndex, urlIndex, offset = 0, limit = pageSize }) => {
        const data =
          saved.get(responseId) ??
          options.history.findLast(
            (entry) =>
              entry.customType === resultType &&
              entry.data !== null &&
              typeof entry.data === "object" &&
              "id" in entry.data &&
              entry.data.id === responseId,
          )?.data;
        const text = readStored(data, queryIndex, urlIndex);
        if (offset > text.length) throw new Error("网页内容的读取位置超出范围。");
        const next = offset + limit;
        const content = text.slice(offset, next) || "（没有更多网页内容）";
        return next < text.length ? `${content}\n\n下一段从 offset ${next} 开始。` : content;
      },
    ),
  ];
}
