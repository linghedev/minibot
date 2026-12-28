/** 术语表按分类和关键词筛选。提取与导入共用待确认列表，离开页面即丢弃未确认的内容。 */
import { randomId } from "#lib/id.ts";
import { termSchema, type Term, type TermInput } from "@minibot/protocol/api";
import { useState } from "react";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { extractTerms, readTable, spellings, termTable } from "./glossary.logic.ts";

type Props = {
  terms: Term[];
  save: (body: TermInput, id?: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
};
type Draft = { key: string; term: TermInput };
type Operation =
  | { kind: "编辑术语" | "新增术语" | "确认术语"; term: TermInput; id?: string; key?: string }
  | { kind: "删除术语"; term: Term }
  | { kind: "提取术语" | "导入 Markdown" };
const blank = { name: "", definition: "", category: "", aliases: [], avoided: [] };

function download(terms: Term[]) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([termTable(terms)], { type: "text/markdown;charset=utf-8" }),
  );
  link.download = "团队术语表.md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Editor({
  operation,
  terms,
  save,
  remove,
  close,
  queue,
}: { operation: Operation; close: () => void; queue: (items: TermInput[]) => void } & Props) {
  const initial = "term" in operation ? operation.term : blank;
  const [name, setName] = useState(initial.name);
  const [definition, setDefinition] = useState(initial.definition);
  const [category, setCategory] = useState(initial.category);
  const [aliases, setAliases] = useState(initial.aliases.join("、"));
  const [avoided, setAvoided] = useState(initial.avoided.join("、"));
  const [source, setSource] = useState("");
  const [file, setFile] = useState<File>();
  const deleting = operation.kind === "删除术语";
  const importing = operation.kind === "导入 Markdown";
  const extracting = operation.kind === "提取术语";
  const action = useAction(async () => {
    if (deleting) await remove(operation.term.id);
    else if (importing || extracting) {
      if (importing && !file) throw new Error("请选择 Markdown 文件");
      const items = importing ? readTable(await file!.text()) : extractTerms(source, terms);
      if (!items.length)
        throw new Error(
          importing ? "表格中没有条目" : "没找到新术语，请试试带有缩写、引号或定义的文本",
        );
      queue(items);
    } else {
      const body = {
        name,
        definition,
        category,
        aliases: spellings(aliases),
        avoided: spellings(avoided),
      };
      const problem = schemaProblem(termSchema, body);
      if (problem) throw new Error(problem);
      await save(body, "id" in operation ? operation.id : undefined);
    }
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
        <DialogTitle>{operation.kind}</DialogTitle>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run();
          }}
        >
          {deleting ? (
            <DialogDescription>
              删除「{name}」后，对话中将不再显示它的解释。此操作无法撤销。
            </DialogDescription>
          ) : importing ? (
            <>
              <DialogDescription>
                选择从术语表导出的五列 Markdown 表格。导入后逐条确认，同名条目不会覆盖。
              </DialogDescription>
              <Input
                aria-label="Markdown 文件"
                type="file"
                accept=".md,.markdown"
                onChange={(e) => setFile(e.target.files?.[0])}
              />
            </>
          ) : extracting ? (
            <>
              <Label htmlFor="source">粘贴对话或文档片段</Label>
              <Textarea
                id="source"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="例如：北斗是指团队的发布平台。请在「北斗」里更新 SLA。"
              />
              <FieldHint>识别定义句、引号中的名称和英文缩写，最多提取 100 条。</FieldHint>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="name">名称</Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="团队推荐的写法"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="category">分类</Label>
                  <Input
                    id="category"
                    list="categories"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="如产品、客户"
                  />
                  <datalist id="categories">
                    {[...new Set(terms.map((t) => t.category))].map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="definition">解释</Label>
                <Textarea
                  id="definition"
                  value={definition}
                  onChange={(e) => setDefinition(e.target.value)}
                  placeholder="它指什么，在什么场合使用？"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="aliases">别名</Label>
                <Input
                  id="aliases"
                  value={aliases}
                  onChange={(e) => setAliases(e.target.value)}
                  placeholder="多个用顿号隔开"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="avoided">不要使用的说法</Label>
                <Input
                  id="avoided"
                  value={avoided}
                  onChange={(e) => setAvoided(e.target.value)}
                  placeholder="多个用顿号隔开"
                />
              </div>
            </>
          )}
          {action.error && <FieldHint error>{action.error}</FieldHint>}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button
              type="submit"
              disabled={action.pending}
              variant={deleting ? "destructive-soft" : "default"}
            >
              {action.pending
                ? "处理中…"
                : deleting
                  ? "确认删除"
                  : importing || extracting
                    ? "生成待确认条目"
                    : operation.kind === "确认术语"
                      ? "确认收录"
                      : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 只有保存成功的候选词才从待确认列表移除。 */
export function GlossaryView(props: Props) {
  const { terms } = props;
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("*");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [operation, open] = useState<Operation>();
  const categories = [...new Set(terms.map((t) => t.category))].toSorted();
  const filter = categories.some((c) => "=" + c === category) ? category : "*";
  const results = terms.filter(
    (t) =>
      (filter === "*" || "=" + t.category === filter) &&
      [t.name, t.definition, t.category, ...t.aliases, ...t.avoided].some((s) =>
        s.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  );
  function discard(key: string) {
    setDrafts((last) => last.filter((d) => d.key !== key));
  }
  return (
    <Page
      narrow
      title="术语表"
      description="对话中可查看释义，Bot 回答时会参考匹配的术语。"
      actions={
        <>
          <Button variant="outline" onClick={() => open({ kind: "提取术语" })}>
            从文本提取
          </Button>
          <Button onClick={() => open({ kind: "新增术语", term: blank })}>新增术语</Button>
        </>
      }
    >
      {drafts.length > 0 && (
        <section className="space-y-2 rounded-lg border bg-card p-4">
          <h2 className="text-label-lg">待确认 · {drafts.length}</h2>
          <FieldHint>仅保留在当前页面，确认收录后团队才可见。</FieldHint>
          {drafts.map(({ key, term }) => (
            <div key={key} className="flex items-center gap-2 border-t pt-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-label-lg">{term.name || "未命名"}</p>
                <p className="truncate text-body-sm text-muted-foreground">
                  {term.definition || "待补充解释"}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => discard(key)}>
                忽略
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => open({ kind: "确认术语", key, term })}
              >
                查看并确认
              </Button>
            </div>
          ))}
        </section>
      )}
      <section className="space-y-3">
        <div className="flex gap-2">
          <Input
            aria-label="搜索术语"
            placeholder="搜索名称、解释或其他说法"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="w-36 shrink-0">
            <Select value={filter} onValueChange={setCategory}>
              <SelectTrigger aria-label="分类筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="*">全部分类</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c} value={"=" + c}>
                    {c || "未分类"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-center text-label-md text-muted-foreground">
          <span className="mr-auto">{results.length} 条术语</span>
          <Button size="sm" variant="ghost" onClick={() => open({ kind: "导入 Markdown" })}>
            导入 Markdown
          </Button>
          <Button size="sm" variant="ghost" onClick={() => download(terms)}>
            {terms.length ? "导出全部" : "下载模板"}
          </Button>
        </div>
        <div className="divide-y rounded-lg border bg-card px-5">
          {!results.length && (
            <div className="py-12 text-center text-body-sm text-muted-foreground">
              {terms.length
                ? "没有匹配的术语"
                : "还没有术语。可以先添加产品名称，或从一段对话中提取。"}
            </div>
          )}
          {results.map((t) => (
            <article key={t.id} className="space-y-2 py-4 text-body-sm wrap-anywhere">
              <div className="flex items-start gap-1">
                <h2 className="mr-auto text-label-lg">
                  {t.name} <span className="text-label-md text-muted-foreground">{t.category}</span>
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => open({ kind: "编辑术语", term: t, id: t.id })}
                >
                  编辑
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => open({ kind: "删除术语", term: t })}
                >
                  删除
                </Button>
              </div>
              <p className="whitespace-pre-wrap">{t.definition}</p>
              {!!t.aliases.length && (
                <p className="text-muted-foreground">别名 · {t.aliases.join("、")}</p>
              )}
              {!!t.avoided.length && (
                <p className="text-muted-foreground">不要使用 · {t.avoided.join("、")}</p>
              )}
            </article>
          ))}
        </div>
      </section>
      {operation && (
        <Editor
          {...props}
          operation={operation}
          close={() => open(undefined)}
          queue={(items) =>
            setDrafts((last) => [...last, ...items.map((term) => ({ key: randomId(), term }))])
          }
          save={async (body, id) => {
            await props.save(body, id);
            if ("key" in operation && operation.key) discard(operation.key);
            setSearch("");
            setCategory("*");
          }}
        />
      )}
    </Page>
  );
}
