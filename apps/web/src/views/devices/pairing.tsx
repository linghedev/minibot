/** 在指定 Mac 上接入桌面端，或在终端授权选择的操作。配对码只留在打开的弹窗里。 */
import type { DeviceCapability } from "@minibot/protocol";
import type { DevicePairing } from "@minibot/protocol/api";
import { type ReactNode, useId, useState } from "react";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint, Label, Textarea } from "#components/ui/input.tsx";
import {
  DEVICE_ACTION,
  DEVICE_BROWSER_LIMITS,
  pairingCommand,
  type PairingPolicy,
} from "#lib/devices/devices.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";

function ComputerSetup() {
  return (
    <details className="min-w-0 text-body-sm">
      <summary className="cursor-pointer text-label-md">首次使用，安装电脑操作组件</summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <FieldHint>
          请在搭载 Apple 芯片的 Mac 上执行，完整功能需要 macOS 14.2
          或更高版本。已安装并启用的设备可直接自检。
        </FieldHint>
        <CopyField
          multiline
          wrap
          value={
            "minibot runner components install computer &&\nminibot runner components enable computer"
          }
          label="复制安装命令"
        />
        <FieldHint>核对系统提示，只给 Minibot Computer Use 授予辅助功能和屏幕录制权限。</FieldHint>
        <CopyField
          wrap
          value="minibot runner components permissions computer"
          label="复制授权命令"
        />
        <FieldHint>完成授权后再运行自检。自检通过后生成配对码。</FieldHint>
        <CopyField wrap value="minibot runner components doctor computer" label="复制自检命令" />
      </div>
    </details>
  );
}

function ComponentSetup({ kind }: { kind: "browser" | "office" }) {
  return (
    <details className="min-w-0 text-body-sm">
      <summary className="cursor-pointer text-label-md">
        {kind === "browser" ? "配置专用浏览器" : "安装 Office 组件"}
      </summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <FieldHint>
          {kind === "browser"
            ? "需要 Python 3.11 或更高版本。"
            : "需要带 venv 和 pip 的 Python 3，建议使用 3.11 或 3.12。"}
          已启用组件时可跳过安装。
        </FieldHint>
        {kind === "browser" && (
          <>
            <FieldHint>
              把示例路径换成本机 Chrome 或 Chromium 的可执行文件路径，在接入设备的终端中运行。
            </FieldHint>
            <CopyField
              wrap
              value={
                'export MINIBOT_BROWSER_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"'
              }
              label="复制浏览器配置"
            />
          </>
        )}
        <CopyField
          multiline
          wrap
          value={`minibot runner components install ${kind} --python "$(command -v python3)" &&\nminibot runner components enable ${kind}`}
          label="复制安装命令"
        />
      </div>
    </details>
  );
}

const actions: DeviceCapability[] = [
  "read",
  "disk",
  "browser",
  "computer",
  "office",
  "git",
  "create",
  "update",
  "delete",
  "command",
];

function PairingSteps({
  pairing,
  retry,
  pending,
  extra,
}: {
  pairing: DevicePairing | undefined;
  retry: () => void;
  pending: boolean;
  extra: (policy: PairingPolicy) => ReactNode;
}) {
  const id = useId();
  const [scope, setScope] = useState<DeviceCapability[]>(["read", "disk"]);
  const [bundleIds, setBundleIds] = useState("");
  const [sites, setSites] = useState("");
  const now = useNow(!!pairing);
  const active = pairing && now < pairing.expiresAt ? pairing : undefined;
  const { command, error, field, policy } = pairingCommand(
    active?.serverUrl,
    scope,
    bundleIds,
    sites,
  );
  const invalidApps = field === "apps" && bundleIds.length > 0;
  const invalidSites = field === "sites" && sites.length > 0;
  return (
    <>
      <fieldset disabled={pending} className="min-w-0">
        <legend className="mb-2 text-label-md text-muted-foreground">本机允许请求的操作</legend>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-3 gap-y-2 text-body-sm">
          {actions.map((action) => (
            <label
              key={action}
              className="flex min-w-0 cursor-pointer items-center gap-2 pointer-coarse:min-h-9"
            >
              <input
                type="checkbox"
                checked={scope.includes(action)}
                onChange={(e) =>
                  setScope(
                    e.target.checked ? [...scope, action] : scope.filter((item) => item !== action),
                  )
                }
                className="size-4 shrink-0 accent-brand"
              />
              {action === "computer" ? "操作 Mac 应用" : DEVICE_ACTION[action]}
            </label>
          ))}
        </div>
        {field === "scope" && (
          <FieldHint className="mt-2" error>
            {error}
          </FieldHint>
        )}
      </fieldset>
      {scope.includes("git") && (
        <FieldHint>查看 Git 仓库需要本机安装 Xcode 命令行工具或 Xcode。</FieldHint>
      )}
      {scope.includes("office") && <ComponentSetup kind="office" />}
      {scope.includes("browser") && (
        <div className="grid min-w-0 gap-2">
          <ComponentSetup kind="browser" />
          <Label htmlFor={id + "-sites"}>允许读取的网站</Label>
          <Textarea
            id={id + "-sites"}
            value={sites}
            placeholder="https://example.org"
            onChange={(event) => setSites(event.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalidSites}
            aria-describedby={id + "-sites-hint"}
            className="font-mono"
          />
          <FieldHint id={id + "-sites-hint"} error={invalidSites}>
            {invalidSites ? error : "每行一个 HTTPS 公网站点，最多 16 个，不含路径。"}
          </FieldHint>
          <FieldHint>{DEVICE_BROWSER_LIMITS}</FieldHint>
          <FieldHint>
            仅限你与 Bot
            单聊。请保持本机交互终端开启，每次回传网页摘录前都要在终端核对并确认。需要登录时，在配对后打开设备管理。
          </FieldHint>
        </div>
      )}
      {scope.includes("computer") && (
        <div className="grid min-w-0 gap-2">
          <ComputerSetup />
          <Label htmlFor={id + "-apps"}>允许操作的应用 Bundle ID</Label>
          <Textarea
            id={id + "-apps"}
            value={bundleIds}
            placeholder="com.apple.TextEdit"
            onChange={(event) => setBundleIds(event.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalidApps}
            aria-describedby={id + "-apps-hint"}
            className="font-mono"
          />
          <FieldHint id={id + "-apps-hint"} error={invalidApps}>
            {invalidApps ? error : "填写 1 至 5 个不同的 Bundle ID，每行一个。"}
          </FieldHint>
          <FieldHint>
            操作电脑需要支持图片输入的模型。每一步都须由你先在网页批准，再在这台 Mac 的弹窗里确认。
          </FieldHint>
        </div>
      )}
      {!active && (
        <>
          {pairing && <FieldHint role="status">配对码已过期。</FieldHint>}
          <Button className="justify-self-end" disabled={pending || !!error} onClick={retry}>
            {pending ? "正在生成" : pairing ? "重新生成" : "生成配对码"}
          </Button>
        </>
      )}
      {active && command && (
        <>
          <ol className="grid min-w-0 list-decimal gap-2 pl-5 text-body-sm">
            <li>
              在 Mac 上用非 root 账号创建权限为 0700
              的专用目录。把示例路径和设备名换成实际的绝对路径和名称。
            </li>
          </ol>
          <CopyField key={command} multiline wrap value={command} label="复制命令" />
          <ol start={2} className="grid min-w-0 list-decimal gap-2 pl-5 text-body-sm">
            <li>
              在终端提示时输入下方配对码。核对团队和设备所有者后，输入{" "}
              <code className="text-mono-md">yes</code>。
            </li>
          </ol>
          <div className="grid min-w-0 gap-1.5">
            <p className="text-label-md text-muted-foreground">
              一次性配对码 · {formatTime(active.expiresAt, now)} 前有效
            </p>
            <CopyField key={active.code} wrap secret value={active.code} label="复制配对码" />
          </div>
          {extra(policy)}
        </>
      )}
    </>
  );
}

/** 打开后先提供桌面端的菜单路径，只有选择终端接入才会申请一次性配对码。 */
export function PairingDialog({
  onPair,
  renderPairingExtra,
}: {
  onPair: () => Promise<DevicePairing>;
  renderPairingExtra?: ((finish: () => void, policy: PairingPolicy) => ReactNode) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [pairing, setPairing] = useState<DevicePairing>();
  const act = useAction(async () => {
    setPairing(await onPair());
  });
  const onOpenChange = (next: boolean) => {
    if (!next && act.pending) return;
    setPairing(undefined);
    act.reset();
    setOpen(next);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>
          <Icon name="plus" />
          接入设备
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>接入设备</DialogTitle>
          <DialogDescription>
            在目标 Mac 上登录 minibot 桌面端，从菜单栏选择
            <span className="inline-block">「设备 → 接入这台 Mac…」。</span>
          </DialogDescription>
        </DialogHeader>
        <details className="min-w-0 border-t pt-4">
          <summary className="cursor-pointer text-title">使用终端接入</summary>
          <div className="mt-4 grid min-w-0 gap-4">
            <PairingSteps
              pairing={pairing}
              retry={() => void act.run()}
              pending={act.pending}
              extra={(policy) => renderPairingExtra?.(() => onOpenChange(false), policy)}
            />
            {act.error && <FieldHint error>没有生成配对码：{act.error}</FieldHint>}
          </div>
        </details>
      </DialogContent>
    </Dialog>
  );
}
