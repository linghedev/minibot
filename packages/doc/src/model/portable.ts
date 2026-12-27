/**
 * 离线或跨宿主复制时保留阅读和本地筛选，清除宿主标识、执行指令和运行规则。
 * 代码组件降级为声明式的静态文字，不能借导入启动脚本或旧业务。
 */
import type { DocSnapshot } from "#schema/index";

/** 生成可移交的副本。保留内部节点和行 ID，交给新宿主后再显式绑定动作。 */
export function portableDoc(input: DocSnapshot) {
  const doc = structuredClone(input);
  doc.docId = "offline";
  doc.rules = {};
  for (const data of Object.values(doc.datasets)) {
    if (
      data.window !== undefined ||
      (data.total !== undefined && data.total !== Object.keys(data.rows).length)
    )
      throw new Error("请先加载完整数据再导出");
    delete data.source;
  }
  for (const [name, action] of Object.entries(doc.actions)) {
    doc.actions[name] = {
      label: action.label,
      target: "maintainer",
      intent: "请在新宿主中重新配置",
      disabled: true,
      inputs: action.inputs,
    };
  }
  for (const spec of Object.values(doc.components))
    if (spec.code) {
      delete spec.code;
      spec.source =
        '<Value value="' +
        spec.fallback.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("{{", "{ {") +
        '"/>' +
        spec.slots.map((name) => '<Outlet name="' + name + '"/>').join("");
    }
  return doc;
}
