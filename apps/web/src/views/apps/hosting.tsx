/** 设置默认值和更换应用执行环境共用选择器。选项来自 Server 的登记表，切换默认值不迁移已有应用。 */
import {
  type ApiBody,
  type AppHosting,
  type AppRuntimeBody,
  type HostedApp,
  appHostingBodySchema,
} from "@minibot/protocol/api";
import { useId, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { backendName, dataLocation } from "./apps.logic.ts";
import { AppDialog, AppForm } from "./form.tsx";

type RuntimeChange = { app: HostedApp; switchRuntime: (body: AppRuntimeBody) => Promise<unknown> };

type Actions = {
  onConfigure: (body: ApiBody<"PATCH /api/apps/hosting">) => Promise<unknown>;
};

function HostingForm({
  settings,
  close,
  mode,
}: {
  settings: AppHosting;
  close: () => void;
  mode: { configure: Actions["onConfigure"] } | RuntimeChange;
}) {
  const id = useId();
  // 打开后即固定成员看到的版本。服务端遇到后台发布或改版时要求重新确认。
  const [initial] = useState(() => ("switchRuntime" in mode ? mode.app : undefined));
  const [backend, setBackend] = useState(initial?.backend ?? settings.defaultBackend);
  const available = settings.backends.some((item) => item.available && item.id === backend);
  const save = async () => {
    if ("switchRuntime" in mode) {
      if (!initial) return;
      return mode.switchRuntime({
        from: initial.backend,
        to: backend,
        activeVersion: initial.activeVersion ?? null,
        previewVersion: initial.previewVersion ?? null,
      });
    }
    const body = { defaultBackend: backend };
    const problem = schemaProblem(appHostingBodySchema, body);
    if (problem) throw new Error(problem);
    return mode.configure(body);
  };
  return (
    <AppForm
      close={close}
      action={initial ? "切换运行环境" : "保存"}
      disabled={!available || initial?.backend === backend}
      onSave={save}
    >
      <div className="grid gap-1.5">
        {initial && (
          <FieldHint>
            数据库、键值和文件继续保存在
            {dataLocation(settings, initial.storageBackend ?? initial.backend)}。
          </FieldHint>
        )}
        <Label htmlFor={id + "-backend"}>
          {"configure" in mode ? "新应用默认使用" : "运行环境"}
        </Label>
        <Select value={backend} onValueChange={setBackend}>
          <SelectTrigger id={id + "-backend"}>
            <SelectValue placeholder="请选择运行环境" />
          </SelectTrigger>
          <SelectContent>
            {settings.backends.map((item) => (
              <SelectItem key={item.id} value={item.id} disabled={!item.available}>
                {item.name}
                {!item.available && "（暂不可用）"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!available ? (
          <FieldHint error>当前环境不可用。选择其他环境，或联系部署者检查配置。</FieldHint>
        ) : initial ? (
          <FieldHint>
            {backend === initial.backend
              ? "请选择要切换到的环境。"
              : "后端代码、请求和已授权的数据会交给" +
                (backend === "local" ? "团队服务器" : backendName(settings, backend)) +
                "处理。切换期间会暂停接收请求。"}
          </FieldHint>
        ) : backend === "cloudflare" ? (
          <FieldHint>应用代码和数据将发送到已配置的 Cloudflare 和 Turso 服务。</FieldHint>
        ) : (
          backend === "local" && (
            <FieldHint>应用在团队服务器上隔离运行，数据保存在服务器本地。</FieldHint>
          )
        )}
        {"configure" in mode && (
          <FieldHint>
            {settings.domain ? (
              <>
                应用域名为 <span className="font-mono wrap-anywhere">*.{settings.domain}</span>。
              </>
            ) : (
              "未配置独立域名，可从本站打开应用。"
            )}
          </FieldHint>
        )}
      </div>
    </AppForm>
  );
}

/** 只有创建者能切换执行位置，操作不会另建或搬迁业务库。 */
export function AppRuntimeDialog({
  settings,
  app,
  switchRuntime,
}: RuntimeChange & { settings: AppHosting }) {
  return (
    <AppDialog
      title="更换运行环境"
      description="正式版和预览版一起切换，访问链接和已保存的数据保持不变。"
      trigger={
        <Button className="max-md:h-10" variant="outline" size="sm">
          更换运行环境
        </Button>
      }
    >
      {(close) => <HostingForm settings={settings} close={close} mode={{ app, switchRuntime }} />}
    </AppDialog>
  );
}

/** 普通成员不需要填云服务凭证或配置域名。 */
export function HostingActions({ settings, onConfigure }: Actions & { settings: AppHosting }) {
  return (
    <AppDialog
      title="应用运行环境"
      description="此设置对团队后续创建的应用生效。已有应用及其数据留在原来的环境中。"
      trigger={
        <Button className="max-md:h-10" variant="outline">
          <Icon name="settings" />
          运行环境
        </Button>
      }
    >
      {(close) => (
        <HostingForm settings={settings} close={close} mode={{ configure: onConfigure }} />
      )}
    </AppDialog>
  );
}
