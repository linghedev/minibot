import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fileAction,
  fileUrl,
  formatFileSize,
  groupByDay,
  HTML_PREVIEW_SANDBOX,
  splitName,
} from "./files.ts";

test("HTML 预览的沙箱：脚本能运行，但永远不给同源权限，也不能把整个页面跳走、弹对话框", () => {
  const flags = HTML_PREVIEW_SANDBOX.split(" ");
  assert.ok(flags.includes("allow-scripts"));
  for (const flag of [
    "allow-same-origin",
    "allow-top-navigation",
    "allow-top-navigation-by-user-activation",
    "allow-modals",
  ])
    assert.ok(!flags.includes(flag), flag);
});

test("文件的地址：下载和预览", () => {
  assert.equal(fileUrl("a b"), "/api/files/a%20b");
  assert.equal(fileUrl("f1", true), "/api/files/f1?inline=1");
});

test("点文件的动作：页面内预览、PDF 用浏览器默认方式打开、其余下载", () => {
  assert.equal(fileAction({ preview: "markdown" }), "preview");
  assert.equal(fileAction({ preview: "html" }), "preview");
  assert.equal(fileAction({ preview: "image" }), "preview");
  assert.equal(fileAction({ preview: "text" }), "preview");
  assert.equal(fileAction({ preview: "pdf" }), "pdf");
  assert.equal(fileAction({}), "download");
});

test("文件大小的写法", () => {
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(48 * 1024), "48 KB");
  assert.equal(formatFileSize(3.2 * 1024 * 1024), "3.2 MB");
  assert.equal(formatFileSize(1.2 * 1024 ** 3), "1.2 GB");
});

test("文件名拆成主体和扩展名", () => {
  assert.deepEqual(splitName("weekly-report.md"), { base: "weekly-report", ext: ".md" });
  assert.deepEqual(splitName("a.tar.gz"), { base: "a.tar", ext: ".gz" });
  assert.deepEqual(splitName(".env"), { base: ".env", ext: "" });
  assert.deepEqual(splitName("Makefile"), { base: "Makefile", ext: "" });
});

test("按今天、本周（周一起，不含今天）、更早分组，按团队时区算", () => {
  // 2026-12-18 是周五；上海时间 10:00
  const now = Date.parse("2026-12-18T02:00:00Z");
  const items = [
    Date.parse("2026-12-18T01:00:00Z"), // 今天 09:00
    Date.parse("2026-12-17T15:30:00Z"), // 上海 12-17 23:30 → 本周
    Date.parse("2026-12-14T00:00:00Z"), // 周一 08:00 → 本周
    Date.parse("2026-12-13T15:00:00Z"), // 周日 23:00 → 更早
  ];
  const groups = groupByDay(items, (t) => t, now, "Asia/Shanghai");
  assert.deepEqual(
    groups.map((g) => [g.group, g.items.length]),
    [
      ["today", 1],
      ["week", 2],
      ["earlier", 1],
    ],
  );
  // 同一时刻在 UTC 里是另一天
  assert.deepEqual(
    groupByDay([Date.parse("2026-12-17T20:00:00Z")], (t) => t, now, "UTC").map((g) => g.group),
    ["week"],
  );
  assert.deepEqual(
    groupByDay([Date.parse("2026-12-17T20:00:00Z")], (t) => t, now, "Asia/Shanghai").map(
      (g) => g.group,
    ),
    ["today"],
  );
  // 周一当天，本周是空的
  const monday = Date.parse("2026-12-14T02:00:00Z");
  assert.deepEqual(
    groupByDay([Date.parse("2026-12-13T02:00:00Z")], (t) => t, monday, "Asia/Shanghai").map(
      (g) => g.group,
    ),
    ["earlier"],
  );
});
