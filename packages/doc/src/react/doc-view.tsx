/**
 * 统一阅读器。每个节点单独订阅运行时，插槽沿用原 ID，表单和重复行状态由实例隔离。
 * 未启用的代码组件只显示备用内容，宿主可以单独停用某个已锁定的版本。
 */
import {
  Component,
  createContext,
  memo,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ComponentSpec, Scalar, Values } from "#schema/index";
import type { ReadingView, Receipt, TableReader } from "#runtime/view";
import {
  componentContext,
  componentResult,
  type ComponentDriver,
  type ComponentOutput,
} from "#sdk/index";
import { Markdown } from "./content.tsx";
import { Command, Field, Receipts } from "./controls.tsx";
import { items, display, interpolate, metricValue, type Props } from "#runtime/data";
import { Chart } from "./chart.tsx";
import { Brief, Segments } from "./report.tsx";
import { Graph } from "./graph.tsx";
import { Badge, Repeat, Table } from "./records.tsx";

/** 历史浏览器指定要标注的节点和记录。仅改变当前视图的展示，不会写入文档。 */
export type DocHighlight = {
  nodes: readonly string[];
  datasetId?: string | undefined;
  rowId?: string | undefined;
  fields?: readonly string[] | undefined;
};

/** 独立宿主只需要 view。代码执行与业务回执需要宿主显式接入。 */
export type DocViewProps = {
  wrapMarkdown?: ((id: string, content: ReactNode) => ReactNode) | undefined;
  view: ReadingView;
  renderTaskAction?: ((dataset: string, row: string) => ReactNode) | undefined;
  highlight?: DocHighlight | undefined;
  theme?: "light" | "dark" | undefined;
  driver?: ComponentDriver | undefined;
  readTable?: TableReader | undefined;
  disabled?: readonly string[] | undefined;
  receipts?: readonly Receipt[] | undefined;
};
type Host = Omit<DocViewProps, "receipts"> & { reveal: Set<string> };
const HostContext = createContext<Host | null>(null);
const empty: string[] = [];
const noResults: Receipt[] = [];

function useRevision(view: ReadingView, id: string) {
  const subscribe = useMemo(
    () => (callback: () => void) => view.subscribe(id, callback),
    [view, id],
  );
  const snapshot = () => view.revision(id);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function Script({
  id,
  spec,
  props,
  children,
}: {
  id: string;
  spec: ComponentSpec;
  props: Props;
  children: ReactNode;
}) {
  const { view, driver, theme } = useContext(HostContext)!;
  const [local, setLocal] = useState<Scalar>(null);
  const [result, show] = useState<{
    spec: ComponentSpec;
    args: string;
    output?: ComponentOutput;
  }>();
  const args = componentContext(
    spec,
    props,
    items(view, props)
      .slice(0, 200)
      .map((item) => item.values),
    local,
    theme,
  );
  const serialized = JSON.stringify(args);
  useEffect(() => {
    if (!driver) return;
    const controller = new AbortController();

    void driver(spec, JSON.parse(serialized), controller.signal)
      .then((value) => {
        if (!controller.signal.aborted)
          show({ spec, args: serialized, output: componentResult(spec, value) });
      })
      .catch(() => {
        if (!controller.signal.aborted) show({ spec, args: serialized });
      });
    return () => controller.abort();
  }, [driver, spec, serialized]);
  const current = result?.spec === spec && result.args === serialized ? result : undefined;
  const output = current?.output;
  const failed = current && !output;
  if (!driver || failed)
    return (
      <div className="mdoc-fallback">
        {spec.fallback}
        <small>{failed ? "组件运行失败" : "当前阅读器未启用代码组件"}</small>
        {children}
      </div>
    );
  if (!output)
    return (
      <div className="mdoc-note" aria-busy="true">
        {spec.fallback}
      </div>
    );
  return (
    <div className="mdoc-custom">
      {output.map((el, i) => {
        const key = el.type + "-" + i;
        switch (el.type) {
          case "title":
            return <h3 key={key}>{el.text}</h3>;
          case "value":
            return (
              <strong data-tone={el.tone} key={key}>
                {el.text}
              </strong>
            );
          case "bar":
            return (
              <label key={key}>
                {el.text}
                <progress value={el.percent ?? 0} max={100} />
              </label>
            );
          case "badge":
            return (
              <span className="mdoc-badge" key={key} data-tone={el.tone}>
                {el.text}
              </span>
            );
          case "button":
            return (
              <button
                type="button"
                key={key}
                onClick={() => {
                  setLocal(el.value ?? null);
                  if (el.event && props["on:" + el.event])
                    view.dispatch({ nodeId: id, event: el.event, value: el.value ?? null });
                }}
              >
                {el.text}
              </button>
            );
          default:
            return (
              <p key={key} data-tone={el.tone}>
                {el.text}
              </p>
            );
        }
      })}
      {children}
    </div>
  );
}

function Tabs({
  view,
  ids,
  props,
  row,
}: {
  view: ReadingView;
  ids: string[];
  props: Props;
  row: Values | undefined;
}) {
  const { reveal } = useContext(HostContext)!;
  const [active, select] = useState(ids[0]);
  const [dismissed, dismiss] = useState<Set<string>>();
  const target = reveal !== dismissed && ids.find((id) => reveal.has(id));
  const prefix = useId();
  const path = props["bind:value"];
  const current = path ? String(view.state[path.slice(5)] ?? active ?? "") : active;
  const selected = target || (current && ids.includes(current) ? current : ids[0]);
  const tablist = useRef<HTMLDivElement>(null);
  const previous = useRef(selected);
  useEffect(() => {
    if (previous.current === selected) return;
    previous.current = selected;
    const bar = tablist.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) bar.scrollIntoView({ block: "start" });
    if (document.activeElement === document.body)
      bar
        .querySelector<HTMLButtonElement>('[aria-selected="true"]')
        ?.focus({ preventScroll: true });
  }, [selected]);
  function open(id: string) {
    dismiss(reveal);
    if (path) view.select(path, id);
    else select(id);
  }
  return (
    <div className="mdoc-tabs" data-kind={props.variant}>
      <div ref={tablist} role="tablist" aria-label={props.title ?? "切换章节"}>
        {ids.map((id, i) => (
          <button
            role="tab"
            aria-selected={selected === id}
            key={id}
            type="button"
            id={prefix + id}
            tabIndex={selected === id ? 0 : -1}
            aria-controls={selected === id ? prefix : undefined}
            onClick={() => open(id)}
            onKeyDown={(e) => {
              const index =
                e.key === "ArrowRight"
                  ? (i + 1) % ids.length
                  : e.key === "ArrowLeft"
                    ? (i + ids.length - 1) % ids.length
                    : e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? ids.length - 1
                        : -1;
              if (index < 0) return;
              e.preventDefault();
              open(ids[index]!);
              e.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus();
            }}
          >
            {interpolate(view, view.nodes[id]?.props.title ?? id, row)}
          </button>
        ))}
      </div>
      {selected && (
        <div role="tabpanel" id={prefix} aria-labelledby={prefix + selected}>
          <Node key={selected} id={selected} row={row} />
        </div>
      )}
    </div>
  );
}

function Value({ props: p }: { props: Props }) {
  if (p.variant === "segments") return <Segments props={p} />;
  if (p.variant === "task")
    return (
      <div className="mdoc-task">
        <span data-status={p.value} aria-hidden="true">
          {["done", "succeeded", "已完成"].includes(p.value ?? "") ? "✓" : ""}
        </span>
        <span>{p.label}</span>
        <span className="mdoc-note">{p.hint}</span>
        <Badge value={p.value ?? ""} />
      </div>
    );
  return (
    <div className="mdoc-value" data-tone={p.tone} data-kind={p.variant}>
      {p.label && <span>{p.label}</span>}
      {p.variant === "status" ? (
        <Badge value={p.value ?? ""} />
      ) : (
        <strong>
          {metricValue(p)}
          {p.unit && <small>{p.unit}</small>}
        </strong>
      )}
      {p.max && <progress value={Number(p.value) || 0} max={Number(p.max) || 1} />}
      {p.hint && <small>{p.hint}</small>}
    </div>
  );
}

class Boundary extends Component<
  { children: ReactNode; revision: number },
  { failed: boolean; revision: number }
> {
  override state = { failed: false, revision: 0 };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  static getDerivedStateFromProps(props: { revision: number }, state: { revision: number }) {
    return props.revision !== state.revision ? { revision: props.revision, failed: false } : null;
  }
  override render() {
    return this.state.failed ? <div role="alert">这个组件暂时无法显示</div> : this.props.children;
  }
}

type NodeProps = { id: string; row?: Values | undefined };

function Render({ id, row }: NodeProps) {
  const { view, disabled, readTable, highlight, reveal, wrapMarkdown, renderTaskAction } =
    useContext(HostContext)!;
  const node = view.nodes[id];
  if (!node) return null;
  const { type, slots } = node;
  const focusRow =
    highlight?.datasetId &&
    [node.props.rows, node.props["bind:status"]].includes(highlight.datasetId)
      ? highlight.rowId
      : undefined;
  const spec = view.doc.components[type];
  if (spec && disabled?.includes(type))
    return (
      <div className="mdoc-fallback">
        {spec.fallback}
        <small>组件已停用</small>
      </div>
    );
  const evaluate = (expr: string) => view.evaluate(expr, row);
  const fill = (text: string) => interpolate(view, text, row);
  if (node.props.visible && !evaluate(node.props.visible)) return null;
  if (type === "Markdown") {
    const content = <Markdown text={node.props.text ?? ""} fill={fill} />;
    return wrapMarkdown && !row ? wrapMarkdown(id, content) : content;
  }
  const p = Object.fromEntries(Object.entries(node.props).map(([k, v]) => [k, fill(v)]));
  const ids = slots.default ?? [];
  const render = (fields?: Values) =>
    ids.map((child) => <Node id={child} key={child} row={fields} />);
  const children = render(row);
  if (spec?.source) return <>{children}</>;
  if (spec?.code)
    return (
      <Script id={id} props={p} spec={spec}>
        {Object.values(slots)
          .flat()
          .map((key) => (
            <Node key={key} id={key} row={row} />
          ))}
      </Script>
    );
  switch (type) {
    case "Grid":
      return (
        <div
          className="mdoc-grid"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, Math.min(6, Math.trunc(Number(p.columns) || 2)))},minmax(0,1fr))`,
          }}
        >
          {children}
        </div>
      );
    case "Tabs":
      return <Tabs view={view} ids={ids} props={p} row={row} />;
    case "Section": {
      if (p.variant === "brief") return <Brief props={p}>{children}</Brief>;
      if (p.variant === "contents") return <>{children}</>;
      const Description = p.description && <p className="mdoc-note">{p.description}</p>;
      if (p.collapsible === "true" || p.collapsed)
        return (
          <details open={reveal.has(id) || p.collapsed !== "true"}>
            <summary>{p.title}</summary>
            {Description}
            {children}
          </details>
        );
      return (
        <section className="mdoc-section" data-kind={p.variant}>
          {p.title && (p.level === "3" ? <h3>{p.title}</h3> : <h2>{p.title}</h2>)}
          {Description}
          {children}
        </section>
      );
    }
    case "Value":
      return (
        <Value
          props={
            p["bind:value"]
              ? {
                  ...p,
                  value:
                    p.variant === "segments"
                      ? String(evaluate(p["bind:value"]) ?? "")
                      : display(evaluate(p["bind:value"])),
                }
              : p
          }
        />
      );
    case "Field":
      return <Field view={view} props={p} />;
    case "Form":
    case "Action":
      return (
        <Command
          key={JSON.stringify([node.version, view.doc.actions[p.request!]])}
          id={id}
          view={view}
          row={row}
          props={p}
          form={type === "Form"}
        >
          {children}
        </Command>
      );
    case "Chart":
      return <Chart view={view} props={p} rows={items(view, p, row)} focusRow={focusRow} />;
    case "FlowGraph":
      return (
        <Graph
          id={id}
          view={view}
          props={p}
          focusRow={focusRow}
          row={row}
          highlights={highlight?.nodes}
        />
      );
    case "Table":
      return (
        <Table
          view={view}
          props={p}
          row={row}
          readTable={readTable}
          focusRow={focusRow}
          fields={highlight?.fields}
        />
      );
    case "Repeat":
      return (
        <Repeat
          view={view}
          props={p}
          rows={items(view, p, row)}
          render={render}
          action={
            p.variant === "tasks" && p.rows && renderTaskAction
              ? (key) => renderTaskAction(p.rows!, key)
              : undefined
          }
          focusRow={focusRow}
        />
      );
    default:
      return null;
  }
}

const Node = memo(function Node({ id, row }: NodeProps) {
  const { view, highlight } = useContext(HostContext)!;
  const revision = useRevision(view, id);
  return (
    <div
      className="mdoc-node"
      data-highlight={highlight?.nodes.includes(id) ? "node" : undefined}
      data-node={id}
      data-type={view.nodes[id]?.type}
    >
      <Boundary revision={revision}>
        <Render id={id} row={row} />
      </Boundary>
    </div>
  );
});

/** 仅绘制正文。标题、分享、导航和在线状态由宿主决定，组件不发起 HTTP 请求。 */
export function DocView({
  wrapMarkdown,
  view,
  theme,
  highlight,
  driver,
  readTable,
  renderTaskAction,
  disabled = empty,
  receipts = noResults,
}: DocViewProps) {
  useRevision(view, "");
  const host = useMemo(() => {
    const reveal = new Set(highlight?.nodes);
    if (highlight) {
      const parents = new Map<string, string>();
      for (const [id, node] of Object.entries(view.nodes))
        for (const child of Object.values(node.slots).flat()) parents.set(child, id);
      for (const key of reveal) {
        const parent = parents.get(key);
        if (parent) reveal.add(parent);
      }
    }
    return {
      view,
      theme,
      driver,
      disabled,
      readTable,
      highlight,
      reveal,
      wrapMarkdown,
      renderTaskAction,
    };
  }, [view, theme, driver, disabled, readTable, highlight, wrapMarkdown, renderTaskAction]);
  return (
    <HostContext.Provider value={host}>
      <Receipts.Provider value={receipts}>
        <article className="mdoc" data-theme={theme}>
          {view.doc.roots.map((id) => (
            <Node id={id} key={id} />
          ))}
        </article>
      </Receipts.Provider>
    </HostContext.Provider>
  );
}
