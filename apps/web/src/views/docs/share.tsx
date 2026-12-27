/**
 * 团队地址始终可复制。外部链接必须单独创建，选择范围、动作和访问条件。
 * 口令不进 URL，令牌只在刚创建时返回。导出复用已打开的阅读位置。
 */
import { descendants, expandTree, shareFields, type DocSnapshot } from "@minibot/doc";
import { shareSchema, type ApiBody, type DocShare } from "@minibot/protocol/api";
import { useState } from "react";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { usePaths } from "#lib/paths.ts";
import { downloadDoc, type DocFormat } from "#lib/docs/exports.ts";

/** 登录成员可以配置对外链接；演示页面只提供本地交付。 */
export type ShareControls = {
  links: DocShare[];
  full?: (seq: number) => Promise<DocSnapshot>;
  error?: string | undefined;
  create: (input: ApiBody<"POST /api/docs/:id/shares">) => Promise<DocShare & { token: string }>;
  revoke: (share: DocShare) => Promise<void>;
};
function toggle(list: string[], value: string) {
  return list.includes(value) ? list.filter((k) => k !== value) : [...list, value];
}

function External({
  doc,
  seq,
  controls,
}: {
  doc: DocSnapshot;
  seq: number | undefined;
  controls: ShareControls;
}) {
  const paths = usePaths();
  const [label, setLabel] = useState("外部阅读");
  const [partial, choose] = useState(false),
    [roots, select] = useState<string[]>([]);
  const [actions, enable] = useState<string[]>([]);
  const [removed, hide] = useState<Record<string, string[]>>({});
  const [password, protect] = useState(""),
    [expiry, expire] = useState<string | null>(null),
    [login, requireLogin] = useState(false);
  const [link, setLink] = useState("");
  const all = [...descendants(doc)].filter((id) => {
    const n = doc.nodes[id]!;
    return n.type !== "Node" && n.type !== "Edge" && !(n.type === "Field" && n.props.name);
  });
  const nodes = expandTree(doc);
  const targets = (partial ? roots : doc.roots).filter((id) => doc.nodes[id]);
  const included = new Set(targets.flatMap((id) => [...descendants({ nodes, roots: [id] })]));
  const fields = shareFields(
    doc,
    nodes,
    [...included].map((id) => nodes[id]!),
  );
  const selected = (name: string) =>
    fields[name]!.keys.filter(
      (key) => !removed[name]?.includes(key) || fields[name]!.required.includes(key),
    );
  const columns = Object.fromEntries(
    Object.keys(fields)
      .filter((name) => removed[name]?.length)
      .map((name) => [name, selected(name)]),
  );
  const available = [
    ...new Set(
      [...included].flatMap((id) => {
        const node = nodes[id]!;
        return node.props.request &&
          ["Form", "Action"].includes(node.type) &&
          !doc.actions[node.props.request]?.disabled
          ? [node.props.request]
          : [];
      }),
    ),
  ];
  const make = useAction(async () => {
    const body = {
      label,
      roots: partial ? targets : undefined,
      columns,
      actions: actions.filter((key) => available.includes(key)),
      requireLogin: login,
      expectedSeq: doc.seq,
      seq,
      password: password || undefined,
      expiresAt: expiry ? new Date(expiry).getTime() : undefined,
    };
    const problem = schemaProblem(shareSchema, body);
    if (problem) throw new Error(problem);
    const created = await controls.create(body);
    setLink(new URL(paths.share(created.token), location.origin).href);
    protect("");
  });
  const revoke = useAction(async (item: DocShare) => {
    await controls.revoke(item);
    setLink("");
  });
  return (
    <div className="space-y-4 text-body-sm">
      <label className="grid gap-1.5">
        链接名称
        <Input
          value={label}
          maxLength={100}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="如供应商甲"
        />
      </label>
      <div className="grid gap-2">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={partial}
            onChange={(e) => {
              choose(e.target.checked);
              select([]);
              enable([]);
              hide({});
            }}
          />
          只分享指定章节或组件
        </label>
        {partial && (
          <div className="max-h-44 space-y-2 overflow-y-auto rounded-md border p-3">
            {all.map((id) => {
              const node = doc.nodes[id]!;
              const title =
                node.props.title ||
                node.props.label ||
                node.props.text?.slice(0, 35) ||
                doc.actions[node.props.request ?? ""]?.label;
              const covered = included.has(id) && !roots.includes(id);
              return (
                <label className="flex cursor-pointer items-center gap-2 text-label-md" key={id}>
                  <input
                    type="checkbox"
                    disabled={covered}
                    checked={included.has(id)}
                    onChange={() => {
                      const nested = descendants(doc, [id]);
                      select(toggle(roots, id).filter((key) => key === id || !nested.has(key)));
                      enable([]);
                      hide({});
                    }}
                  />
                  <span className="truncate">{title || node.type}</span>
                  <span className="ml-auto shrink-0 text-faint-foreground">{id}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>
      {Object.entries(fields).map(
        ([name, { keys, required, labels }]) =>
          keys.length > 0 && (
            <details key={name} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium [&::-webkit-details-marker]:hidden">
                <Icon name="chevron-right" className="shrink-0 group-open:rotate-90" />
                <span className="min-w-0 truncate">分享的列 · {name}</span>
                <span className="shrink-0 text-label-md tabular-nums text-muted-foreground">
                  {selected(name).length}/{keys.length}
                </span>
              </summary>
              <div className="mt-2 grid gap-2 pl-5.5 sm:grid-cols-2">
                {keys.map((key) => (
                  <label className="flex items-center gap-2" key={key}>
                    <input
                      type="checkbox"
                      checked={selected(name).includes(key)}
                      disabled={required.includes(key)}
                      onChange={() =>
                        hide((prev) => ({ ...prev, [name]: toggle(prev[name] ?? [], key) }))
                      }
                    />
                    <span className="truncate">
                      {labels[key] ?? key}
                      {required.includes(key) && "（组件必需）"}
                    </span>
                  </label>
                ))}
              </div>
              {selected(name).length === 0 && (
                <p role="alert" className="mt-2 text-destructive">
                  至少选择一列
                </p>
              )}
            </details>
          ),
      )}
      {!seq && available.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-medium">允许访问者提交</legend>
          {available.map((key) => (
            <label className="flex items-center gap-2" key={key}>
              <input
                type="checkbox"
                checked={actions.includes(key)}
                onChange={() => enable(toggle(actions, key))}
              />
              {doc.actions[key]!.label}
            </label>
          ))}
        </fieldset>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5">
          访问口令
          <Input
            value={password}
            autoComplete="new-password"
            type="password"
            placeholder="可选，至少 6 位"
            onChange={(e) => protect(e.target.value)}
          />
        </label>
        <div className="grid gap-1.5">
          <span>有效期</span>
          <Select
            value={expiry === null ? "never" : "custom"}
            onValueChange={(value) => expire(value === "never" ? null : "")}
          >
            <SelectTrigger aria-label="有效期">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="never">永不过期</SelectItem>
              <SelectItem value="custom">指定失效时间</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {expiry !== null && (
          <label className="grid min-w-0 gap-1.5 sm:col-span-2">
            失效时间
            <Input
              type="datetime-local"
              required
              value={expiry}
              onChange={(e) => expire(e.target.value)}
            />
          </label>
        )}
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={login} onChange={(e) => requireLogin(e.target.checked)} />
        要求登录团队账号
      </label>
      {make.error && (
        <p role="alert" className="text-destructive">
          {make.error}
        </p>
      )}
      <Button
        disabled={
          make.pending ||
          !label.trim() ||
          expiry === "" ||
          (partial && (!targets.length || targets.length !== roots.length)) ||
          Object.values(columns).some((keys) => !keys.length)
        }
        onClick={() => void make.run()}
      >
        {make.pending ? "创建中" : "创建分享链接"}
      </Button>
      {link && (
        <div className="space-y-1.5">
          <CopyField value={link} label="复制链接" />
          <p className="text-label-md text-muted-foreground">链接仅显示这一次，请先复制。</p>
        </div>
      )}
      {controls.links
        .filter((item) => !item.revokedAt)
        .map((item) => (
          <div key={item.id} className="flex items-center gap-2 border-t pt-3">
            <div className="min-w-0 grow">
              <p className="truncate">{item.label}</p>
              <p className="text-label-sm text-muted-foreground">
                {item.seq ? "固定版本" : "实时"} · {item.actions.length ? "可提交" : "只读"}
                {item.protected ? " · 有口令" : ""}
                {item.requireLogin ? " · 需登录" : ""}
                {item.expiresAt
                  ? ` · ${new Date(item.expiresAt).toLocaleString()} 失效`
                  : " · 永不过期"}
              </p>
            </div>
            <Button
              variant="destructive"
              size="sm"
              disabled={revoke.pending}
              onClick={() => void revoke.run(item)}
            >
              撤销
            </Button>
          </div>
        ))}
      {(revoke.error || controls.error) && (
        <p role="alert" className="text-destructive">
          {revoke.error ?? controls.error}
        </p>
      )}
    </div>
  );
}

/** 团队复制、外部授权与离线导出各自独立。 */
export function Share({
  doc,
  seq,
  controls,
  onOpen,
}: {
  doc: DocSnapshot;
  seq?: number | undefined;
  controls?: ShareControls;
  onOpen?: (open: boolean) => void;
}) {
  const paths = usePaths();
  const [external, change] = useState(false);
  const exporting = useAction(async (format: DocFormat) => {
    const partial = Object.values(doc.datasets).some((data) => data.window !== undefined);
    const snapshot = partial && controls?.full ? await controls.full(doc.seq) : doc;
    await downloadDoc(snapshot, format);
  });
  const url =
    location.protocol === "file:"
      ? undefined
      : new URL(paths.doc(doc.docId, seq), location.origin).href;
  return (
    <Dialog
      onOpenChange={(open) => {
        onOpen?.(open);
        if (!open) {
          change(false);
          exporting.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Icon name="link" />
          分享
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>分享文档</DialogTitle>
          <DialogDescription className="wrap-anywhere">{doc.title}</DialogDescription>
        </DialogHeader>
        {controls && (
          <div className="flex gap-1">
            {["团队内部", "外部链接"].map((text, i) => (
              <Button
                key={text}
                size="sm"
                aria-pressed={external === (i === 1)}
                variant={external === (i === 1) ? "default" : "ghost"}
                onClick={() => change(i === 1)}
              >
                {text}
              </Button>
            ))}
          </div>
        )}
        {controls && external ? (
          <External doc={doc} seq={seq} controls={controls} />
        ) : (
          <>
            {url && <CopyField value={url} label="复制链接" />}
            <div className="space-y-3 border-t pt-4">
              <h3 className="text-label-lg font-medium">离线副本</h3>
              <div className="flex flex-wrap gap-2">
                {(["html", "md", "mdoc"] as const).map((format) => (
                  <Button
                    variant="outline"
                    size="sm"
                    key={format}
                    disabled={exporting.pending}
                    onClick={() => void exporting.run(format)}
                  >
                    {format === "html" ? "下载 HTML" : `导出 .${format}`}
                  </Button>
                ))}
              </div>
              {exporting.error && (
                <p role="alert" className="text-body-sm text-destructive">
                  {exporting.error}
                </p>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
