/**
 * 记录阅读器。搜索、排序、翻页和选中都只发生在当前视图，数据更新后保留过滤条件。
 * 重复器给插槽传入当前行，用行 ID 维持展开、字段和交互状态。
 */
import { useEffect, useState, type ReactNode } from "react";
import { Checks } from "./report.tsx";
import type { ReadingView, TableReader } from "#runtime/view";
import type { Values, TableQuery, TablePage } from "#schema/index";
import {
  display,
  highlightedRow,
  selection,
  sortItems,
  tableData,
  status,
  conditions,
  items,
  type Props,
  type Item,
} from "#runtime/data";

type RecordsProps = {
  view: ReadingView;
  props: Props;
  rows: Item[];
  focusRow?: string | undefined;
};

/** 状态文字同时带有颜色和符号，离开图形依旧可读。 */
export function Badge({ value }: { value: string }) {
  const s = status(value);
  return (
    <span data-tone={s.tone} className="mdoc-badge">
      <i />
      {s.text || "未设置"}
    </span>
  );
}

type TableProps = Omit<RecordsProps, "rows"> & {
  row: Values | undefined;
  readTable: TableReader | undefined;
  fields?: readonly string[] | undefined;
};

function useWindow(
  version: number | undefined,
  read: TableReader | undefined,
  query: TableQuery,
  filter: string,
  go: (cursor: { filter: string; index: number }) => void,
) {
  const [result, show] = useState<{ key: string; data?: TablePage }>();
  const [retry, attempt] = useState(0);
  const key = JSON.stringify([version, query, retry]);
  useEffect(() => {
    if (version === undefined || !read) return;
    const controller = new AbortController();
    const [, params] = JSON.parse(key) as [number, TableQuery, number];
    const start = setTimeout(
      () => {
        void read(params, controller.signal)
          .then((data) => {
            if (controller.signal.aborted) return;
            const size = params.limit!;
            if (params.offset && params.offset >= data.total) {
              go({ filter, index: Math.max(0, Math.ceil(data.total / size) - 1) });
              return;
            }
            show({ key, data });
          })
          .catch(() => {
            if (!controller.signal.aborted) show({ key });
          });
      },
      params.search ? 160 : 0,
    );
    return () => {
      clearTimeout(start);
      controller.abort();
    };
  }, [key, version, read, filter, go]);
  const current = result?.key === key ? result : undefined;
  const pending = version !== undefined && !!read && !current;
  const failed = version !== undefined && !pending && !current?.data;
  return { data: current?.data, pending, failed, retry: () => attempt(retry + 1) };
}

/** 原生表格保留列头语义，点击同一列头反转排列顺序。 */
export function Table({ view, props, row, readTable, focusRow, fields }: TableProps) {
  const [search, setSearch] = useState("");
  const [cursor, go] = useState<{ filter: string; index: number }>();
  const [sort, order] = useState<{ key: string; desc: boolean }>();
  const dataset = props.rows!;
  const data = view.doc.datasets[dataset]!;
  const { summary, columns, labels, project } = tableData(props, data.columns);
  const pick = selection(view, props, props.group ?? "_id");
  const where = conditions(view, props, row);
  const size = Math.max(1, Math.min(200, Math.trunc(Number(props.pageSize)) || 12));
  const filter = JSON.stringify([dataset, where, search, sort, size]);
  const page = cursor?.filter === filter ? cursor.index : 0;
  const setPage = (index: number) => go({ filter, index });
  const by = props.selectBy;
  const remote = useWindow(
    data.window,
    readTable,
    {
      dataset,
      where,
      search,
      sort: sort?.key ?? props.sort,
      descending: sort?.desc ?? props.descending === "true",
      columns: by && by !== "_id" && !columns.includes(by) ? [...columns, by] : columns,
      limit: size,
      offset: page * size,
    },
    filter,
    go,
  );
  const raw: Item[] =
    data.window === undefined
      ? items(view, props, row)
      : (remote.data?.rows ?? []).map(({ id, values }) => ({ id, values: { ...values, _id: id } }));
  const rows = project(raw);
  const filtered =
    search && data.window === undefined
      ? rows.filter((r) =>
          columns.some((k) =>
            String(r.values[k] ?? "")
              .toLowerCase()
              .includes(search.toLowerCase()),
          ),
        )
      : rows;
  const total = remote.data?.total ?? filtered.length;
  if (sort && data.window === undefined) sortItems(filtered, sort.key, sort.desc);
  const marked = highlightedRow(focusRow, raw, rows, summary);
  const target = !cursor && marked ? filtered.findIndex((item) => item.id === marked) : -1;
  const pages = Math.max(1, Math.ceil(total / size)),
    at = Math.min(pages - 1, target >= 0 ? Math.floor(target / size) : page);
  const visible = data.window === undefined ? filtered.slice(at * size, (at + 1) * size) : filtered;
  return (
    <div className="mdoc-table">
      <div className="mdoc-between">
        {props.title && <h3>{props.title}</h3>}
        {(props.search === "true" ||
          (props.search !== "false" &&
            (data.window !== undefined || rows.length > size || search))) && (
          <input
            type="search"
            maxLength={150}
            placeholder="搜索表格"
            aria-label="搜索表格"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        )}
      </div>
      <div className="mdoc-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((key, i) => (
                <th
                  key={key}
                  aria-sort={sort?.key === key ? (sort.desc ? "descending" : "ascending") : "none"}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setPage(0);
                      order({ key, desc: sort?.key === key && !sort.desc });
                    }}
                  >
                    {labels[i] ?? key}
                    {sort?.key === key ? (sort.desc ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => (
              <tr
                key={item.id}
                data-highlight={item.id === marked ? "row" : undefined}
                data-selected={pick.active(item) || undefined}
                tabIndex={pick.path ? 0 : undefined}
                onClick={() => pick.select(item)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") pick.select(item);
                }}
              >
                {columns.map((key) => (
                  <td
                    key={key}
                    data-highlight={
                      item.id === marked && fields?.includes(key) ? "field" : undefined
                    }
                  >
                    {key === "status" ? (
                      <Badge value={String(item.values[key] ?? "")} />
                    ) : (
                      display(item.values[key])
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {remote.pending ? (
          <p className="mdoc-empty" role="status">
            正在读取表格…
          </p>
        ) : remote.failed ? (
          <p className="mdoc-empty" role="alert">
            表格读取失败　
            <button type="button" onClick={remote.retry}>
              重试
            </button>
          </p>
        ) : (
          !filtered.length && <p className="mdoc-empty">没有符合条件的记录</p>
        )}
      </div>
      {pages > 1 && (
        <div className="mdoc-pager">
          <span>共 {total} 条</span>
          <button disabled={at === 0} type="button" onClick={() => setPage(at - 1)}>
            上一页
          </button>
          {at + 1} / {pages}
          <button disabled={at === pages - 1} type="button" onClick={() => setPage(at + 1)}>
            下一页
          </button>
        </div>
      )}
    </div>
  );
}

/** 限制一次挂载的实例，按需加载后续记录。 */
export function Repeat({
  view,
  props,
  rows,
  focusRow,
  render,
  action,
}: RecordsProps & {
  action?: ((id: string) => ReactNode) | undefined;
  render: (row: Values) => ReactNode;
}) {
  const pick = selection(view, props, props.group ?? "_id");
  const cap = Number(props.limit) || Infinity;
  const [[start, limit], range] = useState(() => {
    const target = focusRow ? rows.findIndex((item) => item.id === focusRow) : -1;
    const first = target >= 0 && target < cap ? Math.floor(target / 50) * 50 : 0;
    return [first, first + 50] as const;
  });
  if (props.variant === "checks")
    return (
      <Checks
        view={view}
        props={props}
        rows={rows.slice(0, cap)}
        focusRow={focusRow}
        render={render}
      />
    );
  const max = Math.min(limit, cap);
  return (
    <div className="mdoc-repeat" data-kind={props.variant}>
      {props.title && <h3>{props.title}</h3>}
      {start > 0 && (
        <button
          type="button"
          className="mdoc-more"
          onClick={() => range([Math.max(0, start - 50), limit])}
        >
          显示前面的记录
        </button>
      )}
      {rows.slice(start, max).map((item) => (
        <div
          className="mdoc-item"
          data-highlight={item.id === focusRow ? "row" : undefined}
          key={item.id}
          data-selected={pick.active(item) || undefined}
          tabIndex={pick.path ? 0 : undefined}
          onClick={(e) => {
            if (!(e.target as Element).closest("a,input,textarea,select,button,label"))
              pick.select(item);
          }}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && e.key === "Enter") pick.select(item);
          }}
        >
          {action ? (
            <div className="mdoc-row-actions">
              <div>{render(item.values)}</div>
              {action(item.id)}
            </div>
          ) : (
            render(item.values)
          )}
        </div>
      ))}
      {!rows.length && <p className="mdoc-empty">没有符合条件的记录</p>}
      {max < rows.length && max === limit && (
        <button className="mdoc-more" type="button" onClick={() => range([start, limit + 50])}>
          显示更多
        </button>
      )}
    </div>
  );
}
