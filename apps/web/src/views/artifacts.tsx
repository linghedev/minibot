/** 团队产物列表和版本详情。链接只记录选中的版本，搜索条件在返回列表时保留。 */
import type { DocSnapshot } from "@minibot/doc";
import {
  artifactProjectSchema,
  type Artifact,
  type ArtifactProject,
  type ArtifactVersion,
  type Bot,
} from "@minibot/protocol/api";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { CopyField } from "#components/copy-field.tsx";
import { FilePreviewDialog } from "#components/files/file-preview.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { fileUrl } from "#lib/files/files.ts";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { ArchiveReader } from "#views/docs/reader.tsx";
import { artifactType, lineChanges } from "./artifacts.logic.ts";

type Body = { text?: string; snapshot?: DocSnapshot };
type Props = {
  items: Artifact[];
  bots: Bot[];
  onSave: (body: ArtifactProject) => Promise<void>;
  onDownload: (snapshot: DocSnapshot) => Promise<void>;
  onSend: (version: ArtifactVersion, bot: Bot, instruction: string) => Promise<void>;
  renderBody: (version: ArtifactVersion, show: (body: Body) => ReactNode) => ReactNode;
};
const date = (ms: number) =>
  new Date(ms).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
function Picker({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
const unique = (values: string[]): [string, string][] =>
  [...new Set(values)].map((value) => [value, value]);

/** 项目、类型和时间筛选以最新版本为准，分享地址可直接打开历史版本。 */
export function ArtifactsView(props: Props) {
  const { items } = props;
  const [params, setParams] = useSearchParams();
  const [q, search] = useState(""),
    [kind, chooseKind] = useState("*"),
    [project, chooseProject] = useState("*"),
    [bot, chooseBot] = useState("*"),
    [days, chooseDays] = useState("*");
  const now = useNow(false);
  const id = params.get("version");
  const item = items.find((a) => a.versions.some((v) => v.id === id));
  const projects = unique(items.map((a) => a.project).filter(Boolean));
  const latest = items.map((a) => a.versions[0]!);
  const authors = new Map(latest.flatMap((v) => (v.botId ? [[v.botId, v.botName!] as const] : [])));
  const visible = items.filter((a) => {
    const v = a.versions[0]!;
    return (
      (kind === "*" || artifactType(v) === kind) &&
      (project === "*" || "p" + a.project === project) &&
      (bot === "*" || (v.botId ?? "member") === bot) &&
      (days === "*" || now - v.createdAt <= Number(days) * 86400000) &&
      [v.title, a.project, v.botName, v.initiator, v.source?.name].some((value) =>
        value?.toLowerCase().includes(q.trim().toLowerCase()),
      )
    );
  });
  const back = (
    <Button variant="outline" onClick={() => setParams({})}>
      返回列表
    </Button>
  );
  if (id)
    return (
      <Page title="产物库" actions={back}>
        {item ? (
          <Detail
            key={id}
            {...props}
            item={item}
            version={item.versions.find((v) => v.id === id)!}
            projects={projects}
          />
        ) : (
          <p>找不到这个版本，产物可能已删除。</p>
        )}
      </Page>
    );
  return (
    <Page title="产物库" description={visible.length + " 份产物"}>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
        <Input
          className="col-span-2"
          placeholder="搜索标题、项目、发起人或对话"
          aria-label="搜索产物"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <Picker
          label="项目"
          value={project}
          options={[
            ["*", "全部项目"],
            ["p", "未归档"],
            ...projects.map(([p]): [string, string] => ["p" + p, p]),
          ]}
          onChange={chooseProject}
        />
        <Picker
          label="类型"
          value={kind}
          options={[["*", "全部类型"], ...unique(latest.map(artifactType))]}
          onChange={chooseKind}
        />
        <Picker
          label="产出者"
          value={bot}
          options={[["*", "全部 Bot 和成员"], ["member", "成员"], ...authors]}
          onChange={chooseBot}
        />
        <Picker
          label="时间"
          value={days}
          options={[
            ["*", "全部时间"],
            ["1", "最近 24 小时"],
            ["7", "最近 7 天"],
            ["30", "最近 30 天"],
          ]}
          onChange={chooseDays}
        />
      </div>
      {!visible.length ? (
        <div className="py-12 text-center text-body-sm text-muted-foreground">
          {items.length
            ? "没有符合条件的产物"
            : "Bot 交付的文件和文档、成员发送的附件和导入的文档会显示在这里。"}
          {items.length > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                search("");
                chooseKind("*");
                chooseBot("*");
                chooseDays("*");
                chooseProject("*");
              }}
            >
              清除筛选
            </Button>
          )}
        </div>
      ) : (
        <div className="divide-y">
          {visible.map((a) => {
            const v = a.versions[0]!;
            return (
              <button
                key={a.key}
                className="flex w-full cursor-pointer items-center gap-3 px-2 py-4 text-left hover:bg-accent"
                onClick={() => setParams({ version: v.id })}
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <Icon name={v.content.kind === "doc" ? "board" : "file"} />
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-label-lg">{v.title}</span>
                    <span className="shrink-0 rounded-full bg-muted px-2 text-label-sm text-muted-foreground">
                      {artifactType(v)}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-x-3 text-body-sm wrap-anywhere text-muted-foreground">
                    <span>{v.botName ?? "成员上传"}</span>
                    <span>发起人 · {v.initiator ?? "未知"}</span>
                    <span>{v.source?.name ?? "无关联对话"}</span>
                    {a.project && <span className="text-brand">{a.project}</span>}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end text-label-sm text-muted-foreground">
                  <span>{a.versions.length} 个版本</span>
                  <time className="max-sm:w-20 max-sm:text-right">{date(v.createdAt)}</time>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Page>
  );
}
function Detail({
  item,
  version: v,
  projects,
  bots,
  onSave,
  onSend,
  onDownload,
  renderBody,
}: Props & { item: Artifact; version: ArtifactVersion; projects: [string, string][] }) {
  const paths = usePaths();
  const [, setParams] = useSearchParams();
  const [project, setProject] = useState(item.project),
    [compare, setCompare] = useState("*"),
    [share, setShare] = useState(false),
    [preview, setPreview] = useState(false),
    [sending, setSending] = useState(false),
    [target, setTarget] = useState(bots.find((b) => b.id === v.botId)?.id ?? bots[0]?.id ?? ""),
    [instruction, setInstruction] = useState("");
  const bot = bots.find((b) => b.id === target);
  const save = useAction(async () => {
    const body = { key: item.key, project };
    const problem = schemaProblem(artifactProjectSchema, body);
    if (problem) throw new Error(problem);
    await onSave(body);
    setProject(project.trim());
  });
  const send = useAction(async () => {
    if (bot) await onSend(v, bot, instruction);
  });
  const download = useAction(onDownload);
  const versions = item.versions.map((ver, i): [string, string] => [
    ver.id,
    "第 " +
      (item.versions.length - i) +
      " 版 · " +
      date(ver.createdAt) +
      " · " +
      (ver.botName ?? ver.initiator ?? "成员"),
  ]);
  const old = item.versions.find((ver) => ver.id === compare);
  const file = v.content.kind === "file" ? v.content.file : null;
  const source = v.source;
  return (
    <div className="space-y-5 text-body-sm">
      <div className="space-y-2">
        <h2 className="text-headline-md wrap-anywhere">{v.title}</h2>
        <p className="text-muted-foreground">
          {artifactType(v)} · {v.botName ?? "成员上传"} · 发起人 {v.initiator ?? "未知"} ·{" "}
          {date(v.createdAt)}
        </p>
        {source && (
          <Link
            className="text-brand"
            to={
              source.botId
                ? paths.botMessage(source.botId, source.messageId)
                : paths.chatMessage(source.chatId, source.messageId)
            }
          >
            回到原对话 · {source.name}
          </Link>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Picker
          label="查看版本"
          value={v.id}
          options={versions}
          onChange={(version) => setParams({ version }, { replace: true })}
        />
        {versions.length > 1 && (
          <Picker
            label="对比基准版本"
            value={compare}
            onChange={setCompare}
            options={[
              ["*", "选择一个版本与当前版本对比"],
              ...versions.filter(([id]) => id !== v.id),
            ]}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="项目名称"
          className="max-w-xs"
          list="projects"
          placeholder="输入或选择项目，留空取消归档"
          value={project}
          onChange={(e) => {
            setProject(e.target.value);
            save.reset();
          }}
        />
        <datalist id="projects">
          {projects.map(([p]) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        <Button variant="outline" disabled={save.pending} onClick={() => void save.run()}>
          {save.pending ? "保存中" : save.done ? "已保存" : "保存项目"}
        </Button>
        {save.error && (
          <span role="alert" className="text-destructive">
            {save.error}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setSending(!sending)}>交给 Bot 继续改</Button>
        <Button variant="outline" onClick={() => setShare(!share)}>
          分享给团队
        </Button>
        {file && (
          <Button asChild variant="outline">
            <a href={fileUrl(file.id)} download>
              下载
            </a>
          </Button>
        )}
        {file?.preview === "pdf" ? (
          <Button asChild variant="outline">
            <a href={fileUrl(file.id, true)} target="_blank" rel="noreferrer">
              打开 PDF
            </a>
          </Button>
        ) : (
          file?.preview && (
            <Button variant="outline" onClick={() => setPreview(true)}>
              预览文件
            </Button>
          )
        )}
      </div>
      {preview && file && <FilePreviewDialog file={file} open onOpenChange={setPreview} />}
      {share && (
        <div className="space-y-2">
          <p>团队成员登录后可查看此版本。</p>
          <CopyField value={window.location.href} label="复制链接" />
        </div>
      )}
      {sending && (
        <div className="space-y-3 rounded-md border p-4">
          {bots.length ? (
            <>
              <Picker
                label="接收的 Bot"
                value={target}
                options={bots.map((b) => [b.id, b.name])}
                onChange={setTarget}
              />
              <Textarea
                aria-label="修改要求"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="希望 Bot 改什么？"
              />
              <Button
                disabled={send.pending || !bot || !instruction.trim()}
                onClick={() => void send.run()}
              >
                {send.pending ? "发送中" : "发送此版本和要求"}
              </Button>
              {send.error && (
                <p role="alert" className="text-destructive">
                  {send.error}
                </p>
              )}
            </>
          ) : (
            <p>先创建一个 Bot。</p>
          )}
        </div>
      )}
      {renderBody(v, (body) => (
        <div className="space-y-4 border-t pt-4">
          {body.snapshot && (
            <Button
              variant="outline"
              disabled={download.pending}
              onClick={() => void download.run(body.snapshot!)}
            >
              {download.pending ? "下载中" : "下载 .mdoc"}
            </Button>
          )}
          {download.error && <p role="alert">{download.error}</p>}
          {old ? (
            renderBody(old, (base) => <Changes before={base.text} after={body.text} />)
          ) : body.snapshot ? (
            <ArchiveReader snapshot={body.snapshot} />
          ) : body.text !== undefined ? (
            <pre className="whitespace-pre-wrap wrap-anywhere">{body.text}</pre>
          ) : file?.preview === "image" ? (
            <img className="max-h-96" src={fileUrl(file.id, true)} alt={v.title} />
          ) : (
            <p className="text-muted-foreground">此版本没有可直接对比的文字。</p>
          )}
        </div>
      ))}
    </div>
  );
}
function Changes({ before, after }: { before: string | undefined; after: string | undefined }) {
  if (before === undefined || after === undefined)
    return <p>仅支持对比可预览文本和 Minibot Doc。</p>;
  const { added, removed } = lineChanges(before, after);
  if (!added.length && !removed.length) return <p>两个版本的文字相同。</p>;
  return (
    <div className="space-y-2">
      <p>
        基准版本删除 {removed.length} 行，当前版本新增 {added.length} 行
      </p>
      {removed.length > 0 && (
        <pre className="rounded-md bg-destructive-container p-3 whitespace-pre-wrap wrap-anywhere text-destructive">
          {removed.join("\n")}
        </pre>
      )}
      {added.length > 0 && (
        <pre className="rounded-md bg-success-container p-3 whitespace-pre-wrap wrap-anywhere text-success">
          {added.join("\n")}
        </pre>
      )}
    </div>
  );
}
