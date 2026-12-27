/** 在与浏览器相同的访客虚拟机中验证隔离、计算预算和事件声明。 */
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { componentContext, componentResult, defineComponent } from "@minibot/doc/sdk";
import { evaluateComponent } from "./sandbox.ts";

const wasm = readFileSync(new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm")));
test("只能读到声明的列和参数，不能访问浏览器、进程、网络或伪造动作", async () => {
  const spec = defineComponent({
    version: "1.0.0",
    description: "数量",
    inputs: ["title"],
    columns: ["amount"],
    events: ["select"],
    fallback: "暂无",
    code: '({rows})=>[{type:"value",text:String(rows[0].amount)}]',
  });
  const args = componentContext(spec, { title: "展示", secret: "密钥" }, [
    { amount: 32, private: true },
  ]);
  const input = JSON.stringify(args);
  assert.doesNotMatch(input, /private|secret/);
  const output = componentResult(spec, await evaluateComponent(wasm, spec.code!, input));
  assert.equal(output[0]!.text, "32");
  assert.deepEqual(
    await evaluateComponent(
      wasm,
      "()=>[typeof window,typeof document,typeof process,typeof fetch,typeof postMessage,typeof WebSocket]",
      input,
    ),
    Array(6).fill("undefined"),
  );
  assert.throws(() =>
    componentResult(spec, [{ type: "button", text: "不允许", event: "execute" }]),
  );
  assert.throws(() =>
    componentResult(spec, [{ type: "text", text: "标题", href: "https://example.com" }]),
  );
  await assert.rejects(evaluateComponent(wasm, "()=>{while(true){}}", "{}"));
});
