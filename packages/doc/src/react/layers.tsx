/**
 * 立体图把同一组节点放在一层。选择插画时轮换组内节点，右侧条目可以精确选中。
 * 只有文档明确声明的角色才使用对应插画，其他节点用通用分层图。
 */
import { measure, partitions, type Shape } from "#runtime/diagram";
import { Shelf } from "./illustrations.tsx";
import { hue, Stage } from "./visual.tsx";

/** 布局与任务和连线视图共用选中值，侧重展示分组与明细。 */
export function Layers({
  groups,
  selected,
  choose,
  marked,
}: {
  groups: ReturnType<typeof partitions>;
  selected: Shape | undefined;
  choose: (item: Shape) => void;
  marked: (item: Shape) => boolean;
}) {
  return (
    <div className="mdoc-layers">
      {groups.map(({ id, title, members, illustration, state }, i) => {
        const current = members.findIndex((n) => n.id === selected?.id);
        const target = members[(current + 1) % members.length]!;
        const ratio = members.map((n) => measure(n.props).fraction).find((n) => n !== undefined);
        return (
          <div key={id} className="mdoc-slice" data-color={hue(i, members[0]!.props.tone)}>
            <button
              className="mdoc-platform"
              type="button"
              aria-label={`查看${target.props.label ?? target.id}`}
              onClick={() => choose(target)}
            >
              <Shelf kind={illustration} progress={ratio ?? (state.tone === "positive" ? 1 : 0)} />
            </button>
            <div className="mdoc-layer-content">
              <h3>
                <small>{String(i + 1).padStart(2, "0")}</small>
                <span>{title}</span>
                <Stage value={state.text} />
              </h3>
              {members.map((n) => {
                const { props: p } = n;
                const metric = measure(p).text;
                return (
                  <button
                    type="button"
                    className="mdoc-layer-item"
                    key={n.id}
                    aria-pressed={selected?.id === n.id}
                    data-highlight={marked(n) ? "vertex" : undefined}
                    onClick={() => choose(n)}
                  >
                    <span>
                      {p.group ? (p.label ?? n.id) : p.description || p.detail || p.label || n.id}
                    </span>
                    {metric ? (
                      <span>{metric}</span>
                    ) : members.length > 1 ? (
                      <Stage value={p.status} />
                    ) : p.group && p.detail ? (
                      <span>{p.detail}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
