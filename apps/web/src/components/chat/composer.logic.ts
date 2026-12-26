/** 输入框的 @ 提及。根据光标位置识别提及，并用选中的 Bot 名称替换。 */

/** 光标前正在输入的提及。`start` 是 `@` 的位置，`query` 是 `@` 和光标之间的文字。 */
export type ActiveMention = { start: number; query: string };

/**
 * 找出光标前正在输入的提及：`@` 在开头或空白之后，且 `@` 到光标之间没有空白。
 * @returns 不在输入提及时返回 undefined
 */
export function activeMention(value: string, caret: number): ActiveMention | undefined {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]!))) return undefined;
  const query = before.slice(at + 1);
  return /\s/.test(query) ? undefined : { start: at, query };
}

/**
 * 用选中的名称替换正在输入的提及，后面补一个空格。
 * @returns 替换后的文字和新的光标位置
 */
export function applyMention(value: string, caret: number, mention: ActiveMention, name: string) {
  const insert = `@${name} `;
  return {
    value: value.slice(0, mention.start) + insert + value.slice(caret),
    caret: mention.start + insert.length,
  };
}
