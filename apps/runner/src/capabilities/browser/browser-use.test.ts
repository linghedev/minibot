/** 用隔离的 Chromium 和合成 HTTPS 页面验证 Browser Use。测试代理把已核对的地址接到本机测试服务。 */
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import https from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { startLocalMcp } from "#runtime/local-mcp.ts";
import { runProcess } from "#runtime/process.ts";
import { deviceBrowserExecutable } from "./device-browser.ts";
import { copyDeviceProfile } from "./device-profile.ts";
import { startBrowserProxy } from "./proxy.ts";
import { browserSessionService } from "./session.ts";

const python = process.env.MINIBOT_TEST_BROWSER_PYTHON;
const chromium = process.env.MINIBOT_TEST_CHROMIUM;
const hostname = "browser-fixture.example.com";
const origin = `https://${hostname}`;
type Element = { ref: string; role: string; name: string };
type Tab = { tab: number; url: string; active: boolean };

const realBrowser = { skip: !python || !chromium, timeout: 75_000 };

async function browserFixture(t: TestContext, chromiumExecutable: string) {
  await deviceBrowserExecutable(chromiumExecutable);
  const dir = await mkdtemp(join(tmpdir(), "minibot-browser-fixture-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const savedHome = process.env.MINIBOT_HOME;
  process.env.MINIBOT_HOME = join(dir, "runner");
  t.after(() => {
    if (savedHome === undefined) delete process.env.MINIBOT_HOME;
    else process.env.MINIBOT_HOME = savedHome;
  });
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
  const quoted = `'${chromiumExecutable.replaceAll("'", "'\\''")}'`;
  await writeFile(
    executable,
    `#!/bin/sh\nexec ${quoted} --headless=new --ignore-certificate-errors-spki-list=${spki} "$@"\n`,
    { mode: 0o700 },
  );

  const hits: string[] = [];
  const scriptRead = new AbortController();
  const stalled = new AbortController();
  const signedIn = new AbortController();
  let deviceLogin = false;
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
        case "/device-redirect":
          res.writeHead(302, { location: "/device" }).end();
          return;
        case "/device":
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html>
          <h1>设备只读页面</h1>
          <textarea aria-label="登录口令">不返回输入框的值</textarea>
          <p contenteditable>不返回可编辑文字</p>
          <input type="file">
          <img src="https://unlisted.example.com/asset">
          <script>
            fetch('/automatic-read').catch(()=>{});
            fetch('/automatic-write', {method:'POST', body:'fixture'}).catch(()=>{});
          </script>`);
          return;
        case "/sign-in":
          assert.equal(req.method, "POST");
          res
            .writeHead(200, {
              "content-type": "text/html; charset=utf-8",
              "set-cookie": "fixture=authenticated; Secure; HttpOnly; Path=/; Max-Age=3600",
            })
            .end("<p>登录成功</p>");
          signedIn.abort();
          return;
        case "/private":
          res
            .writeHead(200, { "content-type": "text/html; charset=utf-8" })
            .end(
              req.headers.cookie === "fixture=authenticated"
                ? "<p>已登录内容</p>"
                : "<p>未登录</p>",
            );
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
          if (deviceLogin) {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html>
              <form method="post" action="/sign-in"></form>
              <script>document.forms[0].requestSubmit()</script>`);
            return;
          }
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
  const runtime = {
    startLocalMcp(...args: Parameters<typeof startLocalMcp>) {
      roots.push(args[0].cwd);
      return startLocalMcp(...args);
    },
    startBrowserProxy(...[allowed, , device]: Parameters<typeof startBrowserProxy>) {
      return startBrowserProxy(
        allowed,
        {
          async resolve(host) {
            resolutions.push(host);
            return [{ address: "93.184.216.34", family: 4 }];
          },
          connect({ address: resolved }, port) {
            assert.equal(resolved, "93.184.216.34");
            assert.equal(port, 443);
            return connect({ host: "127.0.0.1", port: address.port });
          },
        },
        device,
      );
    },
  };
  return {
    dir,
    executable,
    hits,
    scriptRead,
    stalled,
    signedIn,
    roots,
    resolutions,
    origins,
    runtime,
    enableDeviceLogin() {
      deviceLogin = true;
    },
  };
}

test("真实 Chromium 执行私有浏览器操作，并拦截未授权的页面资源", realBrowser, async (t) => {
  assert.ok(python && chromium);
  const { executable, hits, scriptRead, stalled, roots, resolutions, origins, runtime } =
    await browserFixture(t, chromium);
  const { browserUseDriver } = await import("./browser-use.ts");
  const { workspaceDir, writeWorkspaceFile } = await import("#machine/workspace.ts");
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
        runtime,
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
    /不属于允许访问的站点/,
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
});

test("真实 Chromium 执行设备单次只读和专用登录", realBrowser, async (t) => {
  assert.ok(python && chromium);
  const { dir, executable, hits, signedIn, resolutions, origins, runtime, enableDeviceLogin } =
    await browserFixture(t, chromium);
  const { openBrowserWorker } = await import("./browser-use.ts");
  async function deviceRead(path: string, profile?: string) {
    const signal = AbortSignal.timeout(30_000);
    const worker = await openBrowserWorker(
      {
        python: python!,
        browserExecutable: executable,
        origins,
        allowActions: false,
        mode: "device-read",
        async prepareProfile(temporary) {
          if (profile) await copyDeviceProfile(profile, temporary, signal);
          return temporary;
        },
      },
      signal,
      runtime,
    );
    try {
      return (await worker.mcp.call("browser", { op: "deviceRead", url: origin + path }, signal))
        .text;
    } finally {
      await worker.close();
      await assert.rejects(stat(worker.root), { code: "ENOENT" });
    }
  }

  const device = await deviceRead("/device-redirect");
  assert.match(device, /设备只读页面/);
  assert.doesNotMatch(device, /不返回输入框的值|不返回可编辑文字/);
  assert.match(await deviceRead("/redirect"), /"error"/);
  assert.match(await deviceRead("/document"), /"error"/);
  assert.deepEqual(
    hits.filter((hit) => /automatic-read|automatic-write|redirected/.test(hit)),
    [],
  );
  assert.ok(resolutions.every((host) => host === hostname));

  enableDeviceLogin();
  const profile = await mkdtemp(join(dir, "profile-"));
  const loginSignal = AbortSignal.timeout(30_000);
  const login = await openBrowserWorker(
    {
      python,
      browserExecutable: executable,
      origins,
      allowActions: false,
      mode: "device-login",
      prepareProfile: () => Promise.resolve(profile),
    },
    loginSignal,
    runtime,
  );
  try {
    const signedInRequest = once(signedIn.signal, "abort", { signal: loginSignal });
    const opened = login.mcp.call("browser", { op: "deviceLogin" }, loginSignal);
    await Promise.race([signedInRequest, opened.then(({ text }) => assert.fail(text))]);
    // 测试经本机调试协议模拟用户关闭已经登录的窗口，浏览器用的是合成网站。
    const [port, path] = (await readFile(join(profile, "DevToolsActivePort"), "ascii")).split("\n");
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    try {
      await once(socket, "open", { signal: loginSignal });
      for (let id = 1; ; id++) {
        const received = once(socket, "message", { signal: loginSignal });
        socket.send(JSON.stringify({ id, method: "Target.getTargets" }));
        const [message] = (await received) as [MessageEvent<string>];
        const { result } = JSON.parse(message.data) as {
          result: { targetInfos: { url: string; targetId: string }[] };
        };
        const page = result.targetInfos.find(({ url }) => url === origin + "/sign-in");
        if (page) {
          const closed = once(socket, "message", { signal: loginSignal });
          socket.send(
            JSON.stringify({
              id: id + 1,
              method: "Target.closeTarget",
              params: { targetId: page.targetId },
            }),
          );
          await closed;
          break;
        }
        await setTimeout(50, undefined, { signal: loginSignal });
      }
    } finally {
      socket.close();
    }
    assert.match((await opened).text, /专用浏览器已关闭/);
  } finally {
    await login.close();
  }
  assert.match(await deviceRead("/private"), /未登录/);
  assert.match(await deviceRead("/private", profile), /已登录内容/);
});
