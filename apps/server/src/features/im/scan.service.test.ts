/** 扫码和验证码都由发起授权的成员持有。只模拟平台响应，不实际申请机器人。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { imCredentialsSchema } from "@minibot/protocol/api";
import { createScans } from "./scan.service.ts";
import { registerDevice } from "./device.ts";

test(
  "微信验证码不跨成员，重复轮询只保存一次凭证，网页拿不到设备令牌",
  { timeout: 7000 },
  async (t) => {
    t.mock.method(globalThis, "fetch", async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith("get_bot_qrcode"))
        return Response.json({
          qrcode: "device-code",
          qrcode_img_content: "https://liteapp.weixin.qq.com/q/demo",
        });
      assert.equal(u.searchParams.get("qrcode"), "device-code");
      if (!u.searchParams.has("verify_code")) return Response.json({ status: "need_verifycode" });
      assert.equal(u.searchParams.get("verify_code"), "123456");
      return Response.json({
        status: "confirmed",
        ilink_bot_id: "bot",
        bot_token: "private-token",
      });
    });
    let saves = 0;
    const scans = createScans(async (botId, c, memberId) => {
      assert.equal(botId, "assistant");
      assert.equal(memberId, "owner");
      assert.deepEqual(c, {
        platform: "weixin",
        fields: {
          BOT_ID: "bot",
          TOKEN: "private-token",
          BASE_URL: "https://ilinkai.weixin.qq.com",
        },
      });
      saves++;
      return {
        id: "app",
        name: "微信",
        botId,
        platform: c.platform,
        state: "connecting",
        bound: false,
        places: [],
      };
    });
    t.after(() => scans.close());
    const code = await scans.start("assistant", "owner", "weixin");
    assert.ok(!JSON.stringify(code).includes("device-code"));
    await assert.rejects(scans.poll(code.id, "other"), /过期/);
    await wait(0);
    assert.equal((await scans.poll(code.id, "owner")).needsPin, true);
    assert.throws(() => scans.verify(code.id, "other", "000000"), /过期/);
    scans.verify(code.id, "owner", "123456");
    for (let i = 0; i < 100; i++) {
      const pair = await Promise.all([scans.poll(code.id, "owner"), scans.poll(code.id, "owner")]);
      if (pair[0].app) {
        assert.deepEqual(pair[0], pair[1]);
        assert.ok(!JSON.stringify(pair).includes("private-token"));
        break;
      }
      await wait(25);
    }
    assert.equal(saves, 1);
    await assert.rejects(scans.poll(code.id, "owner"), /过期/);
  },
);

test("钉钉和企微扫码完成后返回与手动配置相同的凭证字段", { timeout: 8000 }, async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/init")) return Response.json({ errcode: 0, nonce: "challenge" });
    if (u.pathname.endsWith("/begin")) {
      assert.equal(JSON.parse(String(init.body)).nonce, "challenge");
      return Response.json({
        errcode: 0,
        device_code: "device",
        verification_uri_complete: "https://open.dingtalk.com/q/demo",
        interval: 2,
      });
    }
    if (u.pathname.endsWith("/poll")) {
      assert.equal(JSON.parse(String(init.body)).device_code, "device");
      return Response.json({
        errcode: 0,
        status: "SUCCESS",
        client_id: "ding",
        client_secret: "secret",
      });
    }
    if (u.pathname.endsWith("/generate"))
      return Response.json({
        data: { scode: "s", auth_url: "https://work.weixin.qq.com/confirm" },
      });
    assert.equal(u.searchParams.get("scode"), "s");
    return Response.json({
      data: { status: "success", bot_info: { botid: "wx", secret: "secret" } },
    });
  });
  const signal = new AbortController().signal;
  const [ding, wx] = await Promise.all(
    (["dingtalk", "wecom"] as const).map((key) =>
      registerDevice(
        key,
        signal,
        (q) => assert.ok(q.expireIn > 0),
        async () => "",
      ),
    ),
  );
  assert.deepEqual(imCredentialsSchema.parse(ding), {
    platform: "dingtalk",
    fields: { DINGTALK_CLIENT_ID: "ding", DINGTALK_CLIENT_SECRET: "secret" },
  });
  assert.deepEqual(imCredentialsSchema.parse(wx), {
    platform: "wecom",
    fields: { WECOM_BOT_ID: "wx", WECOM_SECRET: "secret" },
  });
});
