/** 设备列表按归属分组，只有所有者可以查看和调整本机授权。 */
import type { Device, DevicePairing } from "@minibot/protocol/api";
import { type ComponentProps, type ReactNode, useState } from "react";
import { DeviceRequestCard } from "#components/devices/request-card.tsx";
import { useDeviceApprovals } from "#components/devices/requests.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Loading, Page } from "#components/layout/layout.tsx";
import { OnlineBadge } from "#components/status.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { DEVICE_ACTION } from "#lib/devices/devices.ts";
import { PairingDialog } from "./pairing.tsx";

type Source<T> = { data?: T | undefined; error?: string | undefined; onRetry: () => void };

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
                  {device.online && !device.paused && device.available && (
                    <p className="mt-1 text-label-sm wrap-anywhere text-muted-foreground">
                      {device.available.length
                        ? device.available.map((action) => DEVICE_ACTION[action]).join("、")
                        : "暂无可用操作"}
                    </p>
                  )}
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
  renderPairingExtra?: ComponentProps<typeof PairingDialog>["renderPairingExtra"];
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
              empty="接入自己的 Mac 后，可以在对话里选择它，让 Bot 请求读取文件、网页或操作应用。"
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
