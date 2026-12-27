/**
 * 连接（MCP，D5）的规则和写法，都是纯函数，不碰数据库：名称和设置的检查，值里 `${secret:NAME}` 的引用、
 * 展开和抹掉，以及状态在给模型看的文字里怎么说。service、pool、presenter 和 tool 都用。
 *
 * 几个不明显的选择：
 * - 值的两种写法（`${secret:NAME}`、直接写的值）存原文，只在去连的那一刻展开（`expand`）。展开出来的凭证记下来，MCP 服务的报错、工具结果交给模型或网页、写进日志之前都先把它们抹成 `***`（`scrub`）。
 * - 不能引用 server 的环境变量：连接的地址由 Bot 定，Bot 又可能被网页、文件里的内容诱导，否则一条请求头就能把它们发到任意地址。
 * - 检查不过时抛 `AppError("invalid", …)`，原因写明违反了哪条，给模型看。
 */
import type { McpTransportArgs } from "@minibot/protocol";
import type { ConnectionStatus, ConnectionTransport } from "@minibot/protocol/api";
import { isDeepStrictEqual } from "node:util";
import { AppError } from "#core/errors.ts";
import { checkTarget } from "./mcp-network.ts";

// 连接名称最多几个字符（PRD X-2）。
const CONNECTION_NAME_MAX = 32;
const NAME_RULE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// `${secret:NAME}` 的 NAME（PRD X-4）。
const REF_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const PLACEHOLDER = /\$\{secret:([^}]*)\}/g;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const VALUE_MAX = 4096;
const ENTRIES_MAX = 50;
const ROUTING_HEADER =
  /^(?:host|connection|keep-alive|te|trailer|transfer-encoding|upgrade|content-length|expect|forwarded|via|proxy-.*|x-forwarded-.*|x-real-ip|x-original-.*|x-rewrite-url|mcp-session-id|mcp-protocol-version)$/i;

/** 凭证卡片上的说明（`secretHints`、`request_secret` 的 `hint`）最多几个字符。 */
export const HINT_MAX = 500;

/** 地址或任意请求头的值有变化时返回假。请求头对象的属性顺序不影响比较。 */
export const sameTransport = (a: ConnectionTransport, b: ConnectionTransport): boolean =>
  a.url === b.url && isDeepStrictEqual(a.headers, b.headers);

/**
 * 检查连接的名称（规则同技能的 `name`，最多 32 个字符）。
 * @returns 去掉首尾空白后的名称
 * @throws 不合规时抛 `AppError("invalid", …)`，原因写明违反了哪条，给模型看
 */
export function checkName(name: string): string {
  const value = name.trim();
  if (value.length > CONNECTION_NAME_MAX)
    throw new AppError("invalid", `连接的名称最多 ${CONNECTION_NAME_MAX} 个字符：${value}`);
  if (!NAME_RULE.test(value))
    throw new AppError(
      "invalid",
      `连接的名称只能用小写字母、数字和连字符，不能以连字符开头或结尾，也不能有连续的连字符：${value}`,
    );
  return value;
}

// 一个值里的 `${…}` 写法是否合规，合规时返回它引用的凭证名称。
function checkValue(value: string, where: string): string[] {
  if (value.length > VALUE_MAX)
    throw new AppError("invalid", `${where} 的值超过 ${VALUE_MAX} 个字符`);
  if (/[\r\n\0]/.test(value)) throw new AppError("invalid", `${where} 的值里不能有换行`);
  const secrets: string[] = [];
  for (const [, name] of value.matchAll(PLACEHOLDER)) {
    if (!REF_NAME.test(name!))
      throw new AppError(
        "invalid",
        `${where} 里的 \${secret:${name}} 写得不对：名称只能用大写字母、数字和下划线，以字母开头，最多 64 个字符`,
      );
    secrets.push(name!);
  }
  const rest = value.replace(PLACEHOLDER, "");
  if (/\$\{secret(:|\b)/.test(rest))
    throw new AppError("invalid", `${where} 里的 \${secret:…} 没有写完整`);
  if (/\$\{env(:|\b)/.test(rest))
    throw new AppError(
      "invalid",
      `${where} 里不能写 \${env:…}：要成员提供的凭证写成 \${secret:NAME}，不敏感的内容直接写值`,
    );
  return secrets;
}

/**
 * 检查并整理 Bot 写的连接设置：地址和请求头。值只检查 `${…}` 的写法，不展开。
 * @returns 整理过的设置（去掉地址两端的空白，没写请求头时补成空的）
 * @throws 不合规时抛 `AppError("invalid", …)`，原因给模型看
 */
export function checkTransport(t: McpTransportArgs & Record<string, unknown>): ConnectionTransport {
  if (
    (t.kind !== undefined && t.kind !== "http") ||
    (t.type !== undefined && t.type !== "http") ||
    ["command", "args", "cwd", "env"].some((name) => Object.hasOwn(t, name))
  )
    throw new AppError("invalid", "本地命令 MCP 没有受支持的沙箱，当前已禁用");
  const url = t.url.trim();
  if (url.includes("${"))
    throw new AppError(
      "invalid",
      "地址里不能写 ${…}：凭证放在请求头里，如 Authorization: Bearer ${secret:TOKEN}",
    );
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol))
    throw new AppError("invalid", "地址要是 https:// 开头的完整地址");
  const headers = t.headers ?? {};
  if (Object.keys(headers).length > ENTRIES_MAX)
    throw new AppError("invalid", `请求头最多 ${ENTRIES_MAX} 个`);
  const names = new Set<string>();
  for (const [name, value] of Object.entries(headers)) {
    if (!HEADER_NAME.test(name)) throw new AppError("invalid", `请求头的名称不对：${name}`);
    const key = name.toLowerCase();
    if (ROUTING_HEADER.test(key) || names.has(key))
      throw new AppError("invalid", `MCP 连接不能设置或重复设置请求头 ${name}`);
    names.add(key);
    checkValue(value, `请求头 ${name}`);
  }
  try {
    checkTarget(new URL(url));
  } catch (error) {
    throw new AppError("invalid", (error as Error).message);
  }
  return { url, headers };
}

/** 一条连接的设置里引用到的全部 `${secret:…}`，按名称排序、去重。 */
export function secretRefs(values: Record<string, string>): string[] {
  const names = new Set<string>();
  for (const value of Object.values(values))
    for (const [, name] of value.matchAll(PLACEHOLDER)) if (REF_NAME.test(name!)) names.add(name!);
  return [...names].toSorted();
}

/**
 * 检查 `secretHints`：说明的凭证要在设置里以 `${secret:…}` 引用，每条不超过 `HINT_MAX` 个字符。
 * @param refs 设置里引用到的凭证名称
 * @throws 不合规时抛 `AppError("invalid", …)`，原因给模型看
 */
export function checkHints(hints: Record<string, string> | undefined, refs: string[]): void {
  for (const [name, hint] of Object.entries(hints ?? {})) {
    if (!refs.includes(name))
      throw new AppError(
        "invalid",
        `secretHints 里的 ${name} 没有在设置里以 \${secret:${name}} 引用`,
      );
    if (hint.length > HINT_MAX)
      throw new AppError("invalid", `secretHints 里每条说明最多 ${HINT_MAX} 个字符`);
  }
}

/**
 * 把值里的 `${secret:NAME}` 换成真正的值。
 * @param hidden 换进去的值都加进这里，之后用来抹掉远端回显的凭证
 * @throws 凭证没填时抛 `AppError("invalid", …)`（调用方先确认都填了）
 */
export function expand(
  value: string,
  secrets: ReadonlyMap<string, string>,
  hidden: Set<string>,
): string {
  return value.replace(PLACEHOLDER, (_, name: string) => {
    const found = secrets.get(name);
    if (found === undefined) throw new AppError("invalid", `凭证 ${name} 还没有填`);
    if (found) hidden.add(found);
    return found;
  });
}

/** 把文字里出现的凭证换成 `***`，也处理 JSON 转义的原值。长的先换。 */
export function scrub(text: string, hidden: Iterable<string>): string {
  let out = text;
  const values = new Set<string>();
  for (const value of hidden)
    if (value) {
      values.add(value);
      values.add(JSON.stringify(value).slice(1, -1));
    }
  for (const value of [...values].toSorted((a, b) => b.length - a.length))
    out = out.split(value).join("***");
  return out;
}

/** 一条连接的状态在给模型看的文字里怎么说，如「已连上」「等待凭证（还缺 TOKEN）」「出错：原因」。 */
export function statusText(s: {
  status: ConnectionStatus;
  error?: string | undefined;
  missing: string[];
}): string {
  if (s.status === "connected") return "已连上";
  if (s.status === "waiting") return `等待凭证（还缺 ${s.missing.join("、")}）`;
  if (s.status === "disabled") return "已停用";
  if (s.status === "connecting") return "正在连接";
  return `出错：${s.error ?? "原因不明"}`;
}
