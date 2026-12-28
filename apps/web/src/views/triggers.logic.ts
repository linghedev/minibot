/** 根据当前规则生成能命中的 JSON，单引号按 shell 参数的写法转义。 */
import type { HookFilter } from "@minibot/protocol/api";

const quote = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'";

/** URL 和正文各作为一个参数，字段名只作为数据。 */
export function hookCurl(url: string, filter?: HookFilter) {
  const body = filter
    ? filter.field.split(".").reduceRight<unknown>((value, key) => ({ [key]: value }), filter.value)
    : { action: "opened", issue: { title: "登录后页面空白" } };
  return (
    "curl -X POST " +
    quote(url) +
    " -H 'Content-Type: application/json' --data-raw " +
    quote(JSON.stringify(body))
  );
}
