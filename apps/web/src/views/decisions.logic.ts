/** 日期范围按成员本地日历计算，导出复用列表顺序和筛选结果。 */
import type { Decision } from "@minibot/protocol/api";

/** 本地日期可直接与日期输入框比较。 */
export function day(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** 即使替代项不在当前筛选范围内，也写出它的结论。 */
export function markdown(rows: Decision[], all: Decision[], origin: string) {
  return [
    "# 团队决策记录",
    ...rows.map((d) =>
      [
        "## " + d.project + " · " + d.conclusion,
        day(d.createdAt) +
          " · " +
          (d.replacedBy ? "已推翻" : "有效") +
          " · 拍板人 " +
          d.maker +
          " · 确认人 " +
          d.confirmedBy,
        d.reason,
        d.replacedBy
          ? "替代决策 · " +
            all.find((x) => x.id === d.replacedBy)?.conclusion +
            " (" +
            origin +
            "/decisions#" +
            d.replacedBy +
            ")"
          : "",
        d.source ? "[原讨论](" + origin + d.source + ")" : "原讨论已删除",
        ...d.links.map((link) => "<" + link + ">"),
      ]
        .filter(Boolean)
        .join("\n\n"),
    ),
  ].join("\n\n");
}
