/**
 * 成员、汇总者和交付物使用同一组文档节点。连线使用实际按钮的中心，
 * 换行、字体尺寸和容器宽度变化时重新测量，不依赖宿主页面布局。
 */
import { useLayoutEffect, useRef, useState } from "react";
import { measure, type Shape, type teamStructure } from "#runtime/diagram";
import { Face, Stage } from "./visual.tsx";

type TeamModel = NonNullable<ReturnType<typeof teamStructure>>;
type Wire = { from: string; d: string; color: string };

/** 交接关系由结构决定；只选择成员不会修改业务任务或发送请求。 */
export function Team({
  team,
  choose,
  selected,
  marked,
  color,
}: {
  team: TeamModel;
  selected: Shape | undefined;
  choose: (node: Shape) => void;
  marked: (node: Shape) => boolean;
  color: (node: Shape) => string;
}) {
  const { people, hub, report } = team;
  const root = useRef<HTMLDivElement>(null);
  const [lines, connect] = useState<Wire[]>([]);
  useLayoutEffect(() => {
    const el = root.current!;
    const boxes = [...el.querySelectorAll<HTMLElement>("[data-port]")];
    function draw() {
      const base = el.getBoundingClientRect();
      const rects = boxes.map((button) => {
        const r = button.getBoundingClientRect();
        return {
          x: r.left - base.left + r.width / 2,
          y: r.top - base.top + r.height / 2,
          left: r.left - base.left,
          top: r.top - base.top,
          right: r.right - base.left,
          bottom: r.bottom - base.top,
        };
      });
      const lead = rects[people.length]!;
      const wires = people.map(({ id }, i) => {
        const start = rects[i]!;
        const vertical =
          start.bottom < lead.top &&
          boxes[i]!.parentElement!.getBoundingClientRect().width > base.width * 0.74;
        const fraction = (i + 0.5) / people.length - 0.5;
        const x = vertical ? start.x : start.right,
          y = vertical ? start.bottom : start.y;
        const endX = vertical ? lead.x + (lead.right - lead.left) * fraction : lead.left;
        const endY = vertical ? lead.top : lead.y + (lead.bottom - lead.top) * fraction;
        const midX = (x + endX) / 2,
          midY = (y + endY) / 2;
        const d = vertical
          ? `M${x} ${y} C${x} ${midY} ${endX} ${midY} ${endX} ${endY}`
          : `M${x} ${y} C${midX} ${y} ${midX} ${endY} ${endX} ${endY}`;
        return { from: id, d, color: boxes[i]!.dataset.color! };
      });
      const target = rects[people.length + 1];
      if (target)
        wires.push({
          from: hub.id,
          color: boxes[people.length]!.dataset.color!,
          d: `M${lead.right} ${lead.y} L${target.left - 4} ${target.y}m-5 -4 5 4-5 4`,
        });
      connect(wires);
    }
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    for (const box of boxes) observer.observe(box);
    draw();
    return () => observer.disconnect();
  }, [hub.id, people]);
  const action = (n: Shape) => ({
    onClick: () => choose(n),
    "aria-pressed": selected?.id === n.id,
    "data-highlight": marked(n) ? "vertex" : undefined,
  });
  const fraction = report && measure(report.props).fraction;
  return (
    <div
      ref={root}
      className="mdoc-team"
      data-report={report ? "yes" : "no"}
      data-compact={people.length <= 3 || undefined}
    >
      <svg className="mdoc-team-wires" aria-hidden="true">
        {lines.map((line) => (
          <path
            key={line.from}
            d={line.d}
            data-color={line.color}
            data-lit={
              line.from === selected?.id ||
              hub.id === selected?.id ||
              line.from === hub.id ||
              undefined
            }
          />
        ))}
      </svg>
      <div className="mdoc-people">
        {people.map((person) => {
          const p = person.props,
            m = measure(p);
          return (
            <button
              type="button"
              className="mdoc-member"
              key={person.id}
              {...action(person)}
              data-color={color(person)}
              data-port=""
            >
              <Face shape={p.kind} />
              <span>
                <span className="mdoc-member-heading">
                  <strong>{p.label ?? person.id}</strong>
                  {m.text && <span>{m.text}</span>}
                </span>
                {p.description && <span className="mdoc-role">{p.description}</span>}
                <Stage value={p.status} />
                {m.fraction !== undefined && (
                  <span className="mdoc-meter">
                    <i style={{ width: m.fraction * 100 + "%" }} />
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      <button type="button" className="mdoc-hub" {...action(hub)} data-color={color(hub)}>
        <span className="mdoc-orbit" data-color={color(hub)} data-port="">
          <Face shape="lead" />
        </span>
        <span className="mdoc-under">
          <strong>{hub.props.label ?? hub.id}</strong>
          <span>{hub.props.description}</span>
        </span>
      </button>
      {report && (
        <button
          type="button"
          className="mdoc-output"
          {...action(report)}
          data-color={color(report)}
        >
          <span className="mdoc-paper" data-port="">
            <i />
            <i />
            <i />
            {report.props.value && <strong>{measure(report.props).text}</strong>}
            {fraction !== undefined && (
              <span className="mdoc-meter">
                <i style={{ width: fraction * 100 + "%" }} />
              </span>
            )}
          </span>
          <span className="mdoc-under">
            <strong>{report.props.label ?? report.id}</strong>
            <Stage value={report.props.status} />
          </span>
        </button>
      )}
    </div>
  );
}
