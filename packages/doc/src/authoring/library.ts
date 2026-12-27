/**
 * 预装组件也使用普通的声明式组件清单。文档创建时只锁定实际用到的定义及其依赖。
 * 参数在解析后按属性替换，不允许改变节点类型、标识或插槽结构。
 */
import { componentSchema, type ComponentSpec } from "#schema/index";

function compose(
  description: string,
  inputs: string[],
  source: string,
  slots: string[] = [],
  events: string[] = [],
) {
  return componentSchema.parse({
    version: "1.0.0",
    description,
    inputs,
    slots,
    events,
    source,
    fallback: description,
  });
}

/** 创建时用的默认版本。已锁定的文档优先使用自己的定义。 */
export const builtins: Record<string, ComponentSpec> = {
  MetricCard: compose(
    "带说明的指标",
    ["label", "value", "unit", "hint", "tone"],
    '<Section variant="metric"><Value label="{{props.label}}" value="{{props.value}}" unit="{{props.unit}}" hint="{{props.hint}}" tone="{{props.tone}}" variant="metric"/><Outlet/></Section>',
    ["default"],
  ),
  TaskList: compose(
    "可联动的任务清单",
    ["rows", "title", "select", "owner", "status", "limit"],
    '<Repeat variant="tasks" title="{{props.title}}" rows="{{props.rows}}" bind:select="{{props.select}}" filter:owner="{{props.owner}}" filter:status="{{props.status}}" limit="{{props.limit}}"><Value variant="task" label="{{row.title}}" value="{{row.status}}" hint="{{row.owner}}"/><Outlet/></Repeat>',
    ["default"],
  ),
  Dashboard: compose(
    "指标与图表面板",
    ["title", "columns"],
    '<Section title="{{props.title}}"><Grid columns="{{props.columns}}"><Outlet/></Grid><Outlet name="details"/></Section>',
    ["default", "details"],
  ),
  Approval: compose(
    "审核说明与业务按钮",
    ["title", "hint", "request", "label"],
    '<Section title="{{props.title}}" variant="callout"><Value value="{{props.hint}}"/><Outlet/><Action request="{{props.request}}" label="{{props.label}}"/></Section>',
    ["default"],
  ),
  Timeline: compose(
    "按时间展示进度",
    ["rows", "title"],
    '<Repeat variant="timeline" rows="{{props.rows}}" title="{{props.title}}"><Value label="{{row.date}}" value="{{row.title}}" hint="{{row.detail}}"/><Outlet/></Repeat>',
    ["default"],
  ),
  ProgressReport: compose(
    "关联架构图和待办",
    ["title", "rows", "select", "owner"],
    '<Section title="{{props.title}}"><Outlet name="graph"/><TaskList rows="{{props.rows}}" select="{{props.select}}" owner="{{props.owner}}"/><Outlet/></Section>',
    ["graph", "default"],
  ),
  Kanban: compose(
    "按任务状态分栏",
    ["rows", "select"],
    '<Grid columns="3">' +
      [
        ["todo", "待处理"],
        ["active", "进行中"],
        ["done", "已完成"],
      ]
        .map(
          ([status, title]) =>
            `<TaskList title="${title}" status="${status}" rows="{{props.rows}}" select="{{props.select}}"/>`,
        )
        .join("") +
      "</Grid>",
  ),
};
