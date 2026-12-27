/**
 * 搜索、核查与网页正文由团队设置选择提供方。编号只查当前任务的新结果和调用方交来的当前会话记录。
 */
import { createHash } from "node:crypto";
import { resultId, type ResultStore } from "./results.ts";
import { Type, type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { type ToolDef, type ToolOutput, truncate } from "./shared.ts";
import { WebToolError, queryWeb } from "./web-gateway.ts";
import { resultTextRange, webUrlSchema } from "@minibot/protocol";

const resultType = "web-search-results";
const maxBatch = 3;
const maxResults = 5;
const maxStoredText = 4 * 1024 * 1024 + 4096;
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
  execute: (
    params: Static<T>,
    signal?: AbortSignal,
    callId?: string,
  ) => Promise<string | ToolOutput>,
): ToolDef {
  return {
    name,
    description,
    parameters,
    async execute(params, signal, callId) {
      if (signal?.aborted) throw new DOMException("网页工具已取消。", "AbortError");
      if (!Value.Check(parameters, params)) throw new Error("网页工具参数无效。");
      return execute(params, signal, callId);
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
  } catch (error) {
    if (caller?.aborted) throw new DOMException("网页工具已取消。", "AbortError");
    if (deadline.aborted) throw new Error("网页请求超时。", { cause: error });
    if (error instanceof WebToolError) throw error;
    throw new Error("无法取得网页结果，请检查服务和网络连接。", { cause: error });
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

/** 校验当前和早期版本的网页记录，只读取其中一个查询或网址的纯文字。 */
export function readStored(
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
      if (!webUrlSchema.safeParse(source.url).success) return [];
      const url = new URL(source.url);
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
  serverUrl: string;
  token: string;
  history: readonly Entry[];
  save: (entry: Entry) => unknown;
  archive?: ResultStore | undefined;
  jobId?: string | undefined;
}): ToolDef[] {
  const saved = new Map<string, unknown>();

  async function store(results: Results, signal?: AbortSignal, callId?: string) {
    if (signal?.aborted) throw new DOMException("网页工具已取消。", "AbortError");
    const body = JSON.stringify(results);
    const id = resultId("web", options.jobId, callId, body);
    const data = { ...results, id, timestamp: Date.now() };
    try {
      if (options.archive) await options.archive.save(id, data);
      else await options.save({ customType: resultType, data });
    } catch {
      throw new Error("无法保存本次会话的网页结果。");
    }
    if (!options.archive) saved.set(id, data);
    return { id, fingerprint: createHash("sha256").update(body).digest("hex") };
  }

  async function search(
    inputs: string[],
    count: number,
    signal?: AbortSignal,
    callId?: string,
  ): Promise<ToolOutput> {
    const queries = inputs.map((query) => query.trim());
    if (queries.some((query) => !query)) throw new Error("搜索关键词不能为空。");
    const results = await online(
      (requestSignal) => queryWeb(options, { kind: "search", queries, count }, requestSignal),
      signal,
    );
    const stored = queries.map((query, index) => ({
      query,
      answer: results[index]!.map(({ title, url, text }) => `${title}\n${url}\n${text}`).join(
        "\n\n",
      ),
    }));
    const { id, fingerprint } = await store({ type: "search", queries: stored }, signal, callId);
    const previews = stored.map(({ query }, index) => {
      const list = results[index]!.map(
        ({ title, url, text }) => `${title}\n${url}\n${resultTextRange(text, 0, 240).content}`,
      );
      const preview = list.join("\n\n") || "没有找到结果。";
      return `查询 ${index} · ${query}\n${truncate(preview, 3500)}`;
    });
    return {
      fingerprint,
      text: `responseId ${id}\n以下为搜索结果摘录。用 get_search_content 按编号读取，或用 read_result 按 id 和 query 检索。\n\n${previews.join("\n\n")}`,
    };
  }

  return [
    tool(
      "web_search",
      "通过团队选择的提供方搜索网页，返回来源和摘录。只提交可交给搜索服务的关键词。",
      Type.Object(
        {
          query: Type.Optional(queryText),
          queries: Type.Optional(queryList),
          numResults: resultCount,
        },
        strict,
      ),
      ({ query, queries, numResults }, signal, callId) =>
        search(selectBatch(query, queries), numResults ?? 4, signal, callId),
    ),
    tool(
      "source_check",
      "为公开主张搜索可供核查的来源及摘录。结果供对照原文，不能单凭搜索结果判定真伪。",
      Type.Object(
        { claim: queryText, queries: Type.Optional(queryList), numResults: resultCount },
        strict,
      ),
      ({ claim, queries, numResults }, signal, callId) => {
        if (!claim.trim()) throw new Error("待核查的主张不能为空。");
        return search(queries ?? [claim], numResults ?? 4, signal, callId);
      },
    ),
    tool(
      "fetch_content",
      "读取 HTTP 或 HTTPS 网页正文，支持查询参数。默认从工作环境直接访问，可读取本机和内网。团队可改用第三方获取，不要提交凭证。",
      Type.Object(
        {
          url: Type.Optional(urlText),
          urls: Type.Optional(Type.Array(urlText, { minItems: 1, maxItems: maxBatch })),
        },
        strict,
      ),
      async ({ url, urls }, signal, callId) => {
        const targets = selectBatch(url, urls).map((input) => {
          if (!webUrlSchema.safeParse(input).success)
            throw new Error("请提供不含账号密码的 HTTP 或 HTTPS 网址。");
          const target = new URL(input);
          target.hash = "";
          return target.href;
        });
        const results = await online(
          (requestSignal) => queryWeb(options, { kind: "fetch", urls: targets }, requestSignal),
          signal,
        );
        const pages = targets.map((targetUrl, i) => {
          const page = results[i]?.[0];
          const content = page?.text
            ? [page.title, page.text].filter(Boolean).join("\n").slice(0, maxStoredText)
            : "没有取得该网址的正文。";
          return { url: targetUrl, content };
        });
        const { id, fingerprint } = await store({ type: "fetch", urls: pages }, signal, callId);
        const preview = pages.map(
          (page, i) => `网址 ${i} · ${page.url}\n${resultTextRange(page.content, 0, 1000).content}`,
        );
        return {
          fingerprint,
          text: `responseId ${id}\n用 get_search_content 按编号读取，或用 read_result 按 id 和 query 检索。\n\n${preview.join("\n\n")}`,
        };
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
      async ({ responseId, queryIndex, urlIndex, offset = 0, limit = pageSize }) => {
        const data =
          (await options.archive?.load(responseId)) ??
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
        const page = resultTextRange(text, offset, limit);
        const next = page.end;
        const content = page.content || "（没有更多网页内容）";
        return next < text.length ? `${content}\n\n下一段从 offset ${next} 开始。` : content;
      },
    ),
  ];
}
