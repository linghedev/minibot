# Runner 可选能力架构

Bot 继续在自己的工作环境里执行任务。工作环境可以单独安装 Browser Use、Office 编辑或 Office 渲染。要操作成员电脑，成员在目标 Mac 上选装 Minibot Computer Use，用设备 Runner 限定应用并逐步批准。[设备 Runner](18-distributed-devices.md) 还可在指定 Mac 上读取已登录站点的文字、Office 摘要和 Git 信息。模型循环留在工作环境。

用浏览器打开[离线交互图](17-runner-capabilities.html)，切换三类工具，查看正常执行、缺少组件、权限受限和任务中断时各方的处理。部署命令见[可选组件](../deploy.md#410-可选组件)，业务约束见 [PRD 4.4](../prd/v1-prd.md#44-工作环境设备与-bot)。

## 一次调用经过哪里

```mermaid
flowchart TD
    UI[团队对话] --> S[Server · 确定成员、Bot、工作环境和模型]
    S -->|协议 9 · job| J[工作环境 Runner · 一次任务]
    J --> P[Pi · 选择工具和下一步]
    P --> F[features · 解析参数和整理结果]
    F --> O[office · 操作授权文件的副本]
    F --> B[browser · 本任务独享会话]
    F --> C[computer · 请求操作成员的窗口]
    O --> |读写| PY[受限 Python 脚本]
    O --> |转换、渲染、重算| LO[LibreOffice Kit]
    B --> BU[Browser Use · 本地 Chromium]
    C --> |device 调用| A[Server · 校验来源与单步审批]
    A --> |只发送已核对的步骤| D[设备 Runner · 复核本机策略]
    F --> |device · 指定目标和动作| A
    D --> DB[Browser Use · 设备专用登录和本机确认]
    D --> DT[指定文件、Office 摘要、Git 和诊断]
    D --> |ComputerDriver · 单步请求| CU[Minibot Computer Use · 本机确认]
    CU --> |复核身份、窗口和操作帧| WIN[macOS · 指定应用窗口]
    A <-->|只有设备所有者可决定| OWNER[网页审批]
```

例如，成员让 Bot 从指定站点下载一张表并做一份更新后的 Excel。`browser` 把获准的下载保存为当前 Bot 工作区中的新文件。`office` 凭相对路径重新检查读取权限，生成独立副本。模型核对副本后，使用 `deliver` 交付。浏览器不持有 Office 对象，Office 也不需要访问网页或复制登录状态。直接上传的附件可跳过浏览器。

模型通过 `device` 请求设备读取网页，只有所有者在本机确认后才收到文字。任务协议的 `deviceTargets` 明确包含设备浏览器时，工作环境会隐藏自己的 `browser` 工具。设备上的 `office` 也只返回摘要。确实要处理原文件时，单独申请 `read`，按回执中的路径读取副本。副本放在工作区旁边的 `device/` 目录，在工作区里搜索碰不到，直接访问它的步骤不写进共享记录。

如果来源是成员电脑上的文件，只需授权读取该文件。只有目标必须在原应用里完成时，才需要 `computer`。它不接收工作环境的整段对话或模型凭证。

## 从入口到执行器

下表路径相对于 [apps/runner/src](../../apps/runner/src)。同一能力内的实现细节留在本目录。其他模块通过公开入口和类型使用它。

| 层 | 职责 | 可依赖的内容 |
| --- | --- | --- |
| [main.ts](../../apps/runner/src/main.ts) | 先选工作环境、设备、组件管理三种入口 | 只有工作环境入口加载任务和 Pi |
| [workspace-main.ts](../../apps/runner/src/workspace-main.ts)、[capabilities/index.ts](../../apps/runner/src/capabilities/index.ts) | 读可信配置，创建按任务装配的工厂，单项配置错误只停用该项 | 组件状态、各能力公开工厂 |
| [jobs](../../apps/runner/src/jobs) | 接收任务、恢复、取消、释放资源。`pi.ts` 把工具定义适配到 SDK | 任务级能力接口、工具注册表和通用生命周期 |
| [features](../../apps/runner/src/features/features.ts) | 登记工具，清单随任务可用性变化。工具用协议 schema 校验输入，返回文本或图片 | `FeatureContext`、协议、公开能力接口和已有的 Server 调用通道 |
| [capabilities](../../apps/runner/src/capabilities) | 各自管理操作规则、会话状态和驱动，允许注入假驱动 | 同一能力的内部模块、其他能力的公开入口、工作区文件访问和通用运行时 |
| [runtime](../../apps/runner/src/runtime) | 管理本地子进程、stdio MCP、取消和公网地址检查 | 本目录、Node 内置模块 |
| [device](../../apps/runner/src/device) | 独立身份、设备通道、本机能力上限和操作回执 | 协议、电脑操作接口和本机执行器 |
| [computer-component.ts](../../apps/runner/src/cli/computer-component.ts) | 依据构建时的清单安装和核验独立应用。只向设备入口返回已启用、已核验的可执行文件路径 | 本机组件目录、发布清单和系统签名工具 |
| [macOS 原生应用](../../apps/computer-use/macos/Sources/Minibot) | 核对会话与目标，显示本次操作并执行获准步骤 | 本机系统 API 和构建时固定的 CuaNative 源码 |

[协议包](../../packages/protocol/src) 只描述消息、工具参数和记录可见性。`Server` 与 `Runner` 相互不导入。工作环境收到可执行路径，模型收到受限操作的参数表。协议不会把成员提交的路径、脚本、MCP 方法或浏览器启动参数解释成引擎配置。

## 安装与授权各自决定什么

1. 部署者在目标工作环境运行 `runner components install`。托管安装使用独立目录，完成后还要显式 `enable`。Office 和 Browser Use 可以另外指定外部引擎的绝对路径。设备上的 `computer` 仅接受通过校验的托管组件。应用启动、对话和工具调用都不负责安装依赖。
2. 工作环境启动时读取本机配置。主机 Runner 由 Server 拉起，额外工作环境读取自己的配置。[环境清单](../../packages/service/src/workspace.ts)只列明引擎路径与浏览器访问策略。模型服务的凭证、设备配对码和系统授权不属于这份配置。
3. 每个任务得到自己的能力实例。工作环境浏览器在第一次需要页面时启动。同一次任务里刷新工具、插入一条消息或继续推理可以保留会话。工作环境的新任务使用新会话。设备浏览器可复用所有者在本机明确保存的站点登录，每次读取后销毁临时副本。
4. 工作环境的 Office 与浏览器配置影响使用这个环境的所有 Bot。共享成员设备仍受设备侧的个人授权限制。`job.computer` 只提示本次有可用设备，Server 和设备在实际操作时重新检查。
5. 停用或删除托管组件前先让在途任务结束。重启对应 Runner 后按新配置装配。撤销授权不会撤销已发生的网页提交、应用操作，也不会删除已交付的文件。

### macOS 本机自检

用 `minibot --version` 和 `minibot runner --version` 核对同一构建。当前源码使用协议 9，Server、客户端与两类 Runner 应成套升级。独立 Runner 只执行后者，省略命令中的 `runner`。下面四个入口都不连接团队 Server，不读写设备身份，也不经过模型。

| 命令 | 执行范围 |
| --- | --- |
| `minibot runner components status` | [读取配置和安装记录](../../apps/runner/src/cli/component-state.ts)，不启动任何能力引擎。找到程序不能证明它能执行任务。 |
| `minibot runner components doctor office` | [自检入口](../../apps/runner/src/cli/component-doctor.ts)复用工作环境的配置优先级。[Office 驱动](../../apps/runner/src/capabilities/office/doctor.ts)在隔离临时目录中创建并读回三种文档，按配置验证渲染。两项都可用时再检查公式的缓存值是否为 42。 |
| `minibot runner components doctor computer` | [设备驱动](../../apps/runner/src/capabilities/computer/index.ts)经 LaunchServices 启动已验证的原生应用，检查会话、系统版本、辅助功能和屏幕录制权限。只查询状态，不列出窗口、不截屏、不请求权限。 |
| `minibot runner components permissions computer` | 所有者主动申请缺少的系统权限。此命令不会配对、启动设备连接或批准任何模型操作。 |

两项自检都在退出前清理资源。检查通过返回 `0`，缺少配置或部分失败返回 `1`，被中断返回 `130`。诊断只给出检查项和处理建议。设备能否执行操作还取决于配对策略、当前应用和每一步审批。网页和设备入口共用[应用列表校验](../../packages/protocol/src/runner/device.ts)，配对命令仅授权选定的范围。

### Browser Use

[浏览器入口](../../apps/runner/src/capabilities/browser/index.ts)通过会话接口提供导航、网页结构、截图、元素操作、滚动、标签页和受限文件传输。驱动直接使用[官方 Browser Use Python 库](https://github.com/browser-use/browser-use)，固定版本为 `1.0.12`，由官方 `Browser` 连接独立的本地 Chromium 进程。点击和输入使用 Browser Use 的 `ax.AxHelpers`，出站检查、文件授权、标签页和元素引用时效由适配器约束。推理和工具选择留在 Pi。不会再启动另一个拿着模型密钥自行规划的 Agent。

- 工作环境浏览器未设置站点列表时使用 Chromium 的网络配置，可访问本机、内网和公网的 HTTP、HTTPS 和 WebSocket 服务。显式设置列表时通过本地代理将请求限制到指定的 HTTPS 站点。只浏览模式额外限制请求方法为 `GET`、`HEAD`、`OPTIONS`。网页搜索和直接获取独立于浏览器配置。
- 网页结构里的元素引用只对应最近一次有效的观察。目标页面变化后要重新读取。模型不能注入 JavaScript、Python、调试指令或任意本机文件名。文件操作只接受经工作区检查的路径或工具产生的副本。
- 独立会话不代表网页无副作用。即使只导航，目标站点也能接收请求、观察来源、运行页面脚本。管理员应仅允许可信目标，避免把带凭证的 URL 放入团队对话。

### Office

[Office 入口](../../apps/runner/src/capabilities/office/index.ts)按引擎报告当前操作。`office` 与 `office-render` 可以分别启用。前者通过固定的 Python 文档操作读取、创建和编辑 DOCX、XLSX、PPTX。后者通过 [DeepSeek LibreOffice Kit](https://github.com/deepseek-ai/dsh-libreoffice-kit/blob/master/packages/entry/README.zh.md) 转换格式、渲染页或单元格区域及重算公式。写入公式和得到新计算结果是两步。

[工作区文件接口](../../apps/runner/src/machine/workspace.ts)核对输入，执行器只收到本次获准的文件。两个引擎都需要非 root macOS 工作环境提供的系统隔离。单个文件上限为 20 MiB，[归档检查](../../apps/runner/src/capabilities/office/inspect.ts)还限制解压总量并拒绝宏等内容。每次调用在临时目录处理输入和输出，输出以新文件导入工作区。处理已存在的文档时保留原件，继续操作应使用工具实际返回的路径。复杂版式需要用渲染结果核对。局部编辑不能保证保留各种第三方软件的私有格式。

### Computer Use

[电脑工具](../../apps/runner/src/features/computer.ts)沿用[设备服务](../../apps/server/src/features/devices)和[设备协议](../../packages/protocol/src/runner/device.ts)。浏览器与电脑的截图只在需要视觉输入时提供给当前模型。所有者应先从目标窗口移除敏感内容，不能依靠其他窗口遮挡。最终回复和主动交付的文件仍对团队可见。

1. 只在成员本人发起的 Bot 直接对话中声明，且本人的设备在线并开放电脑操作，所选模型支持图片输入。群聊、转交的任务和例行任务没有该工具。
2. Server 核对任务来源、实时工具调用、目标设备和本机上报的能力。只有所有者能查看并批准这次请求的详情。每次操作都要重新判断，持续文件授权不能用于控制电脑。
3. 设备按应用列表、窗口标题和本次批准的参数选择目标。每步都复核组件仍已启用且与启动时为同一安装。Swift 在本机弹窗显示来源声明、目标应用、窗口、动作及数据去向，默认拒绝。所有者核对网页后选择「仅允许此次」才执行。确认后再次核对会话和窗口，遇到目标变化、权限缺失或请求取消时停止。
4. 设备把获准的窗口截图传到 Server，工作环境用任务令牌领取并验证图片。每张最多 2 MiB。工作环境只在内存中保留本轮最后一次电脑操作的私密结果，供下一次模型请求使用。检查点里只保留占位信息。操作帧有效期为 60 秒，单击、滚动或替换文本只可使用已投递的帧一次。执行这些动作前，设备会在本机重新截图，核对图片和辅助功能控件的摘要。核对用的图片不离开设备。
5. [模型转发入口](../../apps/server/src/core/llm/llm.ts)在发送前用原任务令牌、调用编号、图片摘要和媒体类型向设备服务领取一次授权。携图请求使用独立会话编号，要求 SDK 关闭重试、续传和缓存。失败后不自动重发图片。模型服务如何留存数据由提供方决定，已发出的图片无法撤回。
6. 插话、工作环境断线或模型自动重试会使待发的图片和操作帧失效。该任务不再允许电脑操作。需要继续时先核对实际窗口，再发起新任务并重新批准。

### 原生组件的来源和发布

[构建脚本](../../apps/computer-use/macos/build.mjs)固定 `@deepseek-ai/dsh-cua-macos@0.3.0-rc.4` 的[来源和 SHA512](../../apps/computer-use/macos/provenance/upstream.json)。先校验压缩包，再提取 Swift 文件，排除上游 `Main.swift`。临时 SwiftPM 工程让 Minibot 入口直接调用窗口捕获、辅助功能和指针操作代码。应用附带 DSH、Cua Driver 的 MIT 声明和来源。升级上游时应复审操作范围和许可，更新摘要并重新运行 `pnpm test:computer`。运行时不加载 DSH 应用、其 MCP 服务或通用代码执行接口。

`pnpm build:computer` 产出独立 ZIP 和 `computer-release.json`，将清单放入 `apps/runner/dist`。Node CLI 和 macOS 版独立 Runner 在编译时固定仓库、版本、平台、架构、Team ID、ZIP 和可执行文件的 SHA256。基础包可以没有清单，此时拒绝安装电脑组件。正式版本从固定 GitHub 标签下载，离线版本用 `--archive` 指定绝对路径。两者都要匹配内置摘要。开发版使用独立的 `.dev` 标识，只接受同次构建的本地包。签名和公证流程见[原生构建说明](../../apps/computer-use/macos/README.md)。

安装器只解压通过验证的归档，核对唯一应用、所有者、文件模式、ACL、签名、标识和版本。正式包还须核验 Developer ID、Team ID 和公证。启用、使用前检查与授权是三件独立的事。后续使用重新检查托管记录、签名和本地可执行文件摘要。拒绝回退到系统路径中的其他程序。停用阻止新步骤。要中止正在等待的步骤，应拒绝弹窗、撤销本次操作或断开设备连接。

### 原生调用与取消

`ComputerDriver` 只接收五种步骤，即核对窗口、截取该窗口、单击、滚动和替换普通文本控件内容。模型不接触进程号、程序路径、系统窗口编号或原始控件树。窗口编号有效期 180 秒，帧有效期 60 秒。屏幕录制权限不能替代应用列表，也不能授权抓取整个桌面。为排除子窗口，截图和依赖截图的动作要求 macOS 14.2 及以上。

未授予屏幕录制权限时，[系统窗口列表可能省略窗口标题](https://developer.apple.com/videos/play/wwdc2019/701/)。仅核对窗口时，组件可用已授权的辅助功能查找标题完全一致的唯一窗口，再核对所属进程、窗口编号、位置及可见性。标题冲突、编号不符或存在多个候选窗口时停止。截图及后续动作必须另行检查屏幕录制权限。

1. 设备 Runner 通过标准输入传入一行有大小上限的 JSON，随即关闭输入。入口在 EOF 后校验协议、字段和动作，拒绝重复字段与第二条请求。`doctor`、`permissions` 只在本机管理入口使用。
2. 每次调用都由 LaunchServices 以独立应用身份启动新实例。启动器和应用通过临时私有 Unix 套接字核对双方的 UID、内核报告的进程号和可执行文件路径。启动器核对本次启动的应用实例和实际权限归属。身份不明时关闭能力。指令、截图和响应只经内存传输，连接建立后移除监听地址。
3. 原生应用检查系统会话和目标程序，只对唯一匹配的普通窗口继续。确认后重新核对窗口和辅助功能控件。弹窗中的来源信息用于和网页逐项核对。它本身不证明成员身份，不能因为 Mac 出现提示就同意。设备所有者仍须信任本机账号和当前桌面环境。
4. 取消、超时、断线或会话锁定会结束等待，撤销后不派发新动作。若在原生操作派发后收不到完整回执，保留结果未知状态，不重放。设备 Runner 只向服务端返回经校验的结果和固定错误分类。

## 取消、恢复和记录

| 工具 | 顺序 | 自动重放 | 团队工作记录 |
| --- | --- | --- | --- |
| `office` | 串行 | 禁止 | 仅执行概况 |
| `browser` | 串行 | 禁止 | 隐藏具体参数和结果 |
| `computer` | 串行 | 禁止 | 隐藏具体参数和结果，审批详情由本人另行领取 |

[工具策略](../../apps/runner/src/tools/policy.ts)和[记录规则](../../packages/protocol/src/common/tool-metadata.ts)分开判断调度、恢复和可见性。只有明确标记为 `safe` 的工具可按既有约定重放。`verify` 在没有可靠核验手段时与 `never` 同样处理。恢复通信重发已经产生的事件，不据此重新提交表单、写文件或点击窗口。结果不确定时让用户先核对外部状态。

Runner 先按可信规则生成可展示的事件，Server 再按内置表检查。私密工具保留调用编号、工具名和执行状态，便于关联本人审批。原始输入、页面内容和图片不能直接追加到普通会话、摘要和工作日志。当前模型仍然能看到执行所需数据，模型服务的留存规则及最终生成的自然语言不受日志脱敏控制。

跨任务会话和任务恢复使用两份不同的记录。Pi Durable 的[检查点读写](../../apps/runner/src/jobs/durable-files.ts)用任务令牌和任务 ID 派生密钥，对主记录、附属文件和回收时的临时文件逐行使用 AES-256-GCM。恢复时须由 Server 重投原任务，无法验证完整记录时停止恢复。待确认的消息事件另行保存，普通对话、记忆、工作文件和备份仍要按敏感数据保护。日志隐藏规则不能替代本机账号隔离。

任务结束、取消、失败或 Runner 停止时，生命周期对象先通知取消，再释放属于任务的资源。清理可重复请求，只执行一次。短暂断线与新任务分别处理。恢复记录可以重建任务进度，不能重建浏览器进程或沿用设备的临时许可。

## 改引擎时要动哪些文件

- 替换实现时保留能力接口和现有的操作协议。在对应目录加入驱动和契约测试，在装配入口选择驱动。涉及部署配置再同步安装器与文档。
- 新增工具时，把模型可见字段写入协议包，在 `features` 创建一个工具并登记一次，声明执行顺序、恢复策略和可见性。按需说明放入 `skills/minibot/references`。新设备动作还须补齐所有者页面、本机策略、申请、取消、回执和结果转移。
- 本地 [MCP stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) 只供可信适配器使用。Server 管理的团队 MCP 连接仍走远端 HTTP，不把安装本机程序或传入任意启动命令开放给模型。
- [模块依赖测试](../../packages/lint-rules/src/index.test.ts)覆盖静态导入、转出和字面量动态导入。提交前用 `pnpm check`、`pnpm test`、`pnpm build` 和 `pnpm build:runner` 检查两种入口。真实驱动联调只使用专用临时配置、合成文件和空白浏览器会话。设备测试使用可替换驱动，任何真实屏幕操作都需要本人现场确认。

### 验证真实引擎

以下变量仅供测试使用，均为绝对路径。未提供对应引擎时，`pnpm test` 跳过相应的真实驱动用例，其他用例仍可运行。

| 用例 | 准备 |
| --- | --- |
| [浏览器](../../apps/runner/src/capabilities/browser/browser-use.test.ts) | `MINIBOT_TEST_BROWSER_PYTHON` 指向安装了指定版本 Browser Use 的解释器，`MINIBOT_TEST_CHROMIUM` 指向浏览器可执行文件。用临时 HTTPS 站点验证浏览、交互和文件传输。 |
| [Office](../../apps/runner/src/capabilities/office/index.test.ts) | `MINIBOT_TEST_OFFICE_PYTHON` 指向装有三个文档库的独立基础解释器。测试会从它创建共享基础包的临时虚拟环境。`MINIBOT_TEST_DSOFFICE` 指向 LibreOffice Kit 的 `lib/cli.js`。 |
| [电脑操作](../../apps/server/src/features/devices/operations.test.ts) | 用测试设备与模拟模型验证授权、失效和 `/api/stream` 单次投递，无需开启个人电脑权限。 |
