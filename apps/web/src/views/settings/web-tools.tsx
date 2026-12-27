/** 工作环境和所有 Bot 共用团队的网页设置。编辑时只修改本页草稿，保存后再从服务端读取不带密钥的配置。 */
import { useState } from "react";
import {
  webProviderTypes,
  webSettingsSchema,
  type WebSettings,
  type WebSettingsInput,
} from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription } from "#components/ui/card.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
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
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "#components/ui/alert-dialog.tsx";
import { randomId } from "#lib/id.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { zh } from "#lib/text/spacing.ts";

type Provider = WebSettingsInput["providers"][number];
type Kind = Provider["kind"];

/** 保存整份草稿时校验版本号，避免覆盖其他成员刚修改的配置。 */
export type WebFieldsProps = {
  value: WebSettings;
  onSave: (input: WebSettingsInput) => Promise<void> | void;
};

function ProviderEditor({
  settings,
  existing,
  onChange,
  onClose,
}: {
  settings: WebSettingsInput;
  existing: Provider | undefined;
  onChange: (next: WebSettingsInput) => void;
  onClose: () => void;
}) {
  const [id] = useState(() => existing?.id ?? randomId());
  const [kind, setKind] = useState<Kind>(existing?.kind ?? "deepseek");
  const [name, setName] = useState(existing?.name ?? webProviderTypes[kind].name);
  const [baseUrl, setBaseUrl] = useState<string>(
    existing?.baseUrl ?? webProviderTypes[kind].baseUrl,
  );
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string>();
  const reuse = existing?.kind === kind && existing.baseUrl === baseUrl.trim().replace(/\/+$/u, "");

  function submit() {
    const apiKey = kind === "searxng" ? undefined : key.trim() || (reuse ? existing.apiKey : "");
    const provider = { id, kind, name: name.trim(), baseUrl: baseUrl.trim(), apiKey };
    const next = {
      ...settings,
      providers: existing
        ? settings.providers.map((p) => (p.id === id ? provider : p))
        : [...settings.providers, provider],
    };
    const error = schemaProblem(webSettingsSchema, next);
    if (error) {
      setProblem(error);
      return;
    }
    onChange(webSettingsSchema.parse(next));
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-full overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{existing ? "编辑提供方" : "添加提供方"}</DialogTitle>
          <DialogDescription>填写服务信息后，在网页设置中保存即可生效。</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          onChange={() => setProblem(undefined)}
        >
          <div className="space-y-1.5">
            <Label htmlFor="web-kind">服务类型</Label>
            <Select
              value={kind}
              disabled={!!existing}
              onValueChange={(value) => {
                const next = value as Kind;
                if (!name || name === webProviderTypes[kind].name)
                  setName(webProviderTypes[next].name);
                setBaseUrl(webProviderTypes[next].baseUrl);
                setKey("");
                setProblem(undefined);
                setKind(next);
              }}
            >
              <SelectTrigger id="web-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(webProviderTypes).map(([value, info]) => (
                  <SelectItem key={value} value={value}>
                    {info.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="web-name">名称</Label>
            <Input id="web-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="web-url">服务地址</Label>
            <Input
              id="web-url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={webProviderTypes[kind].baseUrl || "http://localhost:8080"}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            <FieldHint>
              {kind === "searxng"
                ? "填写服务器能访问的实例地址，需开启 JSON 搜索结果。"
                : "填写 API 基础地址。使用兼容服务时可替换默认地址。"}
            </FieldHint>
          </div>
          {kind !== "searxng" && (
            <div className="space-y-1.5">
              <Label htmlFor="web-key">API 密钥</Label>
              <Input
                id="web-key"
                type="password"
                autoComplete="new-password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={reuse ? "留空沿用原密钥" : "填写 API 密钥"}
              />
              <FieldHint>
                {existing && !reuse
                  ? "更改地址后需要重新填写密钥。"
                  : "密钥由服务器保存，团队成员可以使用，不能查看。"}
              </FieldHint>
            </div>
          )}
          {problem && (
            <FieldHint error role="alert">
              {problem}
            </FieldHint>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit">{existing ? "完成" : "添加到列表"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 选择搜索和获取服务。删除已选项后立即展示替代选项，保存前仍可撤销整份草稿。 */
export function WebFields({ value, onSave }: WebFieldsProps) {
  const [draft, setDraft] = useState<WebSettingsInput>();
  const [editing, setEditing] = useState<{ settings: WebSettingsInput; existing?: Provider }>();
  const settings = draft ?? value;
  const { providers, search, fetch } = settings;
  const save = useAction(onSave);
  const stale = draft && draft.revision !== value.revision;
  const selected = providers.find((p) => p.id === search);
  function change(next: WebSettingsInput | undefined) {
    save.reset();
    setDraft(next);
  }
  function remove(id: string) {
    change({
      ...settings,
      providers: providers.filter((p) => p.id !== id),
      search: search === id ? "auto" : search,
      fetch: fetch === id ? "direct" : fetch,
    });
  }

  return (
    <>
      <section className="space-y-3">
        <h2 className="px-3 text-headline-md">网页搜索与获取</h2>
        <Card className="gap-5">
          <div className="space-y-2">
            <Label htmlFor="web-search">网页搜索提供方</Label>
            <Select
              value={search}
              disabled={save.pending}
              onValueChange={(choice) => change({ ...settings, search: choice })}
            >
              <SelectTrigger id="web-search">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">自动选择</SelectItem>
                <SelectItem value="exa">内置 Exa</SelectItem>
                {providers.map((p) => (
                  <SelectItem value={p.id} key={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <CardDescription>
              {search === "auto"
                ? providers.length
                  ? zh`使用列表中的第一个提供方「${providers[0]!.name}」搜索和核查来源。`
                  : "未添加提供方时使用内置 Exa，无需密钥。添加后使用列表中的第一个提供方。"
                : selected
                  ? zh`搜索和核查来源时，查询词会发送给「${selected.name}」。`
                  : "使用 Exa 的公开搜索服务，无需密钥。"}
            </CardDescription>
          </div>
          <div className="space-y-2">
            <Label htmlFor="web-fetch">网页获取提供方</Label>
            <Select
              value={fetch}
              disabled={save.pending}
              onValueChange={(choice) => change({ ...settings, fetch: choice })}
            >
              <SelectTrigger id="web-fetch">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="direct">本机直接获取</SelectItem>
                <SelectItem value="exa">内置 Exa 索引</SelectItem>
                {providers
                  .filter((p) => webProviderTypes[p.kind].fetch)
                  .map((p) => (
                    <SelectItem value={p.id} key={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <CardDescription>
              {fetch === "direct"
                ? "由 Bot 所在的工作环境读取网页，可访问本机和内网。需要登录或运行 JavaScript 的网页请用浏览器打开。"
                : fetch === "exa"
                  ? "将网址提交给 Exa，仅获取索引里与网址匹配的缓存正文。"
                  : "服务器会把完整网址发给提供方，请勿提交私密链接。"}
            </CardDescription>
          </div>
        </Card>
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3">
          <h2 className="text-headline-md">提供方</h2>
          <Button
            variant="outline"
            disabled={save.pending}
            onClick={() => setEditing({ settings })}
          >
            <Icon name="plus" />
            添加提供方
          </Button>
        </div>
        <Card>
          {!providers.length && (
            <CardDescription>可添加 DeepSeek、Tavily、Exa 或自建的 SearXNG 服务。</CardDescription>
          )}
          {providers.map((p) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center gap-2 border-b pb-3 last:border-0 last:pb-0"
            >
              <div className="min-w-0 grow basis-40">
                <p className="truncate text-label-lg">{p.name}</p>
                <p className="truncate text-body-sm text-muted-foreground">
                  {webProviderTypes[p.kind].name} · {p.baseUrl}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={save.pending}
                onClick={() => setEditing({ settings, existing: p })}
              >
                编辑
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" size="sm" disabled={save.pending}>
                    移除
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>移除「{p.name}」？</AlertDialogTitle>
                  <AlertDialogDescription>
                    保存后，团队将无法再使用这个提供方。
                    {search === p.id && "网页搜索将改为自动选择。"}
                    {fetch === p.id && "网页获取将改为本机直接获取。"}
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction onClick={() => remove(p.id)}>移除</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          ))}
        </Card>
      </section>
      <div className="flex flex-wrap items-center gap-3 px-3">
        <Button
          disabled={!draft || save.pending || !!stale}
          onClick={() => {
            if (draft)
              void save.run(draft).then((ok) => {
                if (ok) setDraft(undefined);
              });
          }}
        >
          {save.pending ? "正在保存" : "保存"}
        </Button>
        {draft && (
          <Button variant="ghost" disabled={save.pending} onClick={() => change(undefined)}>
            {stale ? "载入最新设置" : "撤销更改"}
          </Button>
        )}
        {stale ? (
          <FieldHint error role="alert">
            其他成员已修改设置，请载入最新设置后再编辑。
          </FieldHint>
        ) : save.error ? (
          <FieldHint role="alert" error>
            {save.error}
          </FieldHint>
        ) : (
          <FieldHint role="status">
            {save.done ? "已保存" : draft ? "更改尚未保存" : "设置对团队所有 Bot 生效"}
          </FieldHint>
        )}
      </div>
      {editing && (
        <ProviderEditor
          existing={editing.existing}
          settings={editing.settings}
          onClose={() => setEditing(undefined)}
          onChange={change}
        />
      )}
    </>
  );
}
