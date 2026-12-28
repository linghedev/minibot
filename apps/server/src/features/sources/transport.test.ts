/** 对固定域、重定向、流式体积、终止和错误脱敏的检查。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RESULT_TEXT_MAX } from "@minibot/protocol";
import { cleanData, describeSource } from "./data.ts";
import { createSourceHttp } from "./transport.ts";

const url = new URL("https://api.github.com/repos/org/example/issues/1");

test("不向非平台 HTTPS 地址、其他端口或包含用户信息的地址发送请求", async () => {
  let calls = 0;
  const http = createSourceHttp(async () => {
    calls++;
    return Response.json({});
  });
  for (const unsafe of [
    "https://127.0.0.1",
    "http://api.github.com",
    "https://api.github.com:8443",
    "https://open.feishu.cn.example.com",
    "https://user@open.feishu.cn",
  ])
    await assert.rejects(http(new URL(unsafe)), /不支持/);
  assert.equal(calls, 0);
});

test("重定向、平台限流、权限与网络错误不回显返回正文、请求地址和凭证", async () => {
  const secret = "sensitive-example";
  for (const [status, headers, reason] of [
    [302, { location: "https://example.org/?token=" + secret }, /重定向/],
    [429, {}, /限制/],
    [403, { "x-ratelimit-remaining": "0" }, /限制/],
    [403, { "retry-after": "30" }, /限制/],
    [404, {}, /公开/],
    [500, {}, /暂时不可用/],
  ] as const) {
    let calls = 0;
    const http = createSourceHttp(async (_input, init) => {
      calls++;
      assert.equal(init?.redirect, "manual");
      return new Response(secret, { status, headers });
    });
    await assert.rejects(http(url), (err: Error) => {
      assert.match(err.message, reason);
      assert.ok(!err.message.includes(secret));
      return true;
    });
    assert.equal(calls, 1);
  }
  await assert.rejects(
    createSourceHttp(async () => {
      throw new Error(secret);
    })(url),
    { message: "连接业务来源失败，请检查网络后重试。" },
  );
  await assert.rejects(createSourceHttp(async () => new Response(secret))(url), /格式不对/);
  await assert.rejects(
    createSourceHttp(async () => new Response(new Uint8Array([0xff])))(url),
    /格式不对/,
  );
});

test("飞书授权失败提示重新接入，资料权限不足提示核对资源共享", async () => {
  const api = "https://open.feishu.cn/open-apis/";
  const resource = new URL(api + "docx/v1/documents/doc/raw_content");
  const auth = new URL(api + "auth/v3/tenant_access_token/internal");
  const forbidden = createSourceHttp(async () => new Response("上游说明", { status: 403 }));
  await assert.rejects(forbidden(auth), /重新接入飞书/);
  await assert.rejects(forbidden(resource), /读取权限/);
  await assert.rejects(
    createSourceHttp(async () => new Response("", { status: 401 }))(resource),
    /重新接入飞书/,
  );
});

test("提前检查长度，流式字节和所有分页共用的总量也受限", async () => {
  const big = 2 * 1024 * 1024;
  await assert.rejects(
    createSourceHttp(
      async () => new Response("{}", { headers: { "content-length": String(big + 1) } }),
    )(url),
    /内容过多/,
  );
  let cancelled = false;
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(big));
        controller.enqueue(new Uint8Array(1));
      },
      cancel() {
        cancelled = true;
      },
    }),
  );
  await assert.rejects(createSourceHttp(async () => response)(url), /内容过多/);
  assert.ok(cancelled);
  const paged = createSourceHttp(async () => Response.json("a".repeat(big - 3)));
  await paged(url);
  await paged(url);
  await assert.rejects(paged(url), /内容过多/);
});

test("任务中断和超时都会终止读取，同次翻页不重置截止时间", async (t) => {
  const cancelled = new AbortController();
  cancelled.abort(new Error("内部异常"));
  let calls = 0;
  await assert.rejects(
    createSourceHttp(async () => {
      calls++;
      return Response.json({});
    }, cancelled.signal)(url),
    /已停止/,
  );
  assert.equal(calls, 0);
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, "timeout", (ms: number) => {
    assert.equal(ms, 15000);
    return deadline.signal;
  });
  const http = createSourceHttp(async (_url, init) => {
    assert.equal(init?.signal, deadline.signal);
    if (++calls === 2) deadline.abort();
    return Response.json({});
  });
  await http(url);
  await assert.rejects(http(url), /超时/);
  assert.equal(timeout.mock.callCount(), 1);
});

test("仅展示有上限的脱敏摘录，隐藏链接和敏感字段且不截断一半的表情", () => {
  const result = cleanData(
    {
      link: "https://github.com/team/project/issues/1",
      fields: {
        token: "sample-authority",
        密码: "sample-password",
        private_key: "sample-key",
        标头: "Authorization: Basic sample-header",
        下载: "/files/demo?X-Amz-Signature=sample-signature&expires=60",
        普通: "任意内容 sample-raw Authorization: Bearer sample-token https://x.org/?secret=sample-link",
      },
      items: [{ id: "rec0", fields: { 正文: "ghp_0123456789abcdefg\n" + "📚".repeat(10000) } }],
    },
    ["sample-raw"],
  );
  const text = describeSource(result);
  assert.ok(text.length <= RESULT_TEXT_MAX);
  assert.match(text, /任意内容/);
  assert.match(text, /只展示部分/);
  assert.doesNotMatch(text, /sample-|ghp_|x.org|X-Amz-Signature|\p{Cs}/u);
  assert.ok(String(result.items?.[0]?.fields.正文).length > RESULT_TEXT_MAX);
});
