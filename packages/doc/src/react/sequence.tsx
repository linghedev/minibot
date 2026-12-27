/**
 * 按 Edge 的声明顺序回放调用。时间只作标注，展示节奏固定。
 * 读者主动开始才会启动定时器，暂停、翻步、切走章节或卸载均停止播放。
 */
import { useEffect, useRef, useState } from "react";
import type { ReadingView } from "#runtime/view";
import type { Props } from "#runtime/data";
import type { diagram, Shape } from "#runtime/diagram";
import { hue, Stage, statusHue } from "./visual.tsx";

type Trace = ReturnType<typeof diagram>;

/** 参与者沿用图的节点选择，当前步骤可单独绑定到读者的视图字段。 */
export function Sequence({
  model,
  view,
  props,
  selected,
  choose,
  marked,
}: {
  model: Trace;
  view: ReadingView;
  props: Props;
  selected: Shape | undefined;
  choose: (node: Shape) => void;
  marked: (node: Shape) => boolean;
}) {
  const { nodes, edges, byId } = model;
  const [local, setLocal] = useState<string>();
  const [play, setPlay] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const path = props["bind:step"];
  const field = path ? view.state[path.slice(5)] : local;
  const i = Math.max(
    0,
    edges.findIndex((e) => e.id === field),
  );
  const edge = edges[i],
    next = edges[i + 1]?.id;
  const ending = i === edges.length - 2;
  const playing = play && Boolean(next);
  function jump(index: number) {
    setPlay(false);
    const id = edges[index]?.id;
    if (!id) return;
    if (path) view.select(path, id);
    else setLocal(id);
  }
  useEffect(() => {
    if (!play || !next) return;
    const timer = setTimeout(() => {
      if (path) view.select(path, next);
      else setLocal(next);
      if (ending) setPlay(false);
    }, 2300);
    return () => clearTimeout(timer);
  }, [play, view, next, path, ending]);
  useEffect(() => {
    const root = scroller.current;
    const target = root?.querySelectorAll<HTMLButtonElement>(".mdoc-message")[i];
    if (!root || !target || !play) return;
    const y =
      target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
    if (y < root.scrollTop || y + target.offsetHeight > root.scrollTop + root.clientHeight)
      root.scrollTop = y - root.clientHeight / 2;
    const arrow = target.querySelector(".mdoc-exchange");
    if (arrow && root.scrollWidth > root.clientWidth)
      root.scrollLeft +=
        arrow.getBoundingClientRect().left +
        arrow.getBoundingClientRect().width / 2 -
        root.getBoundingClientRect().left -
        root.clientWidth / 2;
  }, [i, play]);
  const pos = new Map(nodes.map((n, index) => [n.id, index]));
  const count = nodes.length;
  const name = (key: string) => byId.get(key)?.props.label ?? key;
  const endpoint = (a: Shape) => hue(pos.get(a.id)!, a.props.tone);
  return (
    <>
      <div className="mdoc-trace">
        <div className="mdoc-trace-title">
          <h3>{props.title ?? "调用时序"}</h3>
          {edge && (
            <span>
              {i + 1} / {edges.length}
            </span>
          )}
        </div>
        <div className="mdoc-trace-scroll" ref={scroller}>
          <div className="mdoc-lifelines" style={{ minWidth: count * 50 }}>
            <div className="mdoc-actors">
              {nodes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  data-color={endpoint(n)}
                  aria-pressed={selected?.id === n.id}
                  onClick={() => choose(n)}
                  data-highlight={marked(n) ? "vertex" : undefined}
                >
                  {name(n.id)}
                </button>
              ))}
            </div>
            <div className="mdoc-messages">
              {nodes.map((n, j) => (
                <i
                  className="mdoc-lifeline"
                  key={n.id}
                  data-color={endpoint(n)}
                  style={{ left: (100 * (j + 0.5)) / count + "%" }}
                />
              ))}
              {edges.map((step, j) => {
                const p = step.props;
                const a = pos.get(p.from!)!,
                  b = pos.get(p.to!)!;
                const self = a === b,
                  back = a > b;
                const center = (100 * (Math.min(a, b) + 0.5)) / count;
                const label = p.label || name(p.from!) + " → " + name(p.to!);
                const color = statusHue(step, endpoint(nodes[a]!));
                return (
                  <button
                    type="button"
                    key={step.id}
                    className="mdoc-message"
                    data-color={color}
                    aria-label={`第 ${j + 1} 步，${name(p.from!)} 到 ${name(p.to!)}，${label} ${p.time ?? ""}`}
                    aria-pressed={step.id === edge?.id}
                    onClick={() => jump(j)}
                    data-highlight={marked(step) ? "vertex" : undefined}
                  >
                    <span className="mdoc-step">{String(j + 1).padStart(2, "0")}</span>
                    <span
                      className="mdoc-exchange"
                      data-back={back || undefined}
                      data-loop={self || undefined}
                      data-kind={p.kind}
                      style={{
                        left: center + "%",
                        width: (100 * (self ? 0.35 : Math.abs(a - b))) / count + "%",
                      }}
                    >
                      <span>{label}</span>
                      <i />
                    </span>
                    {p.time && <span className="mdoc-elapsed">{p.time}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {edges.length > 1 && (
          <div className="mdoc-player">
            <button
              type="button"
              aria-pressed={playing}
              onClick={() => {
                if (playing) setPlay(false);
                else {
                  if (!next) jump(0);
                  setPlay(true);
                }
              }}
            >
              {playing ? "暂停" : "回放过程"}
            </button>
            <button type="button" disabled={!i} onClick={() => jump(i - 1)}>
              上一步
            </button>
            <button type="button" disabled={!next} onClick={() => jump(i + 1)}>
              下一步
            </button>
          </div>
        )}
      </div>
      {edge && (
        <figcaption className="mdoc-node-note" aria-live="polite">
          <div>
            <div className="mdoc-note-title">
              <strong>{edge.props.label || "第 " + (i + 1) + " 步"}</strong>
              <span>
                {name(edge.props.from!)} → {name(edge.props.to!)}
              </span>
              {edge.props.time && <span>{edge.props.time}</span>}
              <Stage value={edge.props.status} />
            </div>
            {edge.props.detail && <p>{edge.props.detail}</p>}
          </div>
        </figcaption>
      )}
    </>
  );
}
