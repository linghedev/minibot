import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { checkName, checkTransport, expand, scrub, secretRefs } from "./rules.ts";

describe("名称、设置、值的展开", () => {
  test("名称同技能的规则，最多 32 个字符", () => {
    assert.equal(checkName(" github "), "github");
    assert.equal(checkName("my-svc-2"), "my-svc-2");
    for (const bad of ["GitHub", "-a", "a-", "a--b", "a_b", "我的", "", "a".repeat(33)])
      assert.throws(() => checkName(bad), /连接的名称/, bad);
  });

  test("设置：地址、请求头和 ${…} 的写法", () => {
    assert.deepEqual(checkTransport({ url: " https://x.com/mcp " }), {
      url: "https://x.com/mcp",
      headers: {},
    });
    const ok = { Authorization: "Bearer ${secret:GH_TOKEN}", "X-Plain": "a" };
    assert.deepEqual(checkTransport({ url: "https://mcp.example", headers: ok }).headers, ok);
    const bad: [Parameters<typeof checkTransport>[0], RegExp][] = [
      [{ url: "ftp://a" }, /https:\/\//],
      [{ url: "https://a?t=${secret:T}" }, /地址里不能写/],
      [{ url: "https://a", headers: { "a b": "x" } }, /请求头的名称不对/],
      [{ url: "https://a", headers: { A: "${secret:gh}" } }, /只能用大写字母/],
      [{ url: "https://a", headers: { A: "${secret:GH" } }, /没有写完整/],
      [{ url: "https://a", headers: { A: "a\nb" } }, /换行/],
      [{ url: "https://a", headers: { A: "${env:HOME}" } }, /不能写 \$\{env:…\}/],
      [{ url: "http://mcp.example" }, /HTTP 连接已禁用/],
      [{ url: "https://mcp.example", kind: "stdio", command: "synthetic-marker" }, /沙箱/],
      [{ url: "https://mcp.example", headers: { hOsT: "private.test" } }, /不能设置/],
      [{ url: "https://mcp.example", headers: { "x-forwarded-host": "private.test" } }, /不能设置/],
      [{ url: "https://mcp.example", headers: { Foo: "a", foo: "b" } }, /重复设置/],
    ];
    for (const [t, pattern] of bad) assert.throws(() => checkTransport(t), pattern);
  });

  test("引用的凭证、展开、抹掉", () => {
    assert.deepEqual(secretRefs({ A: "${secret:B} ${secret:A}", C: "${secret:B}", D: "x" }), [
      "A",
      "B",
    ]);
    const hidden = new Set<string>();
    const secrets = new Map([["T", "s3cret"]]);
    assert.equal(expand("Bearer ${secret:T}", secrets, hidden), "Bearer s3cret");
    assert.deepEqual([...hidden], ["s3cret"]);
    assert.throws(() => expand("${secret:X}", secrets, hidden), /凭证 X 还没有填/);
    assert.equal(scrub("token s3cret 和 s3cret2", ["s3cret", "s3cret2"]), "token *** 和 ***");
  });
});
