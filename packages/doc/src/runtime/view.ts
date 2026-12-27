/**
 * 同一份已确认的文档可挂多个独立视图。订阅按依赖索引分发，界面状态永远不混入文档版本。
 * 宿主负责取数、鉴权与保存回执，运行时既不联网，也不会在收到补丁时执行动作。
 */
import type { Change, DocSnapshot, Scalar, Values, TableQuery, TablePage } from "#schema/index";
import { expandTree } from "#authoring/compile";
import { replayChanges, canonical } from "#model/change";
import { calculator, dependencies } from "#model/formulas";
import { checkInputs } from "#model/actions";

/** 阅读器明确提交的业务意图，身份和收件人由宿主在已保存的声明上重新解析。 */
export type DocIntent = {
  nodeId: string;
  rowId?: string | undefined;
  version: number;
  request: string;
  inputs: Values;
  idempotencyKey: string;
  confirmed: boolean;
};

/** 外部回执只透出显示所需的状态及信息，匿名受理人由宿主分隔。 */
export type Receipt = {
  id: string;
  nodeId: string;
  rowId?: string | undefined;
  version?: number;
  actionId?: string;
  inputs?: Values;
  submittedAt?: string;
  mine?: boolean;
  external?: boolean;
  status:
    | "waiting"
    | "unassigned"
    | "running"
    | "succeeded"
    | "failed"
    | "unknown"
    | "expired"
    | "cancelled";
  message: string;
  updatedAt: string;
};

/** 视图缺少动作处理器时仍能浏览和筛选。销毁时通知宿主取消未完成的请求。 */
export type ViewOptions = {
  initial?: Values | undefined;
  onRequest?: ((intent: DocIntent, signal: AbortSignal) => Promise<Receipt>) | undefined;
};

function makeIndex(doc: DocSnapshot) {
  const nodes = expandTree(doc);
  const index = new Map<string, Set<string>>();
  const windows = new Set(Object.keys(doc.datasets));
  function add(key: string, id: string) {
    if (!index.has(key)) index.set(key, new Set());
    index.get(key)!.add(id);
  }
  for (const [id, { type, props, slots }] of Object.entries(nodes)) {
    for (const [key, value] of Object.entries(props)) {
      if (key === "rows" || key === "bind:status") {
        add("data." + value, id);
        if (type !== "Table" || props.group || props.aggregate) windows.delete(value);
      }
      if (value.startsWith("view.")) add(value, id);
      const expressions = Array.from(value.matchAll(/\{\{([^{}]+)\}\}/g), (m) => m[1]!);
      if (key === "visible" || (key === "bind:value" && type === "Value")) expressions.push(value);
      for (const source of expressions)
        for (const path of dependencies(doc, source, true)) {
          if (path.startsWith("view.")) add(path, id);
          else {
            const dataset = path.split(".")[0]!;
            windows.delete(dataset);
            add("data." + dataset, id);
          }
        }
    }
    if (type === "FlowGraph" || type === "Tabs" || type === "Form")
      for (const child of slots.default ?? []) add("child." + child, id);
  }
  // 图和标签页直接读取子节点属性，子节点本身没有挂载订阅。把属性依赖也转给实际绘制它们的父节点。
  for (const [path, ids] of index) {
    if (path.startsWith("child.")) continue;
    for (const id of ids) for (const parent of index.get("child." + id) ?? []) ids.add(parent);
  }
  return { nodes, windows, dependents: (key: string) => index.get(key) ?? [] };
}

/** 需要完整数据的组件或表达式优先于分页。未在视图中使用的数据也不用下发明细。 */
export function windowable(doc: DocSnapshot) {
  return makeIndex(doc).windows;
}

/** 宿主应在查询返回较新的位置时补拉文档增量；视图切换会取消对旧结果的订阅。 */
export type TableReader = (query: TableQuery, signal: AbortSignal) => Promise<TablePage>;

/** 共享文档状态和更新游标，应用前检查整个批次的连续性。 */
export function createDocRuntime({ snapshot }: { snapshot: DocSnapshot }) {
  let doc = snapshot,
    tree = makeIndex(doc),
    closed = false;
  type Listener = (keys: Set<string>) => void;
  const listeners = new Set<Listener>();
  const views = new Set<() => void>();
  function replace(next: DocSnapshot, keys: Set<string>, structure: boolean) {
    if (closed) throw new Error("运行时已销毁");
    if (next.docId !== doc.docId) throw new Error("文档 ID 不一致");
    if (structure) {
      const previous = tree;
      tree = makeIndex(next);
      if (canonical(doc.roots) !== canonical(next.roots)) keys.add("");
      for (const id of new Set([...Object.keys(previous.nodes), ...Object.keys(tree.nodes)])) {
        const a = previous.nodes[id],
          b = tree.nodes[id];
        if (a !== b && canonical(a) !== canonical(b)) {
          keys.add(id);
          for (const parent of [
            ...previous.dependents("child." + id),
            ...tree.dependents("child." + id),
          ])
            keys.add(parent);
        }
      }
    }
    doc = next;
    for (const listener of listeners) listener(keys);
  }
  function applyChanges(changes: Change[]) {
    let cursor = doc.seq,
      structure = false;
    const accepted: Change[] = [];
    const keys = new Set<string>();
    for (const { seq, delta } of changes) {
      if (seq <= cursor) continue;
      if (seq !== cursor + 1) return { status: "gap", since: doc.seq } as const;
      accepted.push({ seq, delta });
      cursor = seq;
      if (delta.manifest || delta.datasets) {
        keys.add("*");
        structure = true;
      }
      if (Object.keys(delta.nodes).length) structure = true;
      for (const name of Object.keys(delta.rows))
        for (const id of tree.dependents("data." + name)) keys.add(id);
    }
    if (!accepted.length) return { status: "duplicate", since: doc.seq } as const;
    replace(replayChanges(doc, accepted), keys, structure);
    return { status: "applied", since: doc.seq } as const;
  }
  function createView(options: ViewOptions = {}) {
    if (closed) throw new Error("运行时已销毁");
    const subscriptions = new Map<string, Set<() => void>>();
    const revisions = new Map<string, number>();
    const controller = new AbortController();
    let local = { ...options.initial };
    let defaults = doc.initial;
    let state = { ...defaults, ...local };
    let calculate = calculator(doc, state);
    function notify(keys: Set<string>) {
      if (defaults !== doc.initial) {
        defaults = doc.initial;
        state = { ...defaults, ...local };
      }
      calculate = calculator(doc, state);
      const dirty = keys.has("*") ? subscriptions.keys() : keys;
      for (const key of dirty) {
        revisions.set(key, (revisions.get(key) ?? 0) + 1);
        for (const listener of subscriptions.get(key) ?? []) listener();
      }
    }
    listeners.add(notify);
    function dispose() {
      controller.abort();
      listeners.delete(notify);
      views.delete(dispose);
      subscriptions.clear();
      revisions.clear();
    }
    views.add(dispose);
    function select(path: string, value: Scalar) {
      if (controller.signal.aborted || !/^view\.[\p{L}\p{N}_-]+$/u.test(path)) return;
      const field = path.slice(5);
      if (field in Object.prototype || Object.is(state[field], value)) return;
      local = { ...local, [field]: value };
      state = { ...state, [field]: value };
      notify(new Set(tree.dependents(path)));
    }
    return {
      get doc() {
        return doc;
      },
      get nodes() {
        return tree.nodes;
      },
      get state(): Readonly<Values> {
        return state;
      },
      get interactive() {
        return !!options.onRequest && !controller.signal.aborted;
      },
      subscribe(key: string, listener: () => void) {
        if (controller.signal.aborted) throw new Error("视图已销毁");
        const group = subscriptions.get(key) ?? new Set();
        group.add(listener);
        subscriptions.set(key, group);
        return () => {
          group.delete(listener);
          if (!group.size) subscriptions.delete(key);
        };
      },
      revision: (key: string) => revisions.get(key) ?? 0,
      select,
      dispatch({ nodeId, event, value }: { nodeId: string; event: string; value: Scalar }) {
        const props = tree.nodes[nodeId]?.props;
        const path =
          props?.["on:" + event] ?? props?.["bind:" + (event === "change" ? "value" : event)];
        if (!path) throw new Error("节点没有绑定该事件");
        select(path, value);
      },
      evaluate: (source: string, row?: Values) =>
        (row ? calculator(doc, state, row) : calculate)(source),
      async request(
        nodeId: string,
        inputs: Values,
        idempotencyKey: string,
        confirmed = false,
        rowId?: string,
      ) {
        if (!options.onRequest || controller.signal.aborted)
          throw new Error("当前阅读器只允许查看");
        const node = tree.nodes[nodeId],
          request = node?.props.request,
          action = request && doc.actions[request];
        if (!node || !request || !action || !["Form", "Action"].includes(node.type))
          throw new Error("没有这个操作");
        if (action.disabled) throw new Error("这个操作已停用");
        if (action.confirm && !confirmed) throw new Error("请先确认操作");
        checkInputs(action, inputs);
        return options.onRequest(
          {
            nodeId,
            version: node.version,
            request,
            inputs,
            idempotencyKey,
            confirmed,
            ...(rowId && { rowId }),
          },
          controller.signal,
        );
      },
      dispose,
    };
  }
  return {
    get snapshot() {
      return doc;
    },
    createView,
    applyChanges,
    reset: (next: DocSnapshot) => replace(next, new Set(["*"]), true),
    dispose() {
      closed = true;
      for (const dispose of views) dispose();
      listeners.clear();
    },
  };
}

/** 宿主保存单个运行时，可以为多个窗口创建视图。 */
export type DocRuntime = ReturnType<typeof createDocRuntime>;

/** 阅读器只订阅需要显示的 ID。空字符串订阅根列表。 */
export type ReadingView = ReturnType<DocRuntime["createView"]>;
