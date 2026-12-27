# @minibot/doc

让 Bot 编写可局部更新的文档。正文使用 Markdown 和固定样式组件，数据按稳定 ID 组织。阅读器保存每个人的筛选和输入。持久化、身份、通知和动作执行由宿主提供。

工作区内直接引用包名。要移交给其他应用，在仓库根目录运行 `pnpm --filter @minibot/doc pack:local`，把 `packages/doc/dist/` 下的 tgz 文件交给接入方。离线安装包只包含 ESM、类型声明、样式、依赖清单和说明。依赖通常由应用自己的包管理器安装。使用 React 阅读器的应用需要 React 19，纯数据处理无需安装 React。

## 在另一个 React 项目打开文档

将归档放在应用目录，运行 `pnpm add ./minibot-doc-0.1.0.tgz react@19 react-dom@19`。下面的 TSX 在浏览器入口运行，假定页面有一个 `id="root"` 的元素。样例自带架构图、负责人筛选、任务清单和验收指标。没有连接执行者时，业务按钮只展示。

```tsx
import { createRoot } from "react-dom/client";
import { compileDoc, createDocRuntime, planPatch } from "@minibot/doc";
import { launchReport } from "@minibot/doc/examples";
import { DocView } from "@minibot/doc/react";
import "@minibot/doc/style.css";

const snapshot = compileDoc(launchReport, "launch");
const runtime = createDocRuntime({ snapshot });
const view = runtime.createView();
const root = createRoot(document.getElementById("root")!);
root.render(<DocView view={view} theme="light" />);

const { delta } = planPatch(snapshot, {
  idempotencyKey: "acceptance-20",
  ops: [
    {
      op: "updateRow",
      datasetId: "tests",
      rowId: "acceptance",
      expectedVersion: 1,
      set: { passed: 20 },
    },
  ],
});
runtime.applyChanges([{ seq: 2, delta }]);
```

同一个 `runtime` 可以创建多份 `view`。例如 `view.select("view.owner", "阿拓")` 只改变当前读者的筛选。页面退出时先调用 `root.unmount()`，再用 `view.dispose()` 释放单个视图。最后一个使用者调用 `runtime.dispose()` 会释放所有剩余视图。

## 运行协作周报示例

从 `@minibot/doc/examples` 导入 `visualReport`，用 `compileDoc(visualReport, "weekly")` 创建快照。沿用上面的阅读器初始化代码即可。示例不需要外部字体、图片或图表脚本。

| 读者操作                     | 声明                                                                                          | 保存的值                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 切换架构图、立体分层和进度图 | `FlowGraph kind="architecture"`，可指定 `variant="modules"`、`layers` 或 `progress`           | 视图切换只改变当前组件，`bind:select` 保留任务 ID        |
| 按步骤查看请求与返回         | `FlowGraph kind="sequence"`，按顺序声明 Edge 的 label、time、detail，返回边用 `kind="return"` | `bind:step` 保存 Edge ID                                 |
| 查看成员交接                 | `FlowGraph kind="team"`，成员指向唯一的 `kind="lead"`，负责人可指向 `kind="document"`         | 通过 `taskId` 与架构图共享选中值                         |
| 复核某一项                   | `Section variant="brief"` 内用 `Repeat variant="checks"`，默认列为 title 和 status            | `bind:select` 默认保存行 ID                              |
| 查看各项趋势                 | `Chart variant="dashboard"`，units、targets、baseline 均按 y 的顺序提供                       | `bind:series` 保存指标列名，`bind:select` 默认保存横坐标 |
| 切换技术路径                 | `Tabs` 内用 `FlowGraph kind="topology"`，同一个模块在不同图中保持相同坐标                     | `bind:value` 保存选中的章节 ID                           |

累计数据要按时间升序排列。只有在每个系列都提供首期之前的值 `baseline` 时，才允许切换到「新增」。任一期缺少数字时，不把缺失值当零。指标卡显示最新一期，点图中的日期查看当期读数。开发者可用 `view.select("view.page", "board")` 切到示例看板，用 `view.select("view.metric", "passed")` 查看验收趋势。

## 自己编写一份看板

```ts
import { compileDoc } from "@minibot/doc";

const report = compileDoc({
  title: "月度利润",
  source: `<Value id="total" label="累计利润" value="{{calc.net}}" unit="万元"/>
<Chart id="trend" rows="sales" x="month" y="profit" kind="line" bind:select="view.month"/>
<Table id="detail" rows="sales" columns="month,profit" labels="月份,利润" filter:month="view.month"/>`,
  formulas: { net: "sum(sales.profit)" },
  datasets: {
    sales: { rows: { jan: { month: "1 月", profit: 8 }, feb: { month: "2 月", profit: 13 } } },
  },
});
```

`source` 接受 Markdown 和固定的组件标签。给交互节点及需要独立维护的段落取稳定的 `id`。行地址是数据集别名加行 ID，顺序改变不影响寻址。更新节点或记录时提交目标的 `expectedVersion`，改结构时还要给 `expectedSeq`。`planPatch` 返回新快照、正向和反向变更，不写存储。版本冲突会抛 `DocConflict`，应重读冲突对象后再决定怎么合并。

## 接入在线数据和业务动作

- 接收来自存储或网络的完整快照时，用 `loadSnapshot(input)` 校验结构和绑定。单行更新用 `planRows`，高频数值可先用 `progressPatch` 合并。宿主验证调用者和幂等键，在存储事务内做版本检查，并为每次成功提交分配递增的 `seq`。
- 将确认过的变更传给 `runtime.applyChanges([{ seq, delta }])`。重复提交返回 `duplicate`，正常应用返回 `applied`。出现 `gap` 时整批不应用，从返回的 `since` 补齐。无法补齐则用 `runtime.reset(snapshot)` 更换同一文档的快照。
- 宿主自行实现历史记录时，用 `replayChanges(base, changes)` 依次应用已确认顺序的变更，返回新快照。若回放反向变更，`seq` 应写回退后的序号。将快照交给单独的只读视图，通过 `<DocView view={view} highlight={{ nodes: ["detail"], datasetId: "ledger", rowId: "m12", fields: ["profit"] }} />` 定位记录与单元格。历史视图不传 `onRequest`。
- `runtime.createView({ onRequest })` 选择性接入业务。回调接收 `DocIntent` 和 `AbortSignal`，返回 `Promise<Receipt>`。宿主需额外附上此视图对应的文档 ID 和 `seq`，在服务端重查节点、输入、权限和目标。把后续回执按时间倒序传给 `<DocView receipts={receipts} view={view} />`。任务完成、页面关闭或 HTTP 超时均不能代替业务回执。
- `windowable(snapshot)` 列出可以只保留列定义和窗口标记的数据集。传入 `DocView` 的 `readTable(query, signal)` 返回当前页和读取位置。图表、公式和其他需要全量数据的节点应收到完整数据或宿主事先授权的聚合结果。

## 可选入口

| 入口                                             | 用途                                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `@minibot/doc/schema`                            | 只加载 Zod 格式定义和类型                                                                                                             |
| `@minibot/doc/examples`                          | `launchReport`、`visualReport`、`profitReport`、`quotation` 四份可编译的输入                                                          |
| `@minibot/doc/react` 和 `@minibot/doc/style.css` | 阅读器和独立样式。页标题、导航、分享由应用提供                                                                                        |
| `@minibot/doc/sdk`                               | `defineComponent` 校验版本与声明，`componentContext` 投影输入，`componentResult` 检查输出                                             |
| `@minibot/doc/archive`                           | `await packDoc(snapshot)` 生成 Uint8Array。`await unpackDoc(bytes)` 验证并分配新 ID。`offlineHtml` 还需宿主提供可信的阅读器脚本和样式 |

优先把已有组件组合为 `source`，通过 `inputs`、`slots` 和 `<Outlet>` 传参和嵌套。代码组件需要宿主显式提供隔离的 `driver`。切勿在应用线程直接执行文档提供的代码。未配置驱动、组件被停用或执行出错时显示 `fallback`。

从 `@minibot/doc/archive` 导入 `markdownDoc`，调用 `markdownDoc(snapshot)` 得到静态 Markdown 字符串。传入完整快照，导出会按默认视图计算数值、筛选和分组，展开所有标签页和表格分页。代码组件使用后备文字，表单保留字段说明，文件中不包含业务执行指令和提交记录。

可移交的副本包含完整业务数据。导出前由宿主决定谁能拿到这些数据。格式 v1 的 `.mdoc` 使用无压缩 ZIP，最多 16 MiB、256 个条目。归档保留数据、节点、公式和声明式组件，移除源绑定与规则，停用业务动作，代码组件只保留后备展示。文件校验用于发现损坏，不能证明作者身份。
