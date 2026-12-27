/** 用隔离的 Chromium 和合成 HTTPS 页面验证 Browser Use。测试代理把已核对的地址接到本机测试服务。 */
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import https from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startLocalMcp } from "#runtime/local-mcp.ts";
import { runProcess } from "#runtime/process.ts";
import { startBrowserProxy } from "./proxy.ts";
import { browserSessionService } from "./session.ts";

const python = process.env.MINIBOT_TEST_BROWSER_PYTHON;
const chromium = process.env.MINIBOT_TEST_CHROMIUM;
const hostname = "browser-fixture.example.com";
const origin = `https://${hostname}`;
type Element = { ref: string; role: string; name: string };
type Tab = { tab: number; url: string; active: boolean };

test(
  "真实 Chromium 执行私有浏览器操作，并拦截未授权的页面资源",
  {
    skip: !python || !chromium,
    timeout: 75_000,
  },
  async (t) => {
    assert.ok(python && chromium);
    const dir = await mkdtemp(join(tmpdir(), "minibot-browser-fixture-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const savedHome = process.env.MINIBOT_HOME;
    process.env.MINIBOT_HOME = join(dir, "runner");
    t.after(() => {
      if (savedHome === undefined) delete process.env.MINIBOT_HOME;
      else process.env.MINIBOT_HOME = savedHome;
    });
    const { browserUseDriver } = await import("./browser-use.ts");
    const { workspaceDir, writeWorkspaceFile } = await import("#machine/workspace.ts");
    await runProcess({
      command: "/usr/bin/openssl",
      args: [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        `/CN=${hostname}`,
        "-keyout",
        "fixture-key.pem",
        "-out",
        "fixture-cert.pem",
      ],
      cwd: dir,
      env: { PATH: "/usr/bin:/bin" },
    });
    const cert = await readFile(join(dir, "fixture-cert.pem"));
    const pin = new X509Certificate(cert).publicKey.export({ format: "der", type: "spki" });
    const spki = createHash("sha256").update(pin).digest("base64");
    const executable = join(dir, "chromium-fixture");
    const quoted = `'${chromium.replaceAll("'", "'\\''")}'`;
    await writeFile(
      executable,
      `#!/bin/sh\nexec ${quoted} --ignore-certificate-errors-spki-list=${spki} "$@"\n`,
      { mode: 0o700 },
    );

    const hits: string[] = [];
    const scriptRead = new AbortController();
    const stalled = new AbortController();
    let address: { port: number };
    const server = https.createServer(
      { cert, key: await readFile(join(dir, "fixture-key.pem")) },
      (req, res) => {
        hits.push(`${req.method} ${req.url}`);
        switch (req.url) {
          case "/script-read":
            scriptRead.abort();
            res.writeHead(204).end();
            return;
          case "/stall":
            stalled.abort();
            return;
          case "/redirect":
            res.writeHead(302, { location: "https://unlisted.example.com/redirected" }).end();
            return;
          case "/document":
            res
              .writeHead(200, {
                "content-type": "text/plain",
                "content-disposition": 'attachment; filename="fixture.txt"',
              })
              .end("synthetic download\n");
            return;
          case "/":
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html>
          <meta charset="utf-8"><title>Browser fixture</title>
          <h1>测试页面</h1><input aria-label="普通输入" oninput="document.querySelector('output').textContent=this.value">
          <button onclick="document.querySelector('output').textContent='已点击'">确认</button>
          <output>初始状态</output><input aria-label="上传" type="file" onchange="
            this.files[0].text().then(text=>document.querySelector('output').textContent=text)">
          <a href="/document">下载样例</a>
          <a href="file:///minibot-browser-fixture/no-such-file">本机文件</a>
          <div style="position:absolute;top:2000px"><button>屏幕外按钮</button></div>
          <img src="https://unlisted.example.com/asset">
          <img src="https://127.0.0.1:${address.port}/loopback">
          <img src="/readable">
          <script>
            fetch('http://${hostname}/unencrypted').catch(()=>{});
            fetch('/script-read').catch(()=>{});
            for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
              fetch('/write', {method, body:'fixture'}).catch(()=>{});
            new WebSocket('wss://' + location.host + '/socket').onerror = function() {};
          </script>`);
            return;
          default:
            res.writeHead(204).end();
        }
      },
    );
    server.on("upgrade", (req, socket) => {
      hits.push(`upgrade ${req.url}`);
      socket.destroy();
    });
    t.after(() => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const bound = server.address();
    assert.ok(bound && typeof bound !== "string");
    address = bound;

    const roots: string[] = [];
    const resolutions: string[] = [];
    const origins = new Set([origin]);
    function browser(allowActions: boolean) {
      return browserSessionService(
        browserUseDriver(
          {
            botId: "browser-fixture",
            python: python!,
            browserExecutable: executable,
            origins,
            allowActions,
          },
          {
            startLocalMcp(options, signal) {
              roots.push(options.cwd);
              return startLocalMcp(options, signal);
            },
            startBrowserProxy(allowed) {
              return startBrowserProxy(allowed, {
                async resolve(host) {
                  resolutions.push(host);
                  return [{ address: "93.184.216.34", family: 4 }];
                },
                connect({ address: resolved }, port) {
                  assert.equal(resolved, "93.184.216.34");
                  assert.equal(port, 443);
                  return connect({ host: "127.0.0.1", port: address.port });
                },
              });
            },
          },
        ),
        origins,
        allowActions,
      );
    }

    const readOnly = browser(false);
    t.after(() => readOnly.close());
    const didRead = once(scriptRead.signal, "abort");
    await readOnly.execute({ op: "navigate", url: origin });
    const read = await readOnly.execute({ op: "snapshot" });
    await didRead;
    assert.match(read.text, /测试页面/);
    await assert.rejects(readOnly.execute({ op: "click", ref: "0000000000000000-1" }), /未授权/);
    assert.ok(hits.includes("GET /readable"));
    assert.ok(hits.includes("GET /script-read"));
    assert.deepEqual(
      hits.filter((hit) => /\/write|upgrade|loopback|unencrypted|redirected/.test(hit)),
      [],
    );
    await assert.rejects(
      readOnly.execute({ op: "navigate", url: `${origin}/redirect` }),
      /未能打开|不可用/,
    );
    // Chromium 可能在下一条命令发出之后才通知错误页地址。新导航仍须留在有效的标签页。
    const remaining = JSON.parse((await readOnly.execute({ op: "tabs" })).text) as Tab[];
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0]?.active, true);
    assert.equal(remaining[0]?.url, "about:blank");
    await readOnly.execute({ op: "navigate", url: origin });
    assert.match((await readOnly.execute({ op: "snapshot" })).text, /测试页面/);
    await assert.rejects(
      readOnly.execute({ op: "navigate", url: `${origin}/redirect` }),
      /未能打开|不可用/,
    );
    const abort = new AbortController();
    const waiting = once(stalled.signal, "abort");
    const interrupted = assert.rejects(
      readOnly.execute({ op: "navigate", url: `${origin}/stall` }, abort.signal),
      /浏览器操作已取消/,
    );
    await waiting;
    abort.abort();
    await interrupted;
    await readOnly.close();
    await assert.rejects(stat(roots[0]!), { code: "ENOENT" });

    const write = browser(true);
    t.after(() => write.close());
    const first = new AbortController();
    await write.execute({ op: "navigate", url: origin }, first.signal);
    first.abort();
    async function element(name: string): Promise<Element> {
      const result = await write.execute({ op: "snapshot" });
      const { elements } = JSON.parse(result.text) as { elements: Element[] };
      const item = elements.find((candidate) => candidate.name === name);
      assert.ok(item, result.text);
      return item;
    }
    const initial = await write.execute({ op: "snapshot" });
    assert.doesNotMatch(initial.text, /"name":"屏幕外按钮"/);
    await assert.rejects(
      write.execute({ op: "click", ref: (await element("本机文件")).ref }),
      /不属于已授权的 HTTPS 站点/,
    );
    const click = await element("确认");
    await write.execute({ op: "click", ref: click.ref });
    await assert.rejects(write.execute({ op: "click", ref: click.ref }), /元素引用已失效/);
    assert.match((await write.execute({ op: "snapshot" })).text, /已点击/);
    await write.execute({ op: "input", ref: (await element("普通输入")).ref, text: "sample" });
    assert.match((await write.execute({ op: "snapshot" })).text, /sample/);

    const screen = await write.execute({ op: "screenshot" });
    assert.equal(screen.images?.[0]?.mime, "image/jpeg");
    assert.equal(
      Buffer.from(screen.images[0].data, "base64").subarray(0, 3).toString("hex"),
      "ffd8ff",
    );
    await write.execute({ op: "scroll", direction: "down", pixels: 1500 });
    await element("屏幕外按钮");
    await write.execute({ op: "scroll", direction: "up", pixels: 2000 });
    await writeWorkspaceFile("browser-fixture", "in.txt", Buffer.from("synthetic upload"));
    await write.execute({ op: "upload", ref: (await element("上传")).ref, path: "in.txt" });
    assert.match((await write.execute({ op: "snapshot" })).text, /synthetic upload/);
    const downloaded = await write.execute({
      op: "download",
      ref: (await element("下载样例")).ref,
    });
    const file = downloaded.text.replace(/^已保存到工作区：/, "");
    assert.match(file, /^outputs\/.+\/fixture\.txt$/u);
    assert.equal(
      await readFile(join(workspaceDir("browser-fixture"), file), "utf8"),
      "synthetic download\n",
    );

    const before = JSON.parse((await write.execute({ op: "tabs" })).text) as Tab[];
    assert.equal(before.length, 1);
    await write.execute({ op: "newTab" });
    const tabs = JSON.parse((await write.execute({ op: "tabs" })).text) as Tab[];
    assert.equal(tabs.length, 2);
    const blank = tabs.find((tab) => tab.active);
    assert.equal(blank?.url, "about:blank");
    await write.execute({ op: "switchTab", tab: before[0]!.tab });
    assert.match((await write.execute({ op: "snapshot" })).text, /测试页面/);
    await write.execute({ op: "closeTab", tab: blank!.tab });
    await write.execute({ op: "close" });
    await assert.rejects(stat(roots[1]!), { code: "ENOENT" });
    assert.ok(resolutions.length > 0);
    assert.ok(resolutions.every((host) => host === hostname));
    for (const method of ["POST", "PUT", "PATCH", "DELETE"])
      assert.ok(hits.includes(`${method} /write`));
    assert.deepEqual(
      hits.filter((hit) => /upgrade|loopback|unencrypted|redirected/.test(hit)),
      [],
    );
  },
);
