/** 手动布局、双向连线与窄屏缩放必须保持节点的相对位置。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visualReport } from "#examples";
import { compileDoc } from "#authoring/compile";
import { diagram } from "#runtime/diagram";
import { createDocRuntime } from "#runtime/view";
import { layout, connector } from "./layout.ts";

test("两条路径不同方向，节点位置相同，320 像素屏幕的正文中可以看到全图", () => {
  const runtime = createDocRuntime({ snapshot: compileDoc(visualReport) });
  const view = runtime.createView();
  for (const width of [270, 340, 740]) {
    const positions = ["writeGraph", "submitGraph"].map((graphId) => {
      const n = view.nodes[graphId]!;
      const { nodes, edges } = diagram(view, n.props, n.slots.default!);
      const plot = layout(nodes, edges, "topology", "TB", width);
      assert.ok(plot.width * 0.86 <= width);
      for (const edge of edges) {
        const from = plot.vertices.get(edge.props.from!)!,
          to = plot.vertices.get(edge.props.to!)!;
        const path = connector(from, to, plot.vertical).path;
        const coords = path.match(/-?[\d.]+/g)!.map(Number);
        assert.ok(coords.every(Number.isFinite));
        if (from.y === to.y)
          assert.equal(Math.sign(coords.at(-2)! - coords[0]!), Math.sign(to.x - from.x));
        else assert.equal(Math.sign(coords.at(-1)! - coords[1]!), Math.sign(to.y - from.y));
      }
      return nodes.map(({ id }) => {
        const { x, y, w, h } = plot.vertices.get(id)!;
        return [x, y, w, h];
      });
    });
    assert.deepEqual(positions[0], positions[1]);
  }
  runtime.dispose();
});
