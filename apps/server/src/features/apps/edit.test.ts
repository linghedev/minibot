/** 校验增量编辑只改指定文件和唯一匹配的内容，失败后原始项目保持可重试。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { editProject } from "./edit.ts";

const current = {
  version: 2,
  summary: "第一版",
  tools: ["list"],
  files: [
    { path: "index.html", content: "<main>统计</main>" },
    { path: "server.ts", content: "旧内容" },
    { path: "style.css", content: "table {} table {}" },
  ],
};
const id = crypto.randomUUID();

test("增量替换、增加、移除和清空工具列表的处理顺序确定，保留特殊字符", () => {
  const next = editProject(current, {
    action: "edit",
    id,
    files: [
      { path: "server.ts", content: "更新后的内容" },
      { path: "client.js", content: "start()" },
    ],
    remove: ["style.css"],
    changes: [
      { path: "index.html", before: "统计", after: "账单" },
      { path: "index.html", before: "账单", after: "$& $1" },
    ],
  });
  assert.deepEqual(next.files, [
    { path: "index.html", content: "<main>$& $1</main>" },
    { path: "server.ts", content: "更新后的内容" },
    { path: "client.js", content: "start()" },
  ]);
  assert.deepEqual(next.tools, ["list"]);
  assert.deepEqual(editProject(current, { action: "edit", id, tools: [] }).tools, []);
  assert.deepEqual(
    editProject(current, { action: "preview", id, files: next.files }).files,
    next.files,
  );
});

test("拒绝过期、歧义、文件缺失以及合并后超出上限的编辑", () => {
  const copy = structuredClone(current);
  assert.throws(
    () => editProject(current, { action: "edit", id, baseVersion: 1, tools: [] }),
    /最新源码/,
  );
  for (const before of ["table", "不存在"])
    assert.throws(
      () =>
        editProject(current, {
          action: "edit",
          id,
          changes: [{ path: "style.css", before, after: "" }],
        }),
      /唯一匹配/,
    );
  assert.throws(
    () => editProject(current, { action: "edit", id, remove: ["missing.ts"] }),
    /不存在/,
  );
  assert.throws(
    () =>
      editProject(current, {
        action: "edit",
        id,
        files: ["a.ts", "b.ts"].map((path) => ({ path, content: "a".repeat(256 * 1024) })),
      }),
    /大小限制/,
  );
  assert.deepEqual(current, copy);
});
