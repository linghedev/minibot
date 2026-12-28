/** 批注以节点内的文本偏移定位。正文改动后只接受唯一匹配，避免跳到另一处同名文字。 */
import type { CommentAnchor, DocComment } from "@minibot/protocol/api";

/** 优先使用原位置，找不到或存在歧义时由界面提示。 */
export function quoteOffset(text: string, { offset, quote }: CommentAnchor) {
  if (text.startsWith(quote, offset)) return offset;
  const start = text.indexOf(quote);
  return start === text.lastIndexOf(quote) ? start : -1;
}

/** 跨行内样式的选文也要能恢复，浏览器的可见换行不计入文本偏移。 */
export function locate(root: HTMLElement, anchor: CommentAnchor) {
  const nodes = root.querySelectorAll('[data-node="' + CSS.escape(anchor.nodeId) + '"]');
  const node = nodes[0];
  if (nodes.length !== 1 || !node) return;
  const start = quoteOffset(node.textContent ?? "", anchor);
  if (start < 0) return;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const range = new Range();
  let pos = 0;
  for (let child = walker.nextNode(); child; child = walker.nextNode()) {
    const next = pos + (child.textContent?.length ?? 0);
    if (pos <= start && start < next) range.setStart(child, start - pos);
    const end = start + anchor.quote.length;
    if (end <= next) {
      range.setEnd(child, end - pos);
      return range;
    }
    pos = next;
  }
}

/** 引文、版本和回复一起交给 Bot，已解决的讨论不再参与修改。 */
export function reviewRequest(id: string, threads: DocComment[]) {
  const notes = threads
    .filter((t) => !t.resolved)
    .map(({ anchor, messages }) => ({
      ...anchor,
      讨论: messages.map(({ author, text }) => ({ author, text })),
    }));
  return `请用 doc 工具读取在线文档 ${id} 的最新内容，按下列未解决批注修改对应段落，用 patch 写回同一文档。seq 是选文时版本，offset 是节点渲染后的字符位置。核对引文和上下文，无法定位、意见冲突或权限不足时跳过并说明。仅处理文档修改，保留无关内容。完成后逐条列出修改前和修改后的原文。\n${JSON.stringify(notes)}`;
}
