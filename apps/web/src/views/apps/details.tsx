/** 成员在对话中迭代应用，设置页保留授权、管理和可选的历史操作。 */
import {
  type AppHosting,
  type AppRuntimeBody,
  type HostedApp,
  type UpdateAppBody,
  updateAppBodySchema,
} from "@minibot/protocol/api";
import { type ComponentProps, useId, useState } from "react";
import { Link } from "react-router";
import { StartActions } from "#components/chat/start-actions.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#components/ui/alert-dialog.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { accessLabels, backendName, dataLocation, launchUrl, versionAction } from "./apps.logic.ts";
import { AppDialog, AppForm } from "./form.tsx";
import { AppRuntimeDialog } from "./hosting.tsx";
import { AppLinks, AppStatus } from "./overview.tsx";
import { AppPermissionsCard } from "./permissions.tsx";

type Updates = (body: UpdateAppBody) => Promise<unknown>;
type Releases = {
  app: HostedApp;
  onPublish: (version: number) => Promise<unknown>;
  onRollback: (version: number) => Promise<unknown>;
};

function EditDetails({ app, onUpdate }: { app: HostedApp; onUpdate: Updates }) {
  const id = useId();
  const save = async (form: FormData) => {
    const body = { name: String(form.get("name")), description: String(form.get("description")) };
    const problem = schemaProblem(updateAppBodySchema, body);
    if (problem) throw new Error(problem);
    return onUpdate(body);
  };
  return (
    <AppDialog
      title="编辑应用"
      description="修改名称和说明不影响现有链接。"
      trigger={
        <Button className="max-md:h-10" size="sm" variant="ghost">
          <Icon name="edit" />
          编辑
        </Button>
      }
    >
      {(close) => (
        <AppForm close={close} onSave={save}>
          <div className="grid gap-1.5">
            <Label htmlFor={id + "-name"}>应用名称</Label>
            <Input id={id + "-name"} name="name" defaultValue={app.name} autoComplete="off" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={id + "-description"}>应用说明</Label>
            <Textarea id={id + "-description"} name="description" defaultValue={app.description} />
          </div>
        </AppForm>
      )}
    </AppDialog>
  );
}

function Versions({ app, onPublish, onRollback }: Releases) {
  return (
    <Card>
      <CardTitle>版本记录</CardTitle>
      {!app.versions.length && (
        <CardDescription>还没有版本。让 Bot 为这个应用生成预览。</CardDescription>
      )}
      <ul className="divide-y">
        {app.versions.map((item) => {
          const action = versionAction(app, item);
          const active = item.version === app.activeVersion;
          const publish = action === "publish";
          const label = publish ? "发布" : "回退到此版";
          const version = "v" + item.version;
          return (
            <li key={item.version} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-mono-md">{version}</span>
                  {active ? (
                    <Badge variant="success">当前版本</Badge>
                  ) : (
                    !item.publishedAt && <Badge>{publish ? "待发布" : "历史草稿"}</Badge>
                  )}
                  <span className="text-label-sm text-muted-foreground">
                    {formatTime(item.publishedAt ?? item.createdAt)}{" "}
                    {item.publishedAt ? "发布" : "创建"}
                  </span>
                </div>
                {item.summary && <p className="text-body-sm wrap-anywhere">{item.summary}</p>}
                {!!item.tools.length && (
                  <p className="text-label-sm text-muted-foreground wrap-anywhere">
                    Bot 可调用的工具 <span className="font-mono">{item.tools.join("、")}</span>
                  </p>
                )}
              </div>
              {action && (
                <AppDialog
                  trigger={
                    <Button
                      className="max-md:h-10"
                      size="sm"
                      variant={publish ? "default" : "outline"}
                    >
                      {label}
                    </Button>
                  }
                  title={publish ? `发布 ${version}？` : `回退到 ${version}？`}
                  description={
                    publish
                      ? `发布后将使用正式数据，预览数据不会带入。访问范围为「${accessLabels[app.access]}」。`
                      : "只切换应用代码。已写入的数据和数据库结构会保留，请确认旧版本能读取当前数据。"
                  }
                >
                  {(close) => (
                    <AppForm
                      close={close}
                      action={publish ? "发布" : "回退"}
                      onSave={() => (publish ? onPublish : onRollback)(item.version)}
                    >
                      {item.summary && <p className="wrap-anywhere text-body-sm">{item.summary}</p>}
                    </AppForm>
                  )}
                </AppDialog>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Remove({ app, onRemove }: { app: HostedApp; onRemove: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const remove = useAction(onRemove);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (remove.pending) return;
        setOpen(next);
        remove.reset();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button className="max-md:h-10" variant="destructive" size="sm">
          删除应用
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle className="wrap-anywhere">删除应用「{app.name}」？</AlertDialogTitle>
        <AlertDialogDescription>
          访问链接将失效，应用版本、数据库和文件都将删除。此操作无法撤销。
        </AlertDialogDescription>
        {remove.error && (
          <FieldHint role="alert" error>
            {remove.error}
          </FieldHint>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="max-md:h-10" disabled={remove.pending}>
            取消
          </AlertDialogCancel>
          <AlertDialogAction
            className="max-md:h-10"
            disabled={remove.pending}
            onClick={(event) => {
              event.preventDefault();
              void remove.run();
            }}
          >
            {remove.pending ? "正在删除" : "删除应用"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 权限不足时只能查看公开资料和打开正式版。应用前端在独立地址运行，管理页面不插入它提供的标记。 */
export function AppDetailsView({
  app,
  directory,
  settings,
  onSwitch,
  reload,
  onUpdate,
  onPublish,
  onRollback,
  onRemove,
}: Releases & {
  directory: ComponentProps<typeof AppPermissionsCard>["directory"];
  settings: AppHosting | undefined;
  onSwitch: (body: AppRuntimeBody) => Promise<unknown>;
  reload?: { pending: boolean; run: () => void };
  onUpdate: Updates;
  onRemove: () => Promise<unknown>;
}) {
  const paths = usePaths();
  const toggle = useAction((enabled: boolean) => onUpdate({ enabled }));
  const url = app.enabled && launchUrl(app.url, window.location.origin);
  const author =
    app.botId && "bots" in directory
      ? directory.bots.find((bot) => bot.id === app.botId)
      : undefined;
  return (
    <Page
      narrow
      title={app.canManage ? "应用设置" : "应用详情"}
      actions={
        <Button className="max-md:h-10" variant="outline" asChild>
          <Link to={paths.apps}>全部应用</Link>
        </Button>
      }
    >
      <Card>
        <CardHeader>
          <CardTitle className="wrap-anywhere">{app.name}</CardTitle>
          <AppStatus app={app} />
          {app.canManage && <EditDetails app={app} onUpdate={onUpdate} />}
        </CardHeader>
        {app.description && (
          <CardDescription className="wrap-anywhere whitespace-pre-wrap">
            {app.description}
          </CardDescription>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-muted-foreground">
          <span className="font-mono wrap-anywhere">{app.slug}</span>
          <span className="wrap-anywhere">{backendName(settings, app.backend)}</span>
          {app.storageBackend && app.storageBackend !== app.backend && (
            <span className="wrap-anywhere">
              数据保存在{dataLocation(settings, app.storageBackend)}
            </span>
          )}
          <span>{accessLabels[app.access]}</span>
          <span>{formatTime(app.updatedAt)} 更新</span>
        </div>
        {url && <CopyField wrap label="复制链接" value={url} />}
        <div className="flex flex-wrap items-center gap-2">
          <AppLinks app={app} />
          {app.canManage && <StartActions kind="apps" app={app} bot={author} />}
          {app.canManage &&
            settings?.backends.some((item) => item.available && item.id !== app.backend) && (
              <AppRuntimeDialog app={app} settings={settings} switchRuntime={onSwitch} />
            )}
          {app.canManage && (
            <label className="ml-auto flex items-center gap-2 text-label-md text-muted-foreground max-md:min-h-10">
              {toggle.pending ? "正在更新" : app.enabled ? "已启用" : "已停用"}
              <Switch
                checked={app.enabled}
                disabled={toggle.pending}
                aria-label="启用应用"
                onCheckedChange={(next) => void toggle.run(next)}
              />
            </label>
          )}
        </div>
        {toggle.error && (
          <FieldHint error role="alert">
            {toggle.error}
          </FieldHint>
        )}
      </Card>
      {app.canManage && (
        <>
          <AppPermissionsCard directory={directory} app={app} onUpdate={onUpdate} />
          <details>
            <summary className="cursor-pointer py-2 text-label-lg">发布与历史记录</summary>
            <Versions app={app} onPublish={onPublish} onRollback={onRollback} />
          </details>
          <details>
            <summary className="cursor-pointer py-2 text-label-lg">运行日志</summary>
            <Card>
              <CardHeader>
                <CardTitle className="flex-1">最近日志</CardTitle>
                {reload && (
                  <Button
                    className="max-md:h-10"
                    variant="ghost"
                    size="sm"
                    disabled={reload.pending}
                    onClick={reload.run}
                  >
                    {reload.pending ? "正在刷新" : "刷新日志"}
                  </Button>
                )}
              </CardHeader>
              {app.logs.length ? (
                <pre className="max-h-64 overflow-auto font-mono text-mono-sm wrap-anywhere whitespace-pre-wrap">
                  {app.logs.map((log) => formatTime(log.at) + "  " + log.message).join("\n")}
                </pre>
              ) : (
                <CardDescription>还没有运行记录。</CardDescription>
              )}
            </Card>
          </details>
          <div className="flex justify-end">
            <Remove app={app} onRemove={onRemove} />
          </div>
        </>
      )}
    </Page>
  );
}
