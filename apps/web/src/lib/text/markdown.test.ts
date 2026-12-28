import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBlocks, parseInline } from "./markdown.ts";

test("空行分隔段落，段内换行保留", () => {
  assert.deepEqual(parseBlocks("第一行\n第二行\n\n第二段"), [
    { kind: "paragraph", text: "第一行\n第二行" },
    { kind: "paragraph", text: "第二段" },
  ]);
});

test("标题保留层级，可以紧跟正文，井号和文字之间需要空格", () => {
  assert.deepEqual(parseBlocks("开头\n## 计划\n### 本周\n###### 备注\n#标签\n####### 结尾"), [
    { kind: "paragraph", text: "开头" },
    { kind: "heading", level: 2, text: "计划" },
    { kind: "heading", level: 3, text: "本周" },
    { kind: "heading", level: 6, text: "备注" },
    { kind: "paragraph", text: "#标签\n####### 结尾" },
  ]);
});

test("列表、标题、代码块、表格", () => {
  const source = [
    "# 会议纪要",
    "- nginx 1.24",
    "- 备份脚本",
    "1. 清理日志",
    "```",
    "df -h",
    "| 不是表格",
    "```",
    "| 分区 | 用量 |",
    "|---|---|",
    "| / | 61% |",
  ].join("\n");
  assert.deepEqual(parseBlocks(source), [
    { kind: "heading", level: 1, text: "会议纪要" },
    { kind: "list", ordered: false, items: [{ text: "nginx 1.24" }, { text: "备份脚本" }] },
    { kind: "list", ordered: true, items: [{ text: "清理日志" }] },
    { kind: "code", text: "df -h\n| 不是表格" },
    { kind: "table", head: ["分区", "用量"], rows: [["/", "61%"]] },
  ]);
});

test("没写完的代码块读到最后", () => {
  assert.deepEqual(parseBlocks("```\ntail -f"), [{ kind: "code", text: "tail -f" }]);
});

test("行内的加粗、代码和提及", () => {
  assert.deepEqual(parseInline("@db-01 看看 **/var/log** 和 `df -h`，@财务电脑。"), [
    { kind: "mention", name: "db-01" },
    { kind: "text", text: " 看看 " },
    { kind: "bold", text: "/var/log" },
    { kind: "text", text: " 和 " },
    { kind: "code", text: "df -h" },
    { kind: "text", text: "，" },
    { kind: "mention", name: "财务电脑" },
    { kind: "text", text: "。" },
  ]);
});

test("加粗里可以有单个的 *，紧挨空白的 ** 不算加粗", () => {
  assert.deepEqual(parseInline("**每分钟一次（cron * * * * *）。** 和 **短**"), [
    { kind: "bold", text: "每分钟一次（cron * * * * *）。" },
    { kind: "text", text: " 和 " },
    { kind: "bold", text: "短" },
  ]);
  assert.deepEqual(parseInline("a ** b ** c"), [{ kind: "text", text: "a ** b ** c" }]);
});

test("邮箱里的 @ 不算提及", () => {
  assert.deepEqual(parseInline("发给 ops@example.com"), [
    { kind: "text", text: "发给 ops@example.com" },
  ]);
});

test("列表项缩进的续行并进这一项，隔着空行的是这一项的第二段；不缩进的文字结束列表", () => {
  const source = [
    "- 磁盘：/ 用了 61%",
    "  主要是 /var/log 占的",
    "- 内存正常",
    "",
    "  swap 没有用到",
    "总结在这里",
  ].join("\n");
  assert.deepEqual(parseBlocks(source), [
    {
      kind: "list",
      ordered: false,
      items: [
        { text: "磁盘：/ 用了 61%\n主要是 /var/log 占的" },
        { text: "内存正常\n\nswap 没有用到" },
      ],
    },
    { kind: "paragraph", text: "总结在这里" },
  ]);
});

test("有序列表：项之间隔着空行仍是一个列表，编号从第一项开始，续行不打断编号", () => {
  const source = [
    "1. 停服务",
    "   systemctl stop nginx",
    "",
    "2. 清日志",
    "",
    "说明",
    "",
    "3. 重启",
  ].join("\n");
  assert.deepEqual(parseBlocks(source), [
    {
      kind: "list",
      ordered: true,
      items: [{ text: "停服务\nsystemctl stop nginx" }, { text: "清日志" }],
    },
    { kind: "paragraph", text: "说明" },
    { kind: "list", ordered: true, start: 3, items: [{ text: "重启" }] },
  ]);
});

test("嵌套一层的列表挂在上一项下面，更深的并进这一层，内容不丢", () => {
  const source = [
    "1. 检查磁盘",
    "   - /：61%",
    "     日志占了大头",
    "   - /data：85%",
    "       - 更深的一层",
    "2. 检查内存",
    "- 不同种类的列表另起一个",
  ].join("\n");
  assert.deepEqual(parseBlocks(source), [
    {
      kind: "list",
      ordered: true,
      items: [
        {
          text: "检查磁盘",
          sub: { ordered: false, items: ["/：61%\n日志占了大头", "/data：85%", "更深的一层"] },
        },
        { text: "检查内存" },
      ],
    },
    { kind: "list", ordered: false, items: [{ text: "不同种类的列表另起一个" }] },
  ]);
});

test("单独一行的图片是一块，夹在段落中间时把段落分开", () => {
  assert.deepEqual(
    parseBlocks("近 24 小时 CPU：\n![CPU 曲线](/api/files/f1?inline=1)\n峰值在 3 点。"),
    [
      { kind: "paragraph", text: "近 24 小时 CPU：" },
      { kind: "image", alt: "CPU 曲线", src: "/api/files/f1?inline=1" },
      { kind: "paragraph", text: "峰值在 3 点。" },
    ],
  );
  assert.deepEqual(parseBlocks("  ![]( https://example.com/a.png )  "), [
    { kind: "image", alt: "", src: "https://example.com/a.png" },
  ]);
});

test("夹在文字、列表里的图片，带标题的、地址有空格的，都按文字处理", () => {
  for (const source of [
    "看这张 ![图](/api/files/f1) 就知道",
    '![图](/api/files/f1 "标题")',
    "![图](/api/files/有 空格.png)",
  ])
    assert.deepEqual(parseBlocks(source), [{ kind: "paragraph", text: source }], source);
  assert.deepEqual(parseBlocks("- ![图](/api/files/f1)"), [
    { kind: "list", ordered: false, items: [{ text: "![图](/api/files/f1)" }] },
  ]);
});

test("决策来源只识别站内消息与决策锚点", () => {
  assert.deepEqual(parseInline("[原讨论](/chats/abc?message=123)"), [
    { kind: "source", text: "原讨论", href: "/chats/abc?message=123" },
  ]);
  assert.equal(parseInline("[原讨论](//example.org)")[0]?.kind, "text");
});

test("每个代码块分别保留语言和缩进", () => {
  assert.deepEqual(parseBlocks("```yaml config.yml\n  port: 80\n```\n```sh\npwd\n```"), [
    { kind: "code", language: "yaml", text: "  port: 80" },
    { kind: "code", language: "sh", text: "pwd" },
  ]);
});
