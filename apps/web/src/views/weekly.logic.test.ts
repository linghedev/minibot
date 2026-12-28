/** 同一时刻在团队里可能已经跨周，导出链接需要能在站外打开。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { paths } from "#lib/paths.ts";
import { markdown, monday, range } from "./weekly.logic.ts";

test("团队周一起算，日期跨年", () => {
  const now = new Date("2026-12-27T16:01:00Z");
  assert.equal(monday("Asia/Shanghai", now), "2026-12-28");
  assert.equal(monday("UTC", now), "2026-12-21");
  assert.equal(range("2026-12-28"), "2026-12-28 至 2027-01-03");
});
test("导出保留手工条目、消息锚点、文件和版本链接", () => {
  const md = markdown(
    {
      start: "2026-12-28",
      id: "r",
      author: "林",
      createdAt: 0,
      items: [
        { section: "下周跟进", text: "复查" },
        { section: "本周完成", text: "更新", source: { kind: "bot", id: "b", message: "m" } },
        { section: "本周完成", text: "发布", source: { kind: "doc", id: "d", seq: 2 } },
        { section: "本周完成", text: "交付", source: { kind: "file", id: "f" } },
      ],
    },
    paths(""),
    "https://team.example",
  );
  assert.ok(md.includes("[对话](https://team.example/bots/b?message=m)"));
  assert.ok(md.includes("[文档](https://team.example/docs/d?seq=2)"));
  assert.ok(md.includes("[文件](https://team.example/api/files/f)"));
  assert.ok(md.endsWith("## 下周跟进\n\n- 复查\n"));
});
