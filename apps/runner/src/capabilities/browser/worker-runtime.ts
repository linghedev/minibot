/** 固定的 Python worker 运行时。启动专用 Chromium，接入 Browser Use，并持续检查 DevTools 中的请求和下载。 */
export const browserWorkerRuntime = String.raw`
import asyncio
import contextlib
import json
import logging
import os
import re
import secrets
import subprocess
import sys
from importlib.metadata import version
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path.cwd()
ORIGINS = frozenset(json.loads(os.environ['MINIBOT_BROWSER_ORIGINS']))
MODE = os.environ['MINIBOT_BROWSER_MODE']
ACTIONS = MODE == 'workspace' and os.environ['MINIBOT_BROWSER_ACTIONS'] == '1'
DEVICE_READ = MODE == 'device-read'
DEVICE_LOGIN = MODE == 'device-login'
MAX_DOWNLOAD = 20 * 1024 * 1024
VIEW_WIDTH, VIEW_HEIGHT = 1280, 800
GUID = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}')
READ_METHODS = frozenset(('GET', 'HEAD') if DEVICE_READ else ('GET', 'HEAD', 'OPTIONS'))
OPEN_WEB = MODE == 'workspace' and not ORIGINS
BLOCKED_SCHEMES = [scheme + ':*' for scheme in (
    'file', 'filesystem', 'ftp', 'data', 'blob', 'chrome',
    'chrome-extension', 'chrome-untrusted', 'devtools', 'edge', 'view-source',
)]
if not OPEN_WEB:
    BLOCKED_SCHEMES.extend(['http:*', 'ws:*', 'wss:*'])


class ActionError(Exception):
    pass


class CdpError(Exception):
    pass


def permitted(url):
    try:
        parsed = urlsplit(url)
        if not parsed.hostname or parsed.username is not None or parsed.password is not None:
            return False
        if OPEN_WEB:
            return parsed.scheme in ('http', 'https', 'ws', 'wss')
        return parsed.scheme == 'https' and 'https://' + parsed.netloc in ORIGINS
    except ValueError:
        return False


class Cdp:
    def __init__(self, socket, abort):
        self.socket, self.abort = socket, abort
        self.next_id = 0
        self.pending = {}
        self.events = set()
        self.attached = {}
        self.pages = {}
        self.closing_tabs = set()
        self.ready = asyncio.Event()
        self.failed = False
        self.guard_failed = False
        self.closed_disallowed_tab = False
        self.closing = False
        self.download = None
        self.ready_documents = set()
        self.reader = asyncio.create_task(self.read())

    async def call(self, method, session=None, **params):
        if self.failed:
            raise ConnectionError('DevTools 已断开')
        self.next_id += 1
        number = self.next_id
        future = self.pending[number] = asyncio.get_running_loop().create_future()
        request = {'id': number, 'method': method, 'params': params}
        if session:
            request['sessionId'] = session
        try:
            await self.socket.send(json.dumps(request))
            reply = await asyncio.wait_for(future, 8)
            if 'error' in reply:
                raise CdpError(reply['error'].get('message', ''))
            return reply.get('result', {})
        finally:
            self.pending.pop(number, None)

    def fail(self, disconnected=False):
        if not disconnected and not self.closing:
            self.guard_failed = True
        if not self.failed and not self.closing:
            self.failed = True
            # 关闭最后一个登录窗口时，Chromium 可能先断开 DevTools，再正常退出。
            if not (DEVICE_LOGIN and disconnected):
                self.abort()
            self.ready.set()
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(ConnectionError('DevTools 已断开'))

    def handle(self, operation, stale=False):
        async def run():
            try:
                await operation
            except CdpError as error:
                # 取消导航或关闭标签页时，Chromium 可能先释放已经暂停的请求。
                ended = ('Invalid InterceptionId', 'Invalid Interception ID', 'Invalid RequestId',
                         'Session with given id not found', 'No target with given id found')
                if not stale or not any(prefix in str(error) for prefix in ended):
                    self.fail()
            except Exception:
                self.fail()

        task = asyncio.create_task(run())
        self.events.add(task)
        task.add_done_callback(self.events.discard)

    async def read(self):
        try:
            async for frame in self.socket:
                message = json.loads(frame)
                if 'id' in message:
                    future = self.pending.get(message['id'])
                    if future and not future.done():
                        future.set_result(message)
                else:
                    self.event(message['method'], message.get('sessionId'), message.get('params', {}))
        finally:
            self.fail(disconnected=True)

    def event(self, method, session, params):
        if method == 'Fetch.requestPaused':
            request = params['request']
            url = request['url']
            request_id = params['requestId']
            readable = request['method'] in READ_METHODS
            if DEVICE_READ:
                readable = readable and not request.get('hasPostData') and not request.get('postData')
            if (url == 'about:blank' or permitted(url)) and (ACTIONS or DEVICE_LOGIN or readable):
                self.handle(self.call('Fetch.continueRequest', session, requestId=request_id), stale=True)
            else:
                self.handle(self.call('Fetch.failRequest', session, requestId=request_id,
                                      errorReason='BlockedByClient'), stale=True)
        elif method == 'Target.attachedToTarget':
            target = params['targetInfo']
            self.handle(self.attach(target['targetId'], params['sessionId'], target['type']), stale=True)
        elif method == 'Target.detachedFromTarget':
            closed = params['sessionId']
            target = self.attached.pop(closed, None)
            self.pages.pop(target, None)
        elif method == 'Target.targetDestroyed':
            self.closing_tabs.discard(params['targetId'])
        elif method == 'Target.targetInfoChanged':
            target = params['targetInfo']
            url = target['url']
            if target['type'] == 'page' and url not in ('', 'about:blank', 'chrome-error://chromewebdata/') and not permitted(url):
                self.closed_disallowed_tab = True
                self.handle(self.close_tab(target['targetId']), stale=True)
        elif DEVICE_READ and method == 'Page.lifecycleEvent' and params['name'] == 'DOMContentLoaded':
            if len(self.ready_documents) < 1024:
                self.ready_documents.add((session, params['loaderId']))
        elif method == 'Page.javascriptDialogOpening':
            self.handle(self.call('Page.handleJavaScriptDialog', session, accept=False), stale=True)
        elif method == 'Browser.downloadWillBegin':
            job = self.download
            guid = params['guid']
            if (job and not job['guid'] and params['frameId'] == job['frame']
                    and permitted(params['url']) and GUID.fullmatch(guid)):
                job['guid'] = guid
                job['name'] = params.get('suggestedFilename', '文件')[:300]
            else:
                self.handle(self.call('Browser.cancelDownload', guid=guid), stale=True)
        elif method == 'Browser.downloadProgress':
            job = self.download
            if not job or params['guid'] != job['guid'] or job['result'].done():
                return
            if max(params['receivedBytes'], params['totalBytes']) > MAX_DOWNLOAD:
                self.handle(self.call('Browser.cancelDownload', guid=job['guid']), stale=True)
                job['result'].set_result({'error': '网页下载不能超过 20 MB'})
            elif params['state'] == 'completed':
                job['result'].set_result({'file': {'id': job['guid'], 'name': job['name']}})
            elif params['state'] == 'canceled':
                job['result'].set_result({'error': '浏览器下载已取消'})

    async def close_tab(self, target):
        # 导航失败和目标地址变更可能同时要求关闭同一页，在发命令前就停止复用它。
        if target in self.closing_tabs:
            return
        self.closing_tabs.add(target)
        try:
            result = await self.call('Target.closeTarget', targetId=target)
        except CdpError as error:
            self.closing_tabs.discard(target)
            if 'No target with given id found' in str(error) or 'No target found for targetId' in str(error):
                return
            raise
        if not result.get('success'):
            self.closing_tabs.discard(target)
            raise ActionError('浏览器没有关闭该标签页')

    async def auto_attach(self, session=None):
        await self.call('Target.setAutoAttach', session, autoAttach=True, waitForDebuggerOnStart=True,
                        flatten=True, filter=[{'type': 'page'}, {'type': 'iframe'}, {'exclude': True}])

    async def attach(self, target, session, kind):
        self.attached[session] = target
        await self.call('Page.enable', session)
        await self.call('Network.enable', session)
        await self.call('Network.setBlockedURLs', session, urls=BLOCKED_SCHEMES)
        await self.call('Network.setBypassServiceWorker', session, bypass=True)
        await self.call('Page.setInterceptFileChooserDialog', session, enabled=True)
        if DEVICE_READ:
            await self.call('Emulation.setScriptExecutionDisabled', session, value=True)
            await self.call('Page.setLifecycleEventsEnabled', session, enabled=True)
        await self.auto_attach(session)
        if kind == 'page' and not DEVICE_LOGIN:
            await self.call('Emulation.setDeviceMetricsOverride', session, width=VIEW_WIDTH, height=VIEW_HEIGHT,
                            deviceScaleFactor=1, mobile=False)
        await self.call('Runtime.runIfWaitingForDebugger', session)
        if kind == 'page' and self.attached.get(session) == target:
            self.pages[target] = session
            self.ready.set()

    async def page(self, target):
        async with asyncio.timeout(8):
            while target not in self.pages:
                if self.failed:
                    raise ConnectionError('DevTools 已断开')
                self.ready.clear()
                await self.ready.wait()
        return self.pages[target]

    async def start(self):
        await self.call('Fetch.enable', patterns=[{'urlPattern': '*'}])
        await self.call('Target.setDiscoverTargets', discover=True)
        await self.auto_attach()
        await self.call('Browser.setDownloadBehavior', behavior='deny', eventsEnabled=True)

    async def close(self):
        self.closing = True
        await self.socket.close()
        await asyncio.gather(self.reader, *self.events, return_exceptions=True)


class BrowserRuntime:
    def __init__(self):
        self.chrome = None
        self.cdp = None
        self.browser = None

    def interrupt(self):
        if self.chrome and self.chrome.poll() is None:
            with contextlib.suppress(ProcessLookupError):
                self.chrome.terminate()

    async def start(self):
        if sys.version_info < (3, 11) or version('browser-use') != '1.0.12':
            raise RuntimeError('Browser Use 需要 1.0.12 和 Python 3.11 或更新版本')
        from browser_harness import _ipc
        from browser_use import Browser
        from browser_use.browser import local
        from websockets.asyncio.client import connect

        # 本地 MCP 按进程组结束子进程。让官方 daemon 留在同一组，取消启动时也能清理。
        _ipc.spawn_kwargs = lambda: {}
        local.start_watchdog = lambda *args, **kwargs: None
        network_args = []
        if not OPEN_WEB:
            proxy = int(os.environ['MINIBOT_BROWSER_PROXY'])
            deny = int(os.environ['MINIBOT_BROWSER_DENY_PROXY'])
            proxies = 'https=http://127.0.0.1:%d;http=http://127.0.0.1:%d;socks=http://127.0.0.1:%d' % (proxy, deny, deny)
            network_args = ['--proxy-server=' + proxies, '--proxy-bypass-list=<-loopback>',
                            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-quic', '--disable-http2']
        profile = Path(os.environ['MINIBOT_BROWSER_PROFILE'])
        profile.mkdir(mode=0o700, exist_ok=True)
        if DEVICE_READ or DEVICE_LOGIN:
            default = profile / 'Default'
            default.mkdir(mode=0o700, exist_ok=True)
            (default / 'Preferences').write_text(json.dumps({
                'credentials_enable_service': False,
                'profile': {'password_manager_enabled': False},
                'autofill': {'profile_enabled': False, 'credit_card_enabled': False},
            }), encoding='utf-8')
        # 先启用请求限制，再打开用户可以直接操作的登录窗口。
        window = ['--no-startup-window'] if DEVICE_LOGIN else ['--headless=new', 'about:blank']
        self.chrome = subprocess.Popen([
            os.environ['MINIBOT_BROWSER_EXECUTABLE'],
            '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
            '--user-data-dir=' + str(profile), '--window-size=1280,800',
            *network_args,
            '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
            '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
            '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-sync',
            '--disable-domain-reliability', '--disable-breakpad', '--disable-crash-reporter',
            '--no-pings', '--metrics-recording-only', '--disable-features=MediaRouter,Prerender2',
            '--use-mock-keychain' if sys.platform == 'darwin' else '--password-store=basic',
            *(['--disable-background-mode', '--disable-restore-background-contents'] if MODE != 'workspace' else []),
            *window,
        ], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        port_file = profile / 'DevToolsActivePort'
        async with asyncio.timeout(10):
            while True:
                if self.chrome.poll() is not None:
                    raise RuntimeError('Chromium 启动失败')
                if port_file.is_file():
                    lines = port_file.read_text(encoding='ascii').splitlines()
                    if (len(lines) >= 2 and lines[0].isdigit() and 0 < int(lines[0]) < 65536
                            and re.fullmatch(r'/devtools/browser/[a-f\d-]{36}', lines[1])):
                        break
                await asyncio.sleep(0.05)
        endpoint = 'ws://127.0.0.1:' + lines[0] + lines[1]
        socket = await connect(endpoint, proxy=None, max_size=16 * 1024 * 1024, open_timeout=3, close_timeout=1)
        self.cdp = Cdp(socket, self.interrupt)
        await self.cdp.start()
        if not DEVICE_LOGIN:
            self.browser = Browser(cdp_url=endpoint, live_view=False)
            await self.browser.start()
        if self.cdp.failed:
            raise RuntimeError('Chromium 的请求校验未能启动')

    async def wait_for_login_window(self):
        while not self.cdp.failed and self.chrome.poll() is None:
            try:
                targets = (await self.cdp.call('Target.getTargets'))['targetInfos']
            except ConnectionError:
                # 退出 Chromium 时，查询窗口可能与 DevTools 断开同时发生。
                break
            if not any(target['type'] == 'page' for target in targets):
                self.cdp.closing = True
                with contextlib.suppress(ConnectionError, CdpError, TimeoutError):
                    async with asyncio.timeout(2):
                        await self.cdp.call('Browser.close')
                await self.cdp.close()
                break
            await asyncio.sleep(0.2)
        status = await asyncio.to_thread(self.chrome.wait, 4)
        if status != 0 or self.cdp.guard_failed or self.cdp.closed_disallowed_tab:
            raise ActionError('专用登录窗口异常关闭，未保存浏览器配置')

    async def close(self):
        try:
            if self.browser:
                async with asyncio.timeout(1):
                    await self.browser.stop()
        except Exception:
            # 本地 MCP 最终会结束整个进程组，仍应先尝试关闭 Chromium。
            pass
        finally:
            if self.cdp:
                with contextlib.suppress(Exception):
                    async with asyncio.timeout(0.5):
                        await self.cdp.call('Browser.close')
                await self.cdp.close()
            self.interrupt()
`;
