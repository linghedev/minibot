/** 解析文字、PDF 和公开网页。每次重定向都重新检查目标并固定连接地址。 */
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList } from "node:net";
import type { KnowledgeInput } from "@minibot/protocol/api";
import { Parser } from "htmlparser2";
import { extractText } from "unpdf";
import { AppError } from "#core/errors.ts";

const local = new BlockList();
for (const [ip, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["224.0.0.0", 3],
] as const)
  local.addSubnet(ip, bits);
const internet = new BlockList();
internet.addSubnet("2000::", 3, "ipv6");

/** HTML 实体由解析器解码。标题单独保存，忽略脚本、样式和隐藏的模板。 */
export function pageText(html: string) {
  let name = "",
    text = "",
    skip = 0,
    title = false;
  const ignored = new Set(["script", "style", "template", "noscript", "svg"]);
  const blocks = new Set(["p", "br", "li", "div", "section", "tr", "h1", "h2", "h3", "h4"]);
  const parser = new Parser({
    onopentag(tag) {
      if (ignored.has(tag)) skip++;
      if (tag === "title") title = true;
      if (!skip && blocks.has(tag)) text += "\n";
    },
    onclosetag(tag) {
      if (ignored.has(tag)) skip--;
      if (tag === "title") title = false;
    },
    ontext(value) {
      if (skip) return;
      if (title) name += value;
      else text += value;
    },
  });
  parser.end(html);
  return {
    name: name.replace(/\s+/g, " ").trim().slice(0, 240),
    text: text
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*/g, "\n")
      .trim(),
  };
}

async function webpage(source: string) {
  let url = new URL(source);
  const signal = AbortSignal.timeout(15000);
  for (let i = 0; i < 5; i++) {
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port)
      throw new AppError("invalid", "请使用标准端口的公开网页地址");
    const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true });
    const target = addresses.find((a) => a.family === 4) ?? addresses[0];
    if (
      !target ||
      addresses.some((a) =>
        a.family === 4 ? local.check(a.address) : !internet.check(a.address, "ipv6"),
      )
    )
      throw new AppError("invalid", "只能导入公开网页");
    const client = url.protocol === "https:" ? https : http;
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      client
        .get(
          url,
          {
            agent: false,
            signal,
            family: target.family,
            lookup: (_host, _opts, cb) => cb(null, target.address, target.family),
          },
          resolve,
        )
        .on("error", reject);
    });
    if (res.statusCode !== 200) {
      res.destroy();
      if (res.headers.location && res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
        url = new URL(res.headers.location, url);
        continue;
      }
      break;
    }
    const data: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > 5000000) throw new AppError("too-large", "网页不能超过 5 MB");
      data.push(chunk);
    }
    const mime = res.headers["content-type"] ?? "";
    const body = Buffer.concat(data).toString("utf8");
    if (mime.startsWith("text/plain")) return { name: url.hostname, text: body };
    if (!mime.includes("html")) throw new AppError("invalid", "链接需要指向网页或纯文本");
    const page = pageText(body);
    return { name: page.name || url.hostname, text: page.text };
  }
  throw new AppError("invalid", "网页无法读取，请检查链接");
}

/** 只提取文字层，扫描件没有文字时由调用方统一提示。 */
export async function extract(input: KnowledgeInput) {
  if (input.kind === "text") return input;
  try {
    if (input.kind === "url") return await webpage(input.url);
    const pdf = await extractText(new Uint8Array(Buffer.from(input.data, "base64")), {
      mergePages: true,
    });
    return { name: input.name, text: pdf.text };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      "invalid",
      input.kind === "pdf" ? "无法解析 PDF，请检查文件是否损坏或加密" : "网页无法读取，请检查链接",
    );
  }
}
