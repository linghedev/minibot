/** 设备列表按归属分组，所有者才有管理入口。配对码只由打开的配对弹窗持有。 */
import type { Device, DevicePairing } from "@minibot/protocol/api";
import { type ReactNode, useState } from "react";
import { CopyField } from "#components/copy-field.tsx";
import { DeviceRequestCard } from "#components/devices/request-card.tsx";
import { useDeviceApprovals } from "#components/devices/requests.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Loading, Page } from "#components/layout/layout.tsx";
import { OnlineBadge } from "#components/status.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { pairingCommand } from "#lib/devices/devices.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";

type Source<T> = { data?: T | undefined; error?: string | undefined; onRetry: () => void };

function PairingSteps({
  pairing,
  retry,
  extra,
}: {
  pairing: DevicePairing;
  retry: () => void;
  extra: ReactNode;
}) {
  const now = useNow(true);
  if (now >= pairing.expiresAt)
    return (
      <>
        <FieldHint>配对码已过期。</FieldHint>
        <Button className="justify-self-start" onClick={retry}>
          重新生成
        </Button>
      </>
    );
  return (
    <>
      <ol className="grid min-w-0 list-decimal gap-2 pl-5 text-body-sm">
        <li>
          在 Mac 上用非 root 账号创建权限为 0700 的专用目录，把命令中的示例路径换成它的绝对路径。
        </li>
      </ol>
      <CopyField multiline wrap value={pairingCommand(pairing.serverUrl)} label="复制命令" />
      <ol start={2} className="grid min-w-0 list-decimal gap-2 pl-5 text-body-sm">
        <li>
          在终端提示时输入下方配对码。核对团队和设备所有者后，输入{" "}
          <code className="text-mono-md">yes</code>。
        </li>
      </ol>
      <div className="grid min-w-0 gap-1.5">
        <p className="text-label-md text-muted-foreground">
          一次性配对码 · {formatTime(pairing.expiresAt, now)} 前有效
        </p>
        <CopyField key={pairing.code} wrap secret value={pairing.code} label="复制配对码" />
      </div>
      {extra}
    </>
  );
}

function PairingDialog({
  onPair,
  renderPairingExtra,
}: {
  onPair: () => Promise<DevicePairing>;
  renderPairingExtra?: ((finish: () => void) => ReactNode) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [pairing, setPairing] = useState<DevicePairing>();
  const act = useAction(async () => {
    setPairing(undefined);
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
            目前支持在 macOS 上运行设备操作。配对码只在目标设备的终端输入。
          </DialogDescription>
        </DialogHeader>
        {pairing ? (
          <PairingSteps
            pairing={pairing}
            retry={() => void act.run()}
            extra={renderPairingExtra?.(() => onOpenChange(false))}
          />
        ) : (
          <Button
            className="justify-self-start"
            disabled={act.pending}
            onClick={() => void act.run()}
          >
            {act.pending ? "正在生成" : "生成配对码"}
          </Button>
        )}
        {act.error && <FieldHint error>没有生成配对码：{act.error}</FieldHint>}
      </DialogContent>
    </Dialog>
  );
}

/** 局部加载失败保留其他分组，重试按钮在对应分组。 */
export function DeviceReadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <FieldHint error>{error}</FieldHint>
      <Button size="sm" variant="outline" onClick={onRetry}>
        重试
      </Button>
    </div>
  );
}

function DeviceList({
  title,
  devices,
  empty,
  selectedId,
  onSelect,
}: {
  title: string;
  devices: readonly Device[];
  empty: string;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="min-w-0 space-y-2">
      <h2 className="text-headline-md">{title}</h2>
      <Card className="gap-0 p-0">
        {devices.length === 0 ? (
          <p className="p-4 text-body-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="divide-y">
            {devices.map((device) => (
              <li key={device.id} className="flex min-w-0 flex-wrap items-center gap-2 px-4 py-3">
                <Icon name="machine" className="shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 basis-28">
                  <p className="text-title wrap-anywhere">{device.name}</p>
                  <p className="text-label-sm wrap-anywhere text-muted-foreground">
                    {device.os === "darwin" ? "macOS" : device.os}
                    {device.owner && (device.shared ? " · 团队共享" : " · 仅自己")}
                  </p>
                </div>
                <OnlineBadge online={device.online} />
                {device.paused && <Badge>已暂停</Badge>}
                {device.owner ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-expanded={selectedId === device.id}
                    aria-label={`${selectedId === device.id ? "收起" : "管理"}「${device.name}」`}
                    onClick={() => onSelect(device.id)}
                  >
                    {selectedId === device.id ? "收起" : "管理"}
                  </Button>
                ) : (
                  <span className="text-label-sm text-muted-foreground">由所有者管理</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}

/** 管理内容由外层作为子树传入，只在选中本人设备时挂载。 */
export function DevicesView({
  source,
  onPair,
  renderManagement,
  renderPairingExtra,
}: {
  source: Source<readonly Device[]>;
  onPair: () => Promise<DevicePairing>;
  renderManagement: (
    device: Device & { owner: NonNullable<Device["owner"]> },
    close: () => void,
  ) => ReactNode;
  renderPairingExtra?: ((finish: () => void) => ReactNode) | undefined;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const approvals = useDeviceApprovals();
  const devices = source.error ? undefined : source.data;
  const selected = devices?.find((device) => device.id === selectedId);
  const onSelect = (id: string) => setSelectedId(selectedId === id ? undefined : id);

  return (
    <Page
      title="设备"
      actions={<PairingDialog onPair={onPair} renderPairingExtra={renderPairingExtra} />}
    >
      <section className="min-w-0 space-y-2" aria-label="待我确认">
        <h2 className="text-headline-md">待我确认</h2>
        {approvals?.error ? (
          <Card>
            <DeviceReadError error={approvals.error} onRetry={approvals.onRetry} />
          </Card>
        ) : !approvals?.requests ? (
          <Loading label="正在读取待确认请求" />
        ) : approvals.requests.length > 0 ? (
          <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
            {approvals.requests.map((request) => (
              <DeviceRequestCard
                key={request.version}
                request={request}
                onDecide={approvals.onDecide}
              />
            ))}
          </div>
        ) : (
          <p className="text-body-sm text-muted-foreground">没有待确认的请求。</p>
        )}
      </section>
      {devices ? (
        <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <div className="min-w-0 space-y-6">
            <DeviceList
              title="我的设备"
              empty="还没有接入设备。"
              devices={devices.filter((device) => device.owner)}
              selectedId={selectedId}
              onSelect={onSelect}
            />
            {selected?.owner && (
              <div key={selected.id}>
                {renderManagement({ ...selected, owner: selected.owner }, () =>
                  setSelectedId(undefined),
                )}
              </div>
            )}
          </div>
          <DeviceList
            title="团队设备"
            empty="团队成员还没有共享设备。"
            devices={devices.filter((device) => !device.owner && device.shared)}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        </div>
      ) : source.error ? (
        <Card>
          <DeviceReadError error={source.error} onRetry={source.onRetry} />
        </Card>
      ) : (
        <Loading label="正在读取设备" />
      )}
    </Page>
  );
}
