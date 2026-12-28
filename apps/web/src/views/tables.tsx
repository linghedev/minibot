/** 共享表视图。按表切换本地查询条件，编辑时保留打开那一刻的记录，只提交改过的列。 */
import { useState } from "react";
import {
  tableChangeSchema,
  type Member,
  type SharedTable,
  type TableRecord,
  type TableChange,
} from "@minibot/protocol/api";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectItem,
  SelectValue,
} from "#components/ui/select.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { displayCell, visibleGroups, exportCsv, importCsv } from "./tables.logic.ts";

type Column = SharedTable["columns"][number];
type Props = {
  tables: SharedTable[];
  members: Member[];
  save: (change: TableChange) => Promise<unknown>;
};
const types = {
  text: "文本",
  number: "数字",
  select: "单选",
  date: "日期",
  member: "成员",
  link: "链接",
};
type Mode = "create" | "column" | "add" | "import" | TableRecord;
function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <Select value={"v" + value} onValueChange={(v) => onChange(v.slice(1))}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([k, v]) => (
          <SelectItem key={k} value={"v" + k}>
            {v}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function draftColumn(id = 1) {
  return { id, name: "", type: "text" as Column["type"], choices: "" };
}

function Editor({
  mode,
  table,
  members,
  save,
  close,
}: {
  mode: Mode;
  table: SharedTable | undefined;
  members: Member[];
  save: Props["save"];
  close: () => void;
}) {
  const [name, setName] = useState("");
  const [columns, setColumns] = useState(() => [draftColumn()]);
  const [cells, setCells] = useState<Record<string, string>>(
    typeof mode === "object" ? mode.cells : {},
  );
  const [file, setFile] = useState<File>();
  const title =
    typeof mode === "object"
      ? "编辑记录 #" + mode.id
      : { create: "新建数据表", column: "添加列", add: "新增记录", import: "导入 CSV" }[mode];
  const action = useAction(async () => {
    const fields = columns.map(({ name: columnName, type, choices }) => ({
      name: columnName,
      type,
      options:
        type === "select"
          ? choices
              .split(/[,，]/)
              .map((v) => v.trim())
              .filter(Boolean)
          : [],
    }));
    let body: TableChange;
    if (mode === "create") body = { action: "create", name: name.trim(), columns: fields };
    else {
      const target = table!.name;
      if (mode === "column") body = { action: "column", table: target, column: fields[0]! };
      else if (mode === "import") {
        if (!file) throw new Error("请选择 CSV 文件");
        body = { action: "add", table: target, rows: importCsv(await file.text(), table!) };
      } else if (mode === "add") body = { action: "add", table: target, rows: [cells] };
      else {
        const patch = Object.fromEntries(
          Object.entries(cells).filter(([k, v]) => v !== (mode.cells[k] ?? "")),
        );
        if (!Object.keys(patch).length) {
          close();
          return;
        }
        body = { action: "update", table: target, id: mode.id, cells: patch };
      }
    }
    const problem = schemaProblem(tableChangeSchema, body);
    if (problem) throw new Error(problem);
    await save(body);
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {mode === "import"
            ? "首行填写列名，成员用姓名或邮箱。最多追加 1000 行，已有记录会保留。"
            : mode === "create"
              ? "团队成员和 Bot 都能读写这张表。"
              : table?.name}
        </DialogDescription>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run();
          }}
        >
          <div className="grid max-h-[55vh] gap-3 overflow-y-auto p-1 text-body-sm">
            {mode === "create" && (
              <label className="grid gap-1">
                表名
                <Input
                  placeholder="例如 客户跟进"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            {mode === "create" || mode === "column" ? (
              <>
                {columns.map((col) => {
                  const modify = (patch: Partial<typeof col>) =>
                    setColumns(columns.map((c) => (c.id === col.id ? { ...c, ...patch } : c)));
                  return (
                    <div key={col.id} className="grid gap-2">
                      <div className="flex items-center gap-2">
                        <Input
                          aria-label="列名"
                          placeholder="列名"
                          value={col.name}
                          onChange={(e) => modify({ name: e.target.value })}
                        />
                        <div className="w-28 shrink-0">
                          <Choice
                            label="列类型"
                            value={col.type}
                            options={Object.entries(types)}
                            onChange={(type) => modify({ type: type as Column["type"] })}
                          />
                        </div>
                        {columns.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label="移除列"
                            onClick={() => setColumns(columns.filter((c) => c.id !== col.id))}
                          >
                            <Icon name="close" />
                          </Button>
                        )}
                      </div>
                      {col.type === "select" && (
                        <Input
                          aria-label="单选项"
                          placeholder="用逗号分隔，例如 待联系，已联系"
                          value={col.choices}
                          onChange={(e) => modify({ choices: e.target.value })}
                        />
                      )}
                    </div>
                  );
                })}
                {mode === "create" && (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setColumns([...columns, draftColumn(columns.at(-1)!.id + 1)])}
                    >
                      <Icon name="plus" />
                      添加列
                    </Button>
                  </div>
                )}
              </>
            ) : mode === "import" ? (
              <Input
                aria-label="CSV 文件"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setFile(e.target.files?.[0])}
              />
            ) : (
              table!.columns.map((c) => {
                const value = cells[c.name] ?? "";
                const change = (v: string) => setCells({ ...cells, [c.name]: v });
                const choices: [string, string][] =
                  c.type === "member"
                    ? members.map((m) => [m.id, m.name + " · " + m.email])
                    : c.options.map((v) => [v, v]);
                return (
                  <div className="grid gap-1" key={c.name}>
                    <span>{c.name}</span>
                    {c.type === "select" || c.type === "member" ? (
                      <Choice
                        label={c.name}
                        value={value}
                        options={[["", "未填写"], ...choices]}
                        onChange={change}
                      />
                    ) : c.type === "text" ? (
                      <Textarea
                        aria-label={c.name}
                        value={value}
                        onChange={(e) => change(e.target.value)}
                      />
                    ) : (
                      <Input
                        aria-label={c.name}
                        type={c.type === "link" ? "url" : c.type}
                        step="any"
                        value={value}
                        onChange={(e) => change(e.target.value)}
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
          {action.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {action.error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "保存中" : mode === "import" ? "导入" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Grid({
  table,
  members,
  open,
}: {
  table: SharedTable;
  members: Member[];
  open: (mode: Mode) => void;
}) {
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("");
  const [desc, setDesc] = useState(false);
  const [group, setGroup] = useState("");
  const groups = visibleGroups(table, members, { filter, query, sort, desc, group });
  const rows = groups.flatMap((g) => g.items);
  const options: [string, string][] = table.columns.map((c) => [c.name, c.name]);
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([exportCsv(table, rows, members)], { type: "text/csv;charset=utf-8" }),
    );
    a.download = table.name + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <section className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-32">
          <Choice
            label="筛选列"
            value={filter}
            options={[["", "全部列"], ...options]}
            onChange={setFilter}
          />
        </div>
        <div className="min-w-32 flex-1">
          <Input
            aria-label="筛选记录"
            type="search"
            placeholder="筛选记录…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="w-32">
          <Choice
            label="排序"
            value={sort}
            options={[["", "默认排序"], ...options]}
            onChange={setSort}
          />
        </div>
        {sort && (
          <Button variant="outline" size="sm" onClick={() => setDesc(!desc)}>
            {desc ? "降序" : "升序"}
          </Button>
        )}
        <div className="w-32">
          <Choice
            label="分组"
            value={group}
            options={[["", "不分组"], ...options]}
            onChange={setGroup}
          />
        </div>
        <Button onClick={() => open("add")}>
          <Icon name="plus" />
          新增记录
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full border-collapse text-left text-body-sm">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">#</th>
              {table.columns.map((c) => (
                <th className="min-w-28 px-3 py-3 font-medium" key={c.name}>
                  <button
                    className="cursor-pointer whitespace-nowrap hover:text-foreground"
                    title={types[c.type]}
                    onClick={() => {
                      setDesc(sort === c.name && !desc);
                      setSort(c.name);
                    }}
                  >
                    {c.name}
                    {sort === c.name ? (desc ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
              <th className="whitespace-nowrap px-3 font-medium">最近修改</th>
              <th className="px-2">
                <Button variant="ghost" size="sm" onClick={() => open("column")}>
                  <Icon name="plus" />
                  添加列
                </Button>
              </th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.key}>
              {group && (
                <tr className="border-t bg-muted">
                  <th colSpan={table.columns.length + 3} className="px-4 py-2 text-label-md">
                    {g.label} · {g.items.length}
                  </th>
                </tr>
              )}
              {g.items.map((row) => (
                <tr key={row.id} className="border-t hover:bg-accent">
                  <td className="px-4 py-3 text-faint-foreground">{row.id}</td>
                  {table.columns.map((c) => {
                    const v = displayCell(row, c.name, table, members);
                    return (
                      <td key={c.name} className="max-w-72 px-3 py-3">
                        {c.type === "link" && v ? (
                          <a
                            href={v}
                            target="_blank"
                            rel="noreferrer"
                            className="block truncate text-brand underline"
                          >
                            {v}
                          </a>
                        ) : (
                          <button
                            title={v}
                            aria-label={`编辑 #${row.id} ${c.name}`}
                            className="block w-full cursor-pointer truncate text-left hover:text-brand"
                            onClick={() => open(row)}
                          >
                            <span
                              className={
                                v && c.type === "select"
                                  ? "rounded-full bg-muted px-2 py-1 text-label-md"
                                  : ""
                              }
                            >
                              {v || "—"}
                            </span>
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td
                    title={new Date(row.updatedAt).toLocaleString()}
                    className="whitespace-nowrap px-3 text-muted-foreground"
                  >
                    {row.updatedBy} · {formatTime(row.updatedAt)}
                  </td>
                  <td className="px-3 text-right">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={"编辑记录 #" + row.id}
                      onClick={() => open(row)}
                    >
                      <Icon name="edit" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
        {!rows.length && (
          <p className="p-8 text-center text-body-sm text-muted-foreground">
            {table.rows.length ? "没有符合条件的记录" : "还没有记录，可以新增或导入 CSV。"}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
        <span className="mr-auto">
          {rows.length} / {table.rows.length} 条记录
        </span>
        <Button variant="ghost" size="sm" onClick={() => open("import")}>
          导入 CSV
        </Button>
        <Button variant="outline" size="sm" onClick={download}>
          <Icon name="download" />
          导出 CSV
        </Button>
      </div>
    </section>
  );
}
/** 选择表时重置查询条件，保存新表后直接打开。 */
export function TablesView({ tables, members, save }: Props) {
  const [selected, select] = useState("");
  const [mode, open] = useState<Mode>();
  const table = tables.find((t) => t.name === selected) ?? tables[0];
  return (
    <Page
      title="数据表"
      actions={
        <Button variant="outline" onClick={() => open("create")}>
          <Icon name="plus" />
          新建表
        </Button>
      }
    >
      <nav aria-label="团队数据表" className="flex flex-wrap gap-2">
        {tables.map((t) => (
          <Button
            key={t.name}
            variant={table === t ? "outline-muted" : "ghost"}
            aria-pressed={table === t}
            onClick={() => select(t.name)}
          >
            {t.name}
          </Button>
        ))}
      </nav>
      {table ? (
        <Grid key={table.name} table={table} members={members} open={open} />
      ) : (
        <p>新建一张表，让成员和 Bot 一起更新记录。</p>
      )}
      {mode && (
        <Editor
          mode={mode}
          table={table}
          members={members}
          close={() => open(undefined)}
          save={async (body) => {
            await save(body);
            if (body.action === "create") select(body.name);
          }}
        />
      )}
    </Page>
  );
}
