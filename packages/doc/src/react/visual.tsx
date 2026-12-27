/**
 * 工程图和报表共用的分类色、选项和任务摘要。颜色由阅读器调色板提供，
 * 不把文档作者输入的文字传给样式或 SVG 引用。
 */
import { useLayoutEffect, useState, type RefObject } from "react";
import { status } from "#runtime/data";
import { measure, type Shape } from "#runtime/diagram";

const palette = ["violet", "blue", "teal", "orange", "rose", "olive"];

/** 只根据实际可用宽度调整图形，不依赖宿主窗口或侧栏布局。 */
export function useWidth(root: RefObject<HTMLElement | null>) {
  const [width, resize] = useState(780);
  useLayoutEffect(() => {
    const element = root.current!;
    const observer = new ResizeObserver((entries) => {
      const size = entries[0]?.contentRect.width;
      if (size) resize(Math.round(size));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);
  return width;
}

/** 模块颜色只跟分组或显式色名关联，状态图另按状态着色。 */
export function hue(index: number, name?: string) {
  return name && palette.includes(name) ? name : palette[index % palette.length]!;
}

/** 任务状态缺失时保留模块色，已有状态同时给出文字。 */
export function statusHue(item: Shape, fallback: string) {
  switch (status(item.props.status).tone) {
    case "active":
      return "orange";
    case "positive":
      return "teal";
    case "muted":
      return "neutral";
    case "warning":
    case "negative":
      return "rose";
    default:
      return fallback;
  }
}

/** 仅切换本地展示方式，表单内也不会触发提交。 */
export function Switches({
  label,
  options,
  current,
  choose,
}: {
  label: string;
  options: Record<string, string>;
  current: string;
  choose: (key: string) => void;
}) {
  return (
    <div className="mdoc-switches" role="group" aria-label={label}>
      {Object.entries(options).map(([key, text]) => (
        <button key={key} type="button" aria-pressed={current === key} onClick={() => choose(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** 省略没有值的状态，不用颜色单独表达含义。 */
export function Stage({ value }: { value: string | undefined }) {
  const meta = status(value);
  return meta.text ? (
    <span className="mdoc-stage" data-tone={meta.tone}>
      <i aria-hidden="true" />
      {meta.text}
    </span>
  ) : null;
}

/** 负责人头像只显示在本地，不依赖宿主、外部图片或成员 ID。 */
export function Face({ shape }: { shape: string | undefined }) {
  return (
    <span className="mdoc-face" data-shape={shape} aria-hidden="true">
      <i />
    </span>
  );
}

/** 点选节点展示当前行的最新任务说明，长文本不受图内标签宽度限制。 */
export function NodeNote({
  item,
  color,
  person,
}: {
  item: Shape;
  color: string;
  person?: boolean;
}) {
  const p = item.props;
  return (
    <figcaption className="mdoc-node-note" data-color={color} aria-live="polite">
      {(person || p.owner) && <Face shape={p.kind} />}
      <div>
        <div className="mdoc-note-title">
          <strong>{p.label ?? item.id}</strong>
          {p.owner && <span>{p.owner}</span>}
          <Stage value={p.status} />
          {p.value && <span>{measure(p).text}</span>}
        </div>
        {p.description && p.description !== p.label && <p>{p.description}</p>}
        {p.detail && p.detail !== p.description && <p>{p.detail.split("|").join(" · ")}</p>}
      </div>
    </figcaption>
  );
}
