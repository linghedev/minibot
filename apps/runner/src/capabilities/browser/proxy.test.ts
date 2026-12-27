/** 测试 HTTPS 隧道先检查 origin 和整组 DNS 地址，再用已核对的 IP 连接。所有套接字只使用本地测试服务。 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { test } from "node:test";
import { startBrowserProxy } from "./proxy.ts";

test("设备代理拒绝明文、跨 origin 和混有内网的 DNS，应答变化时会重新核对", async (t) => {
  const peer = createServer((socket) => socket.pipe(socket));
  t.after(() => new Promise<void>((resolve) => peer.close(() => resolve())));
  peer.listen(0, "127.0.0.1");
  await once(peer, "listening");
  const address = peer.address();
  assert.ok(address && typeof address !== "string");
  const resolved: string[] = [];
  const dialed: { address: string; port: number }[] = [];
  const proxy = await startBrowserProxy(
    new Set(["https://browser-fixture.example.com:8443"]),
    {
      async resolve(hostname) {
        resolved.push(hostname);
        return resolved.length === 2
          ? [{ address: "93.184.216.34", family: 4 }]
          : [
              { address: "93.184.216.34", family: 4 },
              { address: "::1", family: 6 },
            ];
      },
      connect(target, port) {
        dialed.push({ address: target.address, port });
        return connect({ host: "127.0.0.1", port: address.port });
      },
    },
    true,
  );
  t.after(() => proxy.close());
  const host = "browser-fixture.example.com";

  async function request(line: string, tunnel = false) {
    const client = connect({ host: "127.0.0.1", port: proxy.port });
    try {
      await once(client, "connect");
      const response = once(client, "data");
      client.write(`${line} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
      const [head] = await response;
      assert.ok(Buffer.isBuffer(head));
      if (tunnel) {
        assert.match(head.toString(), /200 Connection Established/);
        const echo = once(client, "data");
        client.write("fixture");
        assert.deepEqual((await echo)[0], Buffer.from("fixture"));
        const closed = once(client, "close");
        await proxy.close();
        await closed;
      } else {
        assert.match(head.toString(), /403 Forbidden/);
      }
    } finally {
      client.destroy();
    }
  }

  await request(`GET http://${host}:8443/`);
  await request(`CONNECT ${host}:443`);
  await request(`CONNECT unlisted.example.com:8443`);
  await request(`CONNECT ${host}:8443`);
  await request(`CONNECT ${host}:8443`, true);
  assert.deepEqual(resolved, [host, host]);
  assert.deepEqual(dialed, [{ address: "93.184.216.34", port: 8443 }]);
});
