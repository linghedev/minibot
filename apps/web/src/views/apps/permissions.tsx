/** 成员访问范围和应用能调用的服务分别授权。两个表单只提交自己的字段，避免互相覆盖。 */
import {
  type AppPermissions,
  type Bot,
  type HostedApp,
  type Member,
  type UpdateAppBody,
  updateAppBodySchema,
} from "@minibot/protocol/api";
import { type ReactElement, useId, useState } from "react";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { FieldHint, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { schemaProblem } from "#lib/form.ts";
import { accessLabels } from "./apps.logic.ts";
import { AppDialog, AppForm } from "./form.tsx";

type Directory = { members: readonly Member[]; bots: readonly Bot[] };
type FormProps = { app: HostedApp; onUpdate: (body: UpdateAppBody) => Promise<unknown> };
type EditorProps = FormProps & { close: () => void };

function Choices({
  items,
  name,
  ids,
}: {
  items: readonly { id: string; name: string }[];
  ids: string[];
  name: string;
}) {
  return (
    <div className="max-h-44 overflow-y-auto rounded-lg border px-3 py-1.5">
      {items.map((item) => (
        <label
          className="flex min-h-8 cursor-pointer items-center gap-2 text-body-sm wrap-anywhere max-md:min-h-10"
          key={item.id}
        >
          <input
            type="checkbox"
            name={name}
            value={item.id}
            defaultChecked={ids.includes(item.id)}
          />
          {item.name}
        </label>
      ))}
    </div>
  );
}

function AccessForm({ app, members, close, onUpdate }: EditorProps & Pick<Directory, "members">) {
  const [access, setAccess] = useState(app.access);
  const save = async (form: FormData) => {
    const memberIds = access === "members" ? form.getAll("members").map(String) : [];
    const body = { access, memberIds };
    const problem = schemaProblem(updateAppBodySchema, body);
    if (problem) throw new Error(problem);
    await onUpdate(body);
  };
  return (
    <AppForm close={close} onSave={save}>
      <Select value={access} onValueChange={(value) => setAccess(value as HostedApp["access"])}>
        <SelectTrigger aria-label="谁可以访问">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(accessLabels).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div hidden={access !== "members"}>
        <Choices name="members" items={members} ids={app.memberIds} />
      </div>
      {access === "public" && (
        <p className="text-body-sm text-attention">
          任何拿到链接的人都可以打开应用，无需登录。请先检查应用中有哪些数据可见。
        </p>
      )}
    </AppForm>
  );
}

function CapabilitiesForm({ app, bots, close, onUpdate }: EditorProps & Pick<Directory, "bots">) {
  const id = useId();
  const { permissions } = app;
  const save = async (form: FormData) => {
    const body = {
      permissions: {
        ai: form.has("ai"),
        notify: form.has("notify"),
        bots: form.getAll("bots").map(String),
        origins: [...new Set(String(form.get("origins")).split(/\s+/).filter(Boolean))],
      } satisfies AppPermissions,
    };
    const problem = schemaProblem(updateAppBodySchema, body);
    if (problem) throw new Error(problem);
    await onUpdate(body);
  };
  return (
    <AppForm close={close} onSave={save}>
      <label className="flex items-center justify-between text-body-sm max-md:min-h-10">
        调用团队模型
        <Switch name="ai" defaultChecked={permissions.ai} />
      </label>
      <label className="flex items-center justify-between text-body-sm max-md:min-h-10">
        发送通知
        <Switch name="notify" defaultChecked={permissions.notify} />
      </label>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-label-md text-muted-foreground">允许调用的 Bot</legend>
        {bots.length ? (
          <Choices items={bots} name="bots" ids={permissions.bots} />
        ) : (
          <FieldHint>还没有 Bot</FieldHint>
        )}
      </fieldset>
      <div className="grid gap-1.5">
        <Label htmlFor={id}>允许访问的 HTTPS 站点</Label>
        <Textarea
          id={id}
          className="font-mono"
          name="origins"
          defaultValue={permissions.origins.join("\n")}
          placeholder="https://api.example.com"
          spellCheck={false}
        />
        <FieldHint>每行填写一个站点。留空时禁止访问外部站点。</FieldHint>
      </div>
    </AppForm>
  );
}

/** 没取到目录时保留加载或重试入口，不把暂时取不到的清单当作空名单覆盖。 */
export function AppPermissionsCard({
  app,
  directory,
  onUpdate,
}: FormProps & { directory: Directory | ReactElement }) {
  if (!("members" in directory)) return directory;
  const { ai, notify, bots, origins } = app.permissions;
  const grants = [
    ai && "调用模型",
    notify && "发送通知",
    bots.length > 0 && `调用 ${bots.length} 个 Bot`,
    origins.length > 0 && `访问 ${origins.length} 个站点`,
  ].filter(Boolean);
  return (
    <Card className="gap-4">
      <CardHeader>
        <div className="min-w-0 flex-1 space-y-1">
          <CardTitle>谁可以访问</CardTitle>
          <CardDescription>
            {accessLabels[app.access]}
            {app.access === "members" && `（${app.memberIds.length} 人）`}
          </CardDescription>
        </div>
        <AppDialog
          title="谁可以访问"
          description="访问范围只对正式版生效，草稿仅管理者可预览。"
          trigger={
            <Button className="max-md:h-10" variant="outline" size="sm">
              修改范围
            </Button>
          }
        >
          {(close) => (
            <AccessForm app={app} members={directory.members} close={close} onUpdate={onUpdate} />
          )}
        </AppDialog>
      </CardHeader>
      <CardHeader className="border-t pt-4">
        <div className="min-w-0 flex-1 space-y-1">
          <CardTitle>应用权限</CardTitle>
          <CardDescription>{grants.join("、") || "未授予额外权限"}</CardDescription>
        </div>
        <AppDialog
          title="应用权限"
          description="这些权限会授予已发布的应用。调用模型和 Bot 可能产生费用。"
          trigger={
            <Button className="max-md:h-10" variant="outline" size="sm">
              管理权限
            </Button>
          }
        >
          {(close) => (
            <CapabilitiesForm app={app} bots={directory.bots} close={close} onUpdate={onUpdate} />
          )}
        </AppDialog>
      </CardHeader>
    </Card>
  );
}
