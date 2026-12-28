/** 共享知识库的目录、文档预览和 Bot 开关。每个库独立保留表单状态，切换时清空。 */
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import {
  createKnowledgeSchema,
  knowledgeInputSchema,
  type Bot,
  type KnowledgeBase,
  type KnowledgeChunk,
  type KnowledgeInput,
} from "@minibot/protocol/api";
import { Page } from "#components/layout/layout.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardTitle, CardHeader, CardDescription } from "#components/ui/card.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

type Props = {
  bases: KnowledgeBase[];
  bots: Bot[];
  onCreate: (name: string) => Promise<{ id: string }>;
  onAdd: (id: string, body: KnowledgeInput) => Promise<unknown>;
  onRemove: (id: string) => Promise<unknown>;
  onBind: (id: string, botId: string, bound: boolean) => Promise<unknown>;
  renderChunks: (id: string) => ReactNode;
};

/** 片段显示原文，保留 Markdown 标记和断行。 */
export function ChunkList({ chunks }: { chunks: KnowledgeChunk[] }) {
  return (
    <div className="max-h-96 space-y-3 overflow-y-auto rounded-md bg-muted p-3">
      {chunks.map((chunk) => (
        <section key={chunk.position}>
          <h4 className="mb-1 text-label-sm text-muted-foreground">片段 {chunk.position}</h4>
          <p className="text-body-sm whitespace-pre-wrap wrap-anywhere">{chunk.content}</p>
        </section>
      ))}
    </div>
  );
}

function NewBase({ onCreate }: { onCreate: Props["onCreate"] }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const save = useAction(async () => {
    const problem = schemaProblem(createKnowledgeSchema, { name });
    if (problem) throw new Error(problem);
    await onCreate(name);
    setOpen(false);
    setName("");
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!save.pending) {
          save.reset();
          setOpen(value);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Icon name="plus" />
          新建知识库
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>新建知识库</DialogTitle>
        <DialogDescription>团队成员都能查看和管理库中的文档。</DialogDescription>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save.run();
          }}
        >
          <Label htmlFor="base-name">知识库名称</Label>
          <Input
            id="base-name"
            placeholder="例如，项目维护手册"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {save.error && <FieldHint error>{save.error}</FieldHint>}
          <DialogFooter>
            <Button type="submit" disabled={save.pending}>
              {save.pending ? "正在创建…" : "创建"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

async function fileInput(file: File): Promise<KnowledgeInput> {
  const name = file.name;
  if (/\.pdf$/i.test(name)) {
    if (file.size > 10 * 1024 * 1024) throw new Error("PDF 不能超过 10 MB");
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener("error", () => reject(new Error("无法读取文件")));
      reader.addEventListener("load", () => resolve(String(reader.result).split(",")[1] ?? ""));
      reader.readAsDataURL(file);
    });
    return { kind: "pdf", name, data };
  }
  if (!/\.(md|markdown|txt)$/i.test(name)) throw new Error("请选择 Markdown、TXT 或 PDF 文件");
  return { kind: "text", name, text: await file.text() };
}

function AddDocument({ base, onAdd }: { base: KnowledgeBase; onAdd: Props["onAdd"] }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("上传文件");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File>();
  const save = useAction(async () => {
    let body: KnowledgeInput;
    if (mode === "上传文件") {
      if (!file) throw new Error("请先选择文件");
      body = await fileInput(file);
    } else body = mode === "网页链接" ? { kind: "url", url } : { kind: "text", name, text };
    const problem = schemaProblem(knowledgeInputSchema, body);
    if (problem) throw new Error(problem);
    await onAdd(base.id, body);
    setOpen(false);
    setText("");
    setName("");
    setUrl("");
    setFile(undefined);
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!save.pending) {
          save.reset();
          setFile(undefined);
          setOpen(value);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Icon name="plus" />
          添加文档
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>添加文档</DialogTitle>
        <DialogDescription>添加到「{base.name}」</DialogDescription>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save.run();
          }}
        >
          <div className="flex flex-wrap gap-1">
            {["上传文件", "粘贴文本", "网页链接"].map((label) => (
              <Button
                key={label}
                size="sm"
                aria-pressed={mode === label}
                variant={mode === label ? "outline-muted" : "ghost"}
                disabled={save.pending}
                onClick={() => {
                  if (mode !== label) setFile(undefined);
                  setMode(label);
                  save.reset();
                }}
              >
                {label}
              </Button>
            ))}
          </div>
          {mode === "上传文件" ? (
            <>
              <Input
                type="file"
                aria-label="选择文件"
                accept=".md,.markdown,.txt,.pdf"
                onChange={(e) => setFile(e.target.files?.[0])}
              />
              <FieldHint>支持 Markdown、TXT 和带文字层的 PDF（最多 10 MB）。</FieldHint>
            </>
          ) : mode === "网页链接" ? (
            <>
              <Label htmlFor="source-url">公开网页地址</Label>
              <Input
                id="source-url"
                value={url}
                placeholder="https://"
                onChange={(e) => setUrl(e.target.value)}
              />
            </>
          ) : (
            <>
              <Input
                aria-label="文档名称"
                placeholder="文档名称"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Textarea
                className="max-h-60"
                aria-label="文档内容"
                placeholder="粘贴 Markdown 或纯文本"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </>
          )}
          {save.error && <FieldHint error>{save.error}</FieldHint>}
          <DialogFooter>
            <Button type="submit" disabled={save.pending}>
              {save.pending ? "正在提取和索引…" : "添加"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DocumentRow({
  doc,
  renderChunks,
  onRemove,
}: { doc: KnowledgeBase["documents"][number] } & Pick<Props, "renderChunks" | "onRemove">) {
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const remove = useAction(() => onRemove(doc.id));
  return (
    <div className="space-y-2 py-2">
      <div className="flex items-center gap-2">
        <button
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-body-sm hover:text-brand"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name={doc.url ? "link" : "file"} />
          <span className="flex-1 wrap-anywhere">{doc.name}</span>
          <span className="shrink-0 text-label-sm text-muted-foreground">
            {doc.count} 个片段 · {expanded ? "收起" : "查看"}
          </span>
        </button>
        <Dialog
          open={confirm}
          onOpenChange={(v) => {
            if (!remove.pending) setConfirm(v);
          }}
        >
          <DialogTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`删除 ${doc.name}`}>
              <Icon name="trash" />
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>删除文档？</DialogTitle>
            <DialogDescription>
              删除「{doc.name}」后，所有绑定的 Bot 都无法再检索这份文档。
            </DialogDescription>
            {remove.error && <FieldHint error>{remove.error}</FieldHint>}
            <DialogFooter>
              <Button variant="outline" disabled={remove.pending} onClick={() => setConfirm(false)}>
                取消
              </Button>
              <Button
                variant="destructive-soft"
                disabled={remove.pending}
                onClick={() => void remove.run()}
              >
                {remove.pending ? "正在删除…" : "删除"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      {expanded && (
        <>
          {doc.url && (
            <a
              className="text-body-sm wrap-anywhere text-brand"
              href={doc.url}
              target="_blank"
              rel="noreferrer"
            >
              {doc.url}
            </a>
          )}
          {renderChunks(doc.id)}
        </>
      )}
    </div>
  );
}

function BaseDetail({
  base,
  bots,
  onAdd,
  onBind,
  onRemove,
  renderChunks,
}: { base: KnowledgeBase } & Omit<Props, "bases" | "onCreate">) {
  const paths = usePaths();
  const binding = useAction((botId: string, bound: boolean) => onBind(base.id, botId, bound));
  return (
    <div className="grid items-start gap-4 md:grid-cols-3">
      <Card className="min-w-0 md:col-span-2">
        <CardHeader>
          <CardTitle className="mr-auto wrap-anywhere">{base.name}</CardTitle>
          <AddDocument base={base} onAdd={onAdd} />
        </CardHeader>
        {base.documents.length ? (
          <div className="divide-y">
            {base.documents.map((doc) => (
              <DocumentRow key={doc.id} doc={doc} onRemove={onRemove} renderChunks={renderChunks} />
            ))}
          </div>
        ) : (
          <CardDescription>还没有文档。上传文件、粘贴文本或导入网页。</CardDescription>
        )}
      </Card>
      <Card>
        <CardTitle>绑定 Bot</CardTitle>
        <CardDescription>打开后，Bot 从下次任务开始检索这个知识库。</CardDescription>
        {!bots.length && <CardDescription>先在侧栏新建 Bot。</CardDescription>}
        {bots.map((bot) => (
          <div className="flex items-center gap-2" key={bot.id}>
            <BotAvatar id={bot.id} size={30} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-label-md">{bot.name}</p>
              <Link
                className="text-label-sm text-muted-foreground hover:text-brand"
                to={paths.botDetails(bot.id)}
              >
                查看和编辑记忆
              </Link>
            </div>
            <Switch
              aria-label={`绑定 ${bot.name}`}
              checked={base.botIds.includes(bot.id)}
              disabled={binding.pending}
              onCheckedChange={(v) => void binding.run(bot.id, v)}
            />
          </div>
        ))}
        {binding.pending && <FieldHint>正在保存…</FieldHint>}
        {binding.error && <FieldHint error>{binding.error}</FieldHint>}
      </Card>
    </div>
  );
}

/** 新建后选中新库，列表刷新时按编号保留当前选择。 */
export function KnowledgeView({ bases, onCreate, ...props }: Props) {
  const [selected, setSelected] = useState<string>();
  const current = bases.find((base) => base.id === selected) ?? bases[0];
  return (
    <Page
      title="知识库"
      description="让多个 Bot 查阅同一份资料，回答时附上文档名和原文片段。"
      actions={
        <NewBase
          onCreate={async (name) => {
            const result = await onCreate(name);
            setSelected(result.id);
            return result;
          }}
        />
      }
    >
      {current ? (
        <>
          <div className="flex flex-wrap gap-2">
            {bases.map((base) => (
              <Button
                key={base.id}
                variant={current.id === base.id ? "outline-muted" : "ghost"}
                aria-pressed={current.id === base.id}
                onClick={() => setSelected(base.id)}
              >
                <span className="max-w-48 truncate">{base.name}</span>
                {base.documents.length}
              </Button>
            ))}
          </div>
          <BaseDetail key={current.id} base={current} {...props} />
        </>
      ) : (
        <Card>
          <CardTitle>还没有知识库</CardTitle>
          <CardDescription>新建一个知识库，添加项目文档，再选择使用它的 Bot。</CardDescription>
        </Card>
      )}
    </Page>
  );
}
