/** Python worker 只登记有限的浏览器操作。用 Browser Use 的 AX 操作执行点击和输入，引用绑定到快照里的可见元素。 */
import { browserWorkerRuntime } from "./worker-runtime.ts";

/** 作为 Python -c 参数启动。所有程序文本随 runner 一起打包，模型参数只从 MCP 的 JSON 消息传入。 */
export const browserWorker =
  browserWorkerRuntime +
  String.raw`

VISIBLE = '''function () {
  if (!(this instanceof Element) || !this.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  const r = this.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return null;
  return { tag: this.localName, type: this.type || '', href: this.localName === 'a' ? this.href : '',
    editable: this.isContentEditable, disabled: this.matches(':disabled,[aria-disabled=true]') };
}'''


class PageTools:
    def __init__(self, cdp):
        from browser_use import ax

        self.cdp, self.ax = cdp, ax
        self.active = None
        self.tabs = {}
        self.next_tab = 0
        self.refs = {}
        self.document = None

    async def pages(self):
        targets = (await self.cdp.call('Target.getTargets'))['targetInfos']
        pages = {t['targetId']: t for t in targets if t['type'] == 'page' and t['targetId'] not in self.cdp.closing_tabs
                 and (t['url'] in ('', 'about:blank') or permitted(t['url']))}
        for target in pages:
            if target not in self.tabs:
                self.next_tab += 1
                self.tabs[target] = self.next_tab
        self.tabs = {target: self.tabs[target] for target in pages}
        return pages

    async def select(self, target=None):
        if target is None:
            target = (await self.cdp.call('Target.createTarget', url='about:blank'))['targetId']
        await self.cdp.page(target)
        await self.cdp.call('Target.activateTarget', targetId=target)
        self.active = target
        self.refs.clear()
        return target

    async def start(self):
        pages = await self.pages()
        current = await self.select(next(iter(pages), None))
        # Chromium 和官方 daemon 启动时各自建的空白页，只保留一个给调用方。
        for target, page in pages.items():
            if target != current and page['url'] in ('', 'about:blank'):
                await self.cdp.close_tab(target)

    async def frame(self, session):
        frame = (await self.cdp.call('Page.getFrameTree', session))['frameTree']['frame']
        if frame.get('unreachableUrl') or not (frame['url'] == 'about:blank' or permitted(frame['url'])):
            raise ActionError('当前页面不可用，请打开可访问的 HTTP 或 HTTPS 网址')
        return (self.active, frame['id'], frame['loaderId'], frame['url'])

    async def navigate(self, session, url):
        self.refs.clear()
        if not permitted(url):
            raise ActionError('网址不符合浏览器的站点设置')
        result = await self.cdp.call('Page.navigate', session, url=url)
        if result.get('errorText') or result.get('isDownload'):
            # 工作环境可以继续发起导航，用空白页替换还未完成提交的错误页。
            if MODE == 'workspace' and not result.get('isDownload'):
                failed = self.active
                await self.select()
                await self.cdp.close_tab(failed)
            raise ActionError('网页未能打开，请核对站点授权和网页是否可用')
        return result

    async def device_read(self, url):
        session = await self.cdp.page(self.active)
        result = await self.navigate(session, url)
        async with asyncio.timeout(12):
            while (session, result.get('loaderId')) not in self.cdp.ready_documents:
                if self.cdp.failed:
                    raise ConnectionError('DevTools 已断开')
                await asyncio.sleep(0.05)
        document = await self.frame(session)
        if not permitted(document[3]) or document[2] != result.get('loaderId'):
            raise ActionError('网页已经改变，请核对允许访问的站点')
        nodes = (await self.cdp.call('Accessibility.getFullAXTree', session, frameId=document[1]))['nodes']
        by_id = {node['nodeId']: node for node in nodes}
        pending = nodes[:1]
        visited = set()
        lines = []
        length = 0
        while pending and length <= 24000:
            node = pending.pop()
            if node['nodeId'] in visited:
                continue
            visited.add(node['nodeId'])
            role = self.ax.val(node.get('role'))
            if (role in ('textbox', 'searchbox', 'combobox', 'spinbutton')
                    or self.ax.prop(node, 'editable') or self.ax.prop(node, 'protected')):
                continue
            pending.extend(by_id[key] for key in reversed(node.get('childIds', [])) if key in by_id)
            if node.get('ignored') or role != 'StaticText':
                continue
            # 只收集文本节点，保留相邻表格单元格或不同记录上内容相同的数值。
            text = self.ax.norm(self.ax.val(node.get('name')))[:24001 - length]
            if text:
                lines.append(text)
                length += len(text) + 1
        if document != await self.frame(session):
            raise ActionError('网页已经改变，请核对允许访问的站点')
        return {'message': '\n'.join(lines) + ('\n…' if pending else ''), 'url': document[3]}

    async def world(self, session, frame):
        return (await self.cdp.call('Page.createIsolatedWorld', session, frameId=frame,
                                    worldName='minibot-browser'))['executionContextId']

    async def visible(self, session, world, node):
        try:
            remote = (await self.cdp.call('DOM.resolveNode', session, backendNodeId=node,
                                          executionContextId=world))['object']['objectId']
            try:
                result = await self.cdp.call('Runtime.callFunctionOn', session, objectId=remote,
                                             functionDeclaration=VISIBLE, returnByValue=True)
                return result.get('result', {}).get('value')
            finally:
                await self.cdp.call('Runtime.releaseObject', session, objectId=remote)
        except (CdpError, KeyError):
            # 快照读取期间移除的元素不能获得引用。
            return None

    def describe(self, node):
        return (self.ax.norm(self.ax.val(node.get('role')))[:40],
                self.ax.norm(self.ax.val(node.get('name')))[:180])

    async def snapshot(self, session):
        self.refs.clear()
        document = await self.frame(session)
        world = await self.world(session, document[1])
        nodes = (await self.cdp.call('Accessibility.getFullAXTree', session, frameId=document[1]))['nodes']
        candidates = []
        content = []
        for node in nodes:
            if node.get('ignored'):
                continue
            role, name = self.describe(node)
            backend = node.get('backendDOMNodeId')
            if backend and (role in self.ax.CONTROLS or self.ax.prop(node, 'editable')):
                if len(candidates) < 96:
                    candidates.append((backend, role, name))
            elif name and role in ('heading', 'StaticText') and len(content) < 100:
                content.append(name)
        controls = await asyncio.gather(*(self.visible(session, world, node) for node, _, _ in candidates))
        if document != await self.frame(session):
            raise ActionError('页面已经变化，请重新获取结构快照')
        token = secrets.token_hex(8)
        elements = []
        for (node, role, name), data in zip(candidates, controls):
            if not data or data['disabled'] or (role not in self.ax.CONTROLS and not data['editable']):
                continue
            ref = token + '-' + str(len(elements) + 1)
            self.refs[ref] = (node, role, name, data)
            elements.append({'ref': ref, 'role': 'file' if data['type'] == 'file' else role, 'name': name})
        self.document = document
        return {'url': document[3], 'text': content, 'elements': elements}

    async def reference(self, session, ref):
        previous = self.refs.get(ref)
        self.refs.clear()
        if previous and self.document == await self.frame(session):
            node, role, name, expected = previous
            world = await self.world(session, self.document[1])
            current = await self.visible(session, world, node)
            if current == expected:
                nodes = (await self.cdp.call('Accessibility.getPartialAXTree', session, backendNodeId=node,
                                             fetchRelatives=False))['nodes']
                if any(not entry.get('ignored') and entry.get('backendDOMNodeId') == node
                       and self.describe(entry) == (role, name) for entry in nodes):
                    return node, current, world
        raise ActionError('元素引用已失效，请重新获取结构快照')

    async def interact(self, session, world, node, text=None):
        loop = asyncio.get_running_loop()

        def call(method, session_id=None, **params):
            params.pop('_response_timeout', None)
            if method == 'Runtime.evaluate':
                params['contextId'] = world
            elif method == 'DOM.resolveNode':
                params['executionContextId'] = world
            return asyncio.run_coroutine_threadsafe(self.cdp.call(method, session, **params), loop).result(9)

        class Actions(self.ax.AxHelpers):
            # runner 自己维护请求和弹窗事件，官方 AX 操作只发当前标签页的 CDP 命令。
            def _watch(self):
                pass

            def _pump(self):
                pass

            def _track_network(self):
                return None

        def perform():
            action = Actions(call, log=lambda line: None)
            if text is None:
                action.click(node)
            else:
                action.type(node, text)

        try:
            await asyncio.to_thread(perform)
        except RuntimeError:
            raise ActionError('无法操作此元素，请重新获取结构快照') from None

    async def download(self, session, world, node, href):
        if not permitted(href):
            raise ActionError('请使用允许访问的 HTTP 或 HTTPS 下载链接')
        _, frame, _, _ = await self.frame(session)
        pending = asyncio.get_running_loop().create_future()
        job = {'frame': frame, 'result': pending, 'guid': None}
        self.cdp.download = job
        try:
            await self.cdp.call('Browser.setDownloadBehavior', behavior='allowAndName',
                                downloadPath=str(ROOT / 'downloads'), eventsEnabled=True)
            await self.interact(session, world, node)
            return await asyncio.wait_for(pending, 15)
        except TimeoutError:
            raise ActionError('这个链接没有完成浏览器下载') from None
        finally:
            self.cdp.download = None
            await self.cdp.call('Browser.setDownloadBehavior', behavior='deny', eventsEnabled=True)
            if job['guid'] and (not pending.done() or pending.cancelled()):
                with contextlib.suppress(CdpError):
                    await self.cdp.call('Browser.cancelDownload', guid=job['guid'])

    async def operate(self, args):
        op = args['op']
        if op in ('input', 'click', 'upload', 'download') and not ACTIONS:
            raise ActionError('本次任务未授权网页交互')
        pages = await self.pages()
        if op == 'tabs':
            return {'data': [{'tab': self.tabs[tid], 'url': page['url'], 'title': page['title'][:200],
                              'active': tid == self.active} for tid, page in pages.items()]}
        if op in ('switchTab', 'closeTab'):
            target = self.active
            if 'tab' in args:
                target = next((tid for tid, number in self.tabs.items() if number == args['tab']), None)
            if target not in pages:
                raise ActionError('标签页不存在，请重新列出标签页')
            self.refs.clear()
            if op == 'switchTab':
                await self.select(target)
                return {'message': '已切换标签页。'}
            if self.active == target or len(pages) == 1:
                await self.select(next((tid for tid in pages if tid != target), None))
            await self.cdp.close_tab(target)
            if self.active == target:
                self.active = None
            return {'message': '已关闭标签页。'}
        if op == 'newTab':
            await self.select()
        elif self.active not in pages:
            if op in ('click', 'input', 'upload', 'download'):
                raise ActionError('元素引用已失效，请重新获取结构快照')
            await self.select(next(iter(pages), None))

        session = await self.cdp.page(self.active)
        if op == 'navigate' or (op == 'newTab' and 'url' in args):
            await self.navigate(session, args['url'])
            return {'data': {'url': (await self.frame(session))[3]}}
        if op == 'newTab':
            return {'message': '已打开空白标签页。'}
        if op == 'snapshot':
            return {'data': await self.snapshot(session)}
        if op == 'screenshot':
            await self.frame(session)
            image = (await self.cdp.call('Page.captureScreenshot', session, format='jpeg', quality=72,
                                         captureBeyondViewport=False))['data']
            await self.frame(session)
            return {'message': '当前标签页截图。', 'image': image}
        if op == 'scroll':
            await self.frame(session)
            self.refs.clear()
            pixels = args.get('pixels', 600)
            dx, dy = {'up': (0, -pixels), 'down': (0, pixels),
                      'left': (-pixels, 0), 'right': (pixels, 0)}[args['direction']]
            await self.cdp.call('Input.synthesizeScrollGesture', session, x=VIEW_WIDTH // 2, y=VIEW_HEIGHT // 2,
                                xDistance=-dx, yDistance=-dy, gestureSourceType='mouse', preventFling=True, speed=4000)
            return {'message': '已滚动页面。'}

        node, element, world = await self.reference(session, args['ref'])
        if op == 'click':
            if element['type'] in ('file', 'password') or (element['href'] and not permitted(element['href'])):
                raise ActionError('此元素需要专用操作，或链接不属于允许访问的站点')
            await self.interact(session, world, node)
            return {'message': '已点击元素。'}
        if op == 'input':
            valid = (element['editable'] or element['tag'] in ('textarea', 'select')
                     or (element['tag'] == 'input' and element['type'] in (
                         'text', 'search', 'email', 'url', 'tel', 'number', 'date', 'time', 'datetime-local', 'week', 'month')))
            if not valid:
                raise ActionError('请选择可编辑的普通输入控件')
            await self.interact(session, world, node, args['text'])
            return {'message': '已输入文字。'}
        if op == 'upload':
            if element['tag'] != 'input' or element['type'] != 'file':
                raise ActionError('请选择可见的文件输入控件')
            staged = args['staged']
            if not re.fullmatch(r'[a-f0-9]{32}/[\w .()_-]{1,160}', staged) or staged.endswith(('/.', '/..')):
                raise ActionError('上传文件未能暂存')
            upload = ROOT / 'uploads' / staged
            await self.cdp.call('DOM.setFileInputFiles', session, backendNodeId=node, files=[str(upload)])
            return {'message': '已将工作区文件选入表单。'}
        if op == 'download':
            return await self.download(session, world, node, element['href'])
        raise ActionError('浏览器操作无效')


def reply(request_id, **payload):
    print(json.dumps({'jsonrpc': '2.0', 'id': request_id, **payload}), flush=True)


async def read_device_commands(queue, owner):
    while line := await asyncio.to_thread(sys.stdin.buffer.readline):
        await queue.put(line)
    # Runner 意外退出时，仍在等待人工操作的浏览器也必须关闭。
    owner.cancel()


async def serve():
    runtime = BrowserRuntime()
    tools = None
    used = False
    queue = asyncio.Queue(maxsize=8) if MODE != 'workspace' else None
    reader = asyncio.create_task(read_device_commands(queue, asyncio.current_task())) if queue else None
    try:
        while line := await (queue.get() if queue else asyncio.to_thread(sys.stdin.buffer.readline)):
            request = json.loads(line)
            if 'id' not in request:
                continue
            request_id, method = request['id'], request['method']
            params = request.get('params', {})
            if method == 'initialize':
                reply(request_id, result={'protocolVersion': params['protocolVersion'], 'capabilities': {'tools': {}},
                                          'serverInfo': {'name': 'minibot-browser', 'version': '1.0.12'}})
            elif method == 'tools/list':
                reply(request_id, result={'tools': [{'name': 'browser', 'inputSchema': {'type': 'object'}}]})
            elif method == 'tools/call' and params['name'] == 'browser':
                try:
                    args = params['arguments']
                    if MODE != 'workspace':
                        expected = 'deviceRead' if DEVICE_READ else 'deviceLogin'
                        if used or args.get('op') != expected:
                            raise ActionError('设备浏览器不支持该操作')
                        used = True
                    if tools is None:
                        await runtime.start()
                        tools = PageTools(runtime.cdp)
                        if DEVICE_LOGIN:
                            await tools.select()
                        else:
                            await tools.start()
                    if DEVICE_READ:
                        result = await tools.device_read(args['url'])
                    elif DEVICE_LOGIN:
                        session = await runtime.cdp.page(tools.active)
                        await tools.navigate(session, next(iter(ORIGINS)))
                        await tools.frame(session)
                        await runtime.wait_for_login_window()
                        result = {'message': '专用浏览器已关闭。'}
                    else:
                        result = await tools.operate(args)
                    if not DEVICE_LOGIN and runtime.cdp.failed:
                        raise ConnectionError('浏览器进程已断开')
                except ActionError as error:
                    result = {'error': str(error)}
                except CdpError:
                    result = {'error': '当前页面没有完成此操作，请重新获取结构快照'}
                except Exception:
                    result = {'fatal': True}
                shot = result.pop('image', None)
                content = [{'type': 'text', 'text': json.dumps(result, ensure_ascii=False)}]
                if shot:
                    content.append({'type': 'image', 'mimeType': 'image/jpeg', 'data': shot})
                reply(request_id, result={'content': content})
                if result.get('fatal'):
                    break
            else:
                reply(request_id, error={'code': -32601, 'message': '浏览器工作进程不支持该请求'})
    except asyncio.CancelledError:
        if not reader or not reader.done():
            raise
    finally:
        if reader:
            reader.cancel()
        await runtime.close()


logging.disable(logging.CRITICAL)
asyncio.run(serve())
`;
