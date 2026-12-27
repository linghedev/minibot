/**
 * 字段有两种归属。视图字段用于联动，表单字段只进入当前实例的提交。
 * 业务确认和回执由阅读器掌控，组件脚本不能代替人点击。
 */
import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import type { DocAction, Scalar, Values } from "#schema/index";
import type { ReadingView, Receipt } from "#runtime/view";
import { randomKey } from "#model/id";
import { display, navigate, resolve, split, type Props } from "#runtime/data";

type FormState = {
  action: DocAction;
  values: Values;
  disabled: boolean;
  set: (key: string, value: Scalar) => void;
};
const FormContext = createContext<FormState | null>(null);

/** 阅读器从宿主接收业务回执，不轮询模型。 */
export const Receipts = createContext<readonly Receipt[]>([]);

/** 从动作声明取得标签、选项与输入约束。缺少宿主时仍能使用纯筛选字段。 */
export function Field({ view, props }: { view: ReadingView; props: Props }) {
  const form = useContext(FormContext),
    id = useId();
  const name = props.name,
    path = props["bind:value"];
  const field = name ? form?.action.inputs[name] : undefined;
  const type = field?.type ?? props.type ?? "text";
  if (type === "button" && path)
    return (
      <button type="button" className="mdoc-jump" onClick={() => navigate(view, props)}>
        {props.label}
      </button>
    );
  const data = props.rows ? view.doc.datasets[props.rows] : undefined;
  const options =
    field?.options ??
    (data && props.column
      ? [
          ...new Set(
            Object.values(data.rows)
              .map((row) => String(row.values[props.column!] ?? ""))
              .filter(Boolean),
          ),
        ]
      : split(props.options));
  const value =
    (path ? resolve(view, path) : name ? form?.values[name] : null) ?? props.default ?? "";
  const required = field?.required ?? props.required === "true";
  function change(next: Scalar) {
    if (path) view.select(path, next);
    else if (name && field) form?.set(name, next);
  }
  const common = {
    id,
    required,
    disabled: !path && (!field || form?.disabled),
    placeholder: props.placeholder,
  };
  const label = props.label ?? field?.label ?? name;
  const control =
    type === "select" ? (
      <select {...common} value={String(value)} onChange={(e) => change(e.target.value)}>
        <option value="">{props.placeholder ?? (path ? "全部" : "请选择")}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    ) : type === "textarea" ? (
      <textarea
        {...common}
        rows={3}
        maxLength={field?.max ?? 4000}
        value={String(value)}
        onChange={(e) => change(e.target.value)}
      />
    ) : type === "boolean" || type === "checkbox" ? (
      <input
        {...common}
        type="checkbox"
        checked={value === true || value === "true"}
        onChange={(e) => change(e.target.checked)}
      />
    ) : (
      <input
        {...common}
        type={type === "number" || type === "date" ? type : "text"}
        min={field?.min ?? props.min}
        max={field?.max ?? props.max}
        step="any"
        value={String(value)}
        onChange={(e) =>
          change(
            type === "number"
              ? e.target.value === ""
                ? null
                : e.target.valueAsNumber
              : e.target.value,
          )
        }
      />
    );
  return (
    <label
      className="mdoc-field"
      data-toggle={type === "checkbox" || type === "boolean" || undefined}
      htmlFor={id}
    >
      {label && (
        <span>
          {label}
          {required && <span className="mdoc-required"> *</span>}
        </span>
      )}
      {control}
    </label>
  );
}

const labels: Record<Receipt["status"], string> = {
  waiting: "等待中",
  running: "进行中",
  unassigned: "等待维护者",
  unknown: "待核对",
  succeeded: "已完成",
  failed: "失败",
  expired: "已失效",
  cancelled: "已取消",
};

function History({ entries, action }: { entries: Receipt[]; action: DocAction }) {
  if (!entries.length) return null;
  return (
    <details className="mdoc-history">
      <summary>
        {entries.some((r) => r.mine === false) ? "提交记录" : "我的提交"}（{entries.length}）
      </summary>
      {entries.map((item) => (
        <article key={item.id}>
          <div>
            <time dateTime={item.submittedAt ?? item.updatedAt}>
              {new Date(item.submittedAt ?? item.updatedAt).toLocaleString("zh-CN")}
            </time>{" "}
            · {item.mine === false ? (item.external ? "外部提交" : "团队提交") : "我"} ·{" "}
            {labels[item.status]}
          </div>
          <dl>
            {Object.entries(item.inputs ?? {}).map(([name, value]) => (
              <div key={name}>
                <dt>{action.inputs[name]?.label ?? name}</dt>
                <dd>{display(value)}</dd>
              </div>
            ))}
          </dl>
          {item.message && <p>{item.message}</p>}
        </article>
      ))}
    </details>
  );
}

/** 提交按钮在原处展示确认、处理中和结果。失败重试沿用首次提交的键，修改参数时才创建新键。 */
export function Command({
  view,
  id,
  props,
  row,
  children,
  form,
}: {
  view: ReadingView;
  id: string;
  props: Props;
  row: Values | undefined;
  children: ReactNode;
  form: boolean;
}) {
  const receipts = useContext(Receipts);
  const action = view.doc.actions[props.request ?? ""];
  const [values, update] = useState<Values>({});
  const [confirm, ask] = useState(false);
  const [busy, submitting] = useState(false);
  const [result, accept] = useState<Receipt>();
  const [error, fail] = useState("");
  const attempt = useRef<{ key: string; signature: string } | null>(null);
  const inflight = useRef(false);
  if (!action) return <span>操作不可用</span>;
  const record = resolve(view, "row._id", row);
  const rowId = typeof record === "string" ? record : undefined;
  const history = receipts.filter((r) => r.nodeId === id && r.rowId === rowId);
  const scoped = history.filter(
    (r) =>
      (!r.version || action.once || r.version === view.nodes[id]?.version) &&
      (!r.actionId || r.actionId === props.request),
  );
  const current = scoped.find((r) => action.once === "document" || r.mine !== false);
  const latest = current && (!result || current.updatedAt >= result.updatedAt) ? current : result;
  const pending = latest && ["running", "waiting", "unknown", "unassigned"].includes(latest.status);
  const completed =
    !!action.once &&
    (latest?.status === "succeeded" ||
      scoped.some(
        (r) => r.status === "succeeded" && (action.once === "document" || r.mine !== false),
      ));
  const disabled = !view.interactive || action.disabled || busy || !!pending || completed;
  async function submit() {
    if (disabled || inflight.current || !action) return;
    if (action.confirm && !confirm) {
      ask(true);
      return;
    }
    const inputs = { ...values };
    for (const [k, v] of Object.entries(props))
      if (k.startsWith("param:")) inputs[k.slice(6)] = resolve(view, v, row);
    const signature = JSON.stringify([id, rowId, props.request, inputs]);
    if (attempt.current?.signature !== signature) attempt.current = { key: randomKey(), signature };
    inflight.current = true;
    submitting(true);
    fail("");
    try {
      const receipt = await view.request(id, inputs, attempt.current.key, confirm, rowId);
      accept(receipt);
      attempt.current = null;
    } catch (e) {
      fail(e instanceof Error ? e.message : "提交失败，请重试");
    } finally {
      inflight.current = false;
      ask(false);
      submitting(false);
    }
  }
  const content = (
    <>
      {props.title && <h3>{props.title}</h3>}
      {form && (
        <FormContext.Provider
          value={{
            action,
            values,
            disabled: !!disabled,
            set: (key, value) => {
              ask(false);
              update((prev) => ({ ...prev, [key]: value }));
            },
          }}
        >
          {children}
        </FormContext.Provider>
      )}
      {confirm && <p role="alert">{action.confirm}</p>}
      <div className="mdoc-action">
        <button
          type={form ? "submit" : "button"}
          className="mdoc-primary"
          disabled={!!disabled}
          onClick={form ? undefined : () => void submit()}
        >
          {busy ? "提交中…" : confirm ? "确认" : props.label || action.label}
        </button>
        {confirm && (
          <button type="button" disabled={busy} onClick={() => ask(false)}>
            取消
          </button>
        )}
        {(!view.interactive || action.disabled) && <span className="mdoc-note">仅供查看</span>}
        {latest && (
          <span
            role="status"
            className="mdoc-receipt"
            data-tone={
              latest.status === "failed"
                ? "negative"
                : latest.status === "succeeded"
                  ? "positive"
                  : "active"
            }
          >
            {latest.message || labels[latest.status]}
          </span>
        )}
        {error && <span role="alert">{error}</span>}
      </div>
      <History entries={history} action={action} />
    </>
  );
  return form ? (
    <form
      className="mdoc-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {content}
    </form>
  ) : (
    content
  );
}
