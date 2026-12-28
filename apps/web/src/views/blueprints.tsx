/** 模板目录、已有配置导出和分工预览。只在确认时提交项目背景，下载保留原始模板。 */
import {
  blueprintSchema,
  type Blueprint,
  type BlueprintPreview,
  type Bot,
  type Chat,
} from "@minibot/protocol/api";
import { useState } from "react";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardTitle, CardDescription } from "#components/ui/card.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import { useAction } from "#lib/use-action.ts";

type Props = {
  catalog: Blueprint[];
  bots: Bot[];
  chats: Chat[];
  onExport: (kind: Blueprint["kind"], id: string) => Promise<Blueprint>;
  onPreview: (blueprint: Blueprint) => Promise<BlueprintPreview>;
  onCreate: (blueprint: Blueprint, context: string) => Promise<void>;
};

function download(blueprint: Blueprint) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(blueprint, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = blueprint.name + ".blueprint.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parse(text: string) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("无法解析 JSON，请检查文件或粘贴的内容");
  }
  const result = blueprintSchema.safeParse(value);
  if (!result.success) throw new Error(result.error.issues[0]?.message ?? "模板格式不正确");
  return result.data;
}

type Role = Blueprint["bots"][number];

function portrait(role: Role, size: number) {
  return (
    <BotAvatar
      key={role.name}
      id={role.name}
      {...(role.avatar && { avatar: role.avatar })}
      size={size}
    />
  );
}

function Responsibility({
  role,
  lead,
  schedules,
  branch = false,
}: {
  role: Role;
  lead: boolean;
  schedules: BlueprintPreview["schedules"];
  branch?: boolean;
}) {
  return (
    <div className="relative flex items-start gap-3">
      {branch && <span aria-hidden="true" className="absolute top-5 right-full w-5 border-t" />}
      {portrait(role, 40)}
      <div className="min-w-0 flex-1 space-y-1 text-body-sm wrap-anywhere">
        <div className="flex flex-wrap items-center gap-2">
          <strong>{role.name}</strong>
          {lead && <span className="text-label-sm text-brand">负责人</span>}
        </div>
        <p>{role.prompt.split("\n")[0]}</p>
        <p className="text-muted-foreground">
          {role.model ?? "团队默认模型"}
          {role.skills.map((s) => " · " + s.name)}
        </p>
        {role.routines.map((r) => (
          <details key={r.name}>
            <summary className="cursor-pointer text-label-md">
              {r.name} · {r.cron ? (schedules[r.cron] ?? r.cron) : (r.at ?? "Webhook")} {r.timezone}{" "}
              · {r.target === "group" ? "群聊" : "单聊"}
              {!r.enabled && " · 已停用"}
            </summary>
            <p className="whitespace-pre-wrap">{r.instruction}</p>
          </details>
        ))}
        {role.prompt && (
          <details>
            <summary className="cursor-pointer text-muted-foreground">完整提示词</summary>
            <p className="whitespace-pre-wrap">{role.prompt}</p>
          </details>
        )}
      </div>
    </div>
  );
}

function Preview({
  preview,
  onCreate,
  back,
}: {
  preview: BlueprintPreview;
  onCreate: Props["onCreate"];
  back: () => void;
}) {
  const { blueprint: b, warnings } = preview;
  const [context, setContext] = useState("");
  const [name, setName] = useState(b.name);
  const team = b.kind === "team";
  const lead = b.bots.find((r) => r.name === b.lead);
  const create = useAction(() =>
    onCreate({ ...b, name, bots: team ? b.bots : b.bots.map((r) => ({ ...r, name })) }, context),
  );
  return (
    <Page
      title={b.name}
      narrow
      description={b.description}
      actions={
        <Button variant="ghost" disabled={create.pending} onClick={back}>
          返回模板中心
        </Button>
      }
    >
      <Card>
        <CardTitle>{team ? "团队分工" : "Bot 职责"}</CardTitle>
        {lead && <Responsibility schedules={preview.schedules} role={lead} lead />}
        <div className={lead ? "ml-5 space-y-5 border-l pl-5" : "space-y-5"}>
          {b.bots
            .filter((r) => r !== lead)
            .map((r) => (
              <Responsibility
                schedules={preview.schedules}
                key={r.name}
                branch={Boolean(lead)}
                role={r}
                lead={false}
              />
            ))}
        </div>
      </Card>
      <div className="space-y-2">
        <Label htmlFor="template-name">{team ? "群聊名称" : "Bot 名称"}</Label>
        <Input id="template-name" value={name} onChange={(e) => setName(e.target.value)} />
        <Label htmlFor="project-context">项目背景（选填）</Label>
        <Textarea
          id="project-context"
          value={context}
          onChange={(e) => setContext(e.target.value)}
          placeholder="写下产品、目标用户和本周目标，所有新成员都会收到这段背景。"
        />
        {warnings.map((w) => (
          <FieldHint key={w}>{w}</FieldHint>
        ))}
        <FieldHint>重名的 Bot 会自动编号。创建后，已启用的例行任务会按计划运行。</FieldHint>
        {create.error && <FieldHint error>{create.error}</FieldHint>}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={() => download(b)}>
          导出 JSON
        </Button>
        <Button disabled={create.pending} onClick={() => void create.run()}>
          {create.pending ? "创建中…" : team ? "创建团队" : "克隆 Bot"}
        </Button>
      </div>
    </Page>
  );
}

/** 用户可直接下载已有配置，也可先看分工并基于相同配置创建新成员。 */
export function BlueprintsView({ catalog, bots, chats, onExport, onPreview, onCreate }: Props) {
  const [preview, setPreview] = useState<BlueprintPreview>();
  const [mode, setMode] = useState<"catalog" | "existing" | "import">("catalog");
  const [text, setText] = useState("");
  const action = useAction(async (get: () => Promise<Blueprint> | Blueprint, save = false) => {
    const blueprint = await get();
    if (save) download(blueprint);
    else setPreview(await onPreview(blueprint));
  });
  const upload = useAction(async (file: File) => {
    setText(await file.text());
    action.reset();
  });
  if (preview)
    return (
      <Preview
        preview={preview}
        onCreate={onCreate}
        back={() => {
          setPreview(undefined);
          action.reset();
        }}
      />
    );
  const sources = [
    ...bots.map((b) => ({ kind: "bot" as const, id: b.id, name: b.name })),
    ...chats
      .filter((c) => c.kind === "group")
      .map((c) => ({ kind: "team" as const, id: c.id, name: c.name })),
  ];
  const busy = action.pending || upload.pending;
  return (
    <Page title="模板中心">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["catalog", "精选团队"],
            ["existing", "已有 Bot 和群聊"],
            ["import", "导入 JSON"],
          ] as const
        ).map(([id, title]) => (
          <Button
            key={id}
            variant={mode === id ? "default" : "ghost"}
            aria-pressed={mode === id}
            disabled={busy}
            onClick={() => {
              setMode(id);
              action.reset();
              upload.reset();
            }}
          >
            {title}
          </Button>
        ))}
      </div>
      {busy && <FieldHint>正在读取模板…</FieldHint>}
      {(action.error || upload.error) && (
        <FieldHint error>{action.error ?? upload.error}</FieldHint>
      )}
      {action.done && <FieldHint>已开始下载模板。</FieldHint>}
      {mode === "catalog" && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {catalog.map((b) => (
            <Card key={b.name}>
              <div className="flex gap-1">{b.bots.map((role) => portrait(role, 36))}</div>
              <CardTitle>{b.name}</CardTitle>
              <CardDescription>{b.description}</CardDescription>
              <p className="mt-auto text-label-sm text-muted-foreground">
                {b.bots.map((r) => r.name).join(" · ")}
              </p>
              <div className="flex items-center justify-between gap-2">
                <span className="text-label-sm text-muted-foreground">
                  {b.bots.length} 个 Bot · {b.bots.flatMap((r) => r.routines).length} 项例行任务
                </span>
                <Button variant="outline" disabled={busy} onClick={() => void action.run(() => b)}>
                  预览分工
                </Button>
              </div>
            </Card>
          ))}
          {!catalog.length && <p>暂无精选模板</p>}
        </div>
      )}
      {mode === "import" && (
        <Card>
          <Label htmlFor="upload-blueprint">上传模板文件</Label>
          <Input
            id="upload-blueprint"
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload.run(file);
            }}
          />
          <Label htmlFor="paste-blueprint">或粘贴 Blueprint JSON</Label>
          <Textarea
            id="paste-blueprint"
            className="max-h-64 overflow-auto"
            value={text}
            disabled={busy}
            onChange={(e) => {
              setText(e.target.value);
              action.reset();
              upload.reset();
            }}
          />
          <div>
            <Button disabled={busy} onClick={() => void action.run(() => parse(text))}>
              预览模板
            </Button>
          </div>
        </Card>
      )}
      {mode === "existing" && (
        <div className="space-y-3">
          <FieldHint>
            导出含提示词、专属技能文件和例行任务，不含记忆、消息或文档绑定任务。开放群包含当前全部
            Bot。
          </FieldHint>
          {!sources.length && <p>还没有 Bot 或群聊，可以从精选团队开始。</p>}
          {sources.map(({ kind, id, name }) => (
            <div key={kind + id} className="flex flex-wrap items-center gap-2 border-b py-3">
              {kind === "bot" ? <BotAvatar id={id} size={32} /> : <Icon name="board" />}
              <span className="min-w-0 flex-1 text-body-md wrap-anywhere">{name}</span>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void action.run(() => onExport(kind, id), true)}
              >
                <Icon name="download" />
                导出 JSON
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void action.run(() => onExport(kind, id))}
              >
                {kind === "bot" ? "克隆" : "复制团队"}
              </Button>
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}
