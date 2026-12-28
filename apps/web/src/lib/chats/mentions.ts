/** 草稿的提及位置按输入框原文保存；提交时换成去掉首尾空白的正文位置。两者都是 UTF-16 下标。 */
import { resolveMentions, type GroupMention } from "@minibot/protocol/api";

/** 把整段提及向后或向前平移，保留类型和编号。 */
export function moveMentions(items: readonly GroupMention[], shift: number): GroupMention[] {
  return items.map((item) => ({ ...item, start: item.start + shift, end: item.end + shift }));
}

/**
 * 输入法、剪贴板和候选替换都经过这里。只保留未碰到的提及，修改名字后按新文本重新识别。
 * @param caret 编辑后的光标用来区分连着两个同名提及时删掉的是哪一个
 * @param inserted 本次在选单中明确选中的人和 Bot，允许原地重选同一称呼
 */
export function editMentions(
  previous: string,
  next: string,
  selected: readonly GroupMention[] = [],
  caret?: number,
  inserted: readonly GroupMention[] = [],
): GroupMention[] {
  if (!selected.length) return [...inserted];
  const delta = next.length - previous.length;
  let oldEnd = previous.length;
  if (
    caret !== undefined &&
    caret >= delta &&
    previous.slice(caret - delta) === next.slice(caret)
  ) {
    oldEnd = caret - delta;
  } else {
    while (oldEnd > 0 && oldEnd + delta > 0 && previous[oldEnd - 1] === next[oldEnd + delta - 1])
      oldEnd--;
  }
  let start = 0;
  while (start < oldEnd && start < oldEnd + delta && previous[start] === next[start]) start++;
  const unchanged = [
    ...selected.filter((item) => item.end <= start),
    ...moveMentions(
      selected.filter((item) => item.start >= oldEnd),
      delta,
    ),
  ];
  if (!inserted.length) return unchanged;
  return [
    ...unchanged.filter((item) => item.end <= inserted[0]!.start),
    ...inserted,
    ...unchanged.filter((item) => item.start >= inserted.at(-1)!.end),
  ];
}

/** 原选择失效时提示重新选择。原文重试时也核对数量，防止新加入的 Bot 把原先没匹配的文字变成点名。 */
export function draftMentions(
  value: string,
  selected: readonly GroupMention[] | undefined,
  bots: readonly { id: string; name: string }[],
  people: readonly { id: string; name: string }[],
  retry = false,
) {
  const choices = moveMentions(selected ?? [], value.trimStart().length - value.length);
  const mentions = resolveMentions(value.trim(), bots, people, choices);
  const byStart = new Map(mentions.map((entry) => [entry.start, entry]));
  const stale =
    (retry && mentions.length !== choices.length) ||
    choices.some((entry) => {
      const current = byStart.get(entry.start);
      return (
        !current ||
        current.id !== entry.id ||
        current.kind !== entry.kind ||
        current.end !== entry.end
      );
    });
  return { mentions, stale };
}
