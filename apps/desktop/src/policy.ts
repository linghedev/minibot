/**
 * 团队站点的链接和请求共用同一套来源判断。网络资源只允许本站，站外链接只能交给用户确认，
 * 文件和文档导出的临时地址只用于显示和下载，不能作为新的团队页。
 */
import { z } from "zod";
import { isTeamUrl, parseHttpsUrl } from "./team.ts";

// Chromium 把内联 PDF 放在内置阅读器的子框架里，阅读器再用一次性的 UUID 地址打开文件流。
const pdfBase = "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/";
const pdfViewer = pdfBase + "index.html";
const streamId = z.uuidv4();
type RequestFrame = { url: string; parent: { url: string } | null };

/** 文档导出使用本站创建的 blob 地址。不能只比较 URL.origin，其他协议也可能返回同一个来源。 */
export function teamFile(url: string, origin: string): boolean {
  return isTeamUrl(url, origin) || (url.startsWith("blob:") && isTeamUrl(url.slice(5), origin));
}

/** 顶层只允许团队站点。子框架另允许 HTML 沙箱和内置 PDF 阅读器，文件流只能由阅读器加载。 */
export function canNavigate(
  url: string,
  origin: string,
  mainFrame: boolean,
  parent?: string,
): boolean {
  if (isTeamUrl(url, origin)) return true;
  if (mainFrame) return false;
  if (url === "about:blank" || url === "about:srcdoc") return true;
  if (url === pdfViewer) return parent !== undefined && isTeamUrl(parent, origin);
  return (
    parent === pdfViewer &&
    url.startsWith(pdfBase) &&
    streamId.safeParse(url.slice(pdfBase.length)).success
  );
}

/** 网页与事件连接共用同一主机和端口。允许内嵌图片和文档下载，禁止访问其他网络地址。 */
export function allowRequest(
  url: string,
  origin: string,
  resourceType: string,
  frame?: RequestFrame | null,
): boolean {
  if (resourceType === "mainFrame" || resourceType === "subFrame")
    return canNavigate(url, origin, resourceType === "mainFrame", frame?.parent?.url);
  if (resourceType === "webSocket")
    return url.startsWith("wss://") && isTeamUrl("https:" + url.slice(4), origin);
  if (url.startsWith(pdfBase) || url.startsWith("chrome://resources/"))
    return (resourceType === "script" || resourceType === "stylesheet") && frame?.url === pdfViewer;
  return teamFile(url, origin) || (resourceType === "image" && url.startsWith("data:image/"));
}

/** 系统浏览器只接收经过解析的站外 HTTPS 地址。由调用方显示目标站点并等待确认。 */
export function externalLink(raw: string, origin: string): URL | undefined {
  if (raw.length > 8192) return undefined;
  const url = parseHttpsUrl(raw);
  return url?.origin === origin ? undefined : url;
}

/** 建议的文件名不得带目录、隐藏前缀或能改变显示方向的字符，最终位置由系统保存对话框选择。 */
export function suggestedFileName(name: string): string {
  const clean = name
    .replace(/[/\\:\p{Cc}\p{Cf}]/gu, "_")
    .trim()
    .replace(/^\.+\s*/, "");
  return clean || "minibot";
}
