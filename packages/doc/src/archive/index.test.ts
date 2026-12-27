/** 验证归档内没有宿主动作和身份，摘要校验先于业务读取。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { zipSync, strToU8 } from "fflate";
import { launchReport } from "#examples";
import { compileDoc } from "#authoring/compile";
import { offlineHtml, packDoc, unpackDoc } from "./index.ts";

test("离线往返保留节点、行和公式，去掉执行者和运行能力", async () => {
  const doc = compileDoc(launchReport, "secretId");
  doc.datasets.tasks!.source = "source-secret";
  const bytes = await packDoc(doc);
  const read = await unpackDoc(bytes, "copy");
  assert.equal(read.docId, "copy");
  assert.deepEqual(read.nodes, doc.nodes);
  assert.deepEqual(read.datasets.tasks!.rows, doc.datasets.tasks!.rows);
  assert.deepEqual(read.formulas, doc.formulas);
  assert.equal(read.actions.release?.disabled, true);
  assert.doesNotMatch(new TextDecoder().decode(bytes), /source-secret|secretId|核实验收/);
  const changed = new Uint8Array(bytes);
  const index = Buffer.from(bytes).indexOf("rotate");
  changed[index] = 100;
  await assert.rejects(unpackDoc(changed), /摘要/);
  await assert.rejects(unpackDoc(zipSync({ "../bad": strToU8("x") }, { level: 0 })), /路径/);
  await assert.rejects(unpackDoc(new Uint8Array(17 * 1024 * 1024)));
});
test("离线 HTML 中恶意标题不能关闭数据块", () => {
  const doc = compileDoc({ ...launchReport, title: "</script><script>alert(1)</script>" });
  const html = offlineHtml(doc, { script: "", style: "" });
  assert.equal(html.match(/<script\b/g)?.length, 2);
  assert.doesNotMatch(html, /<script>alert/);
});
