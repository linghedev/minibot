/** 本次任务可请求的设备。只修改尚未发送的草稿，设备可用性和审批由服务端再次核对。 */
import { MAX_TASK_DEVICES, type TaskDeviceTarget } from "@minibot/protocol/api";
import { Link } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";
import { DEVICE_ACTION } from "#lib/devices/devices.ts";
import {
  type DeviceChoices,
  type taskDevices,
  toggleDevice,
  toggleTaskAction,
} from "#lib/devices/targets.ts";
import { usePaths } from "#lib/paths.ts";
import { cn } from "#lib/utils.ts";

type Options = ReturnType<typeof taskDevices>;
type Selection = {
  selected: TaskDeviceTarget[] | undefined;
  devices: Options | undefined;
  disabled: boolean;
  onSelect: (selected: TaskDeviceTarget[] | undefined) => void;
};

/** 选中范围单独占一行，长设备名不挤占输入空间。连接失效时不保留旧设备名称。 */
export function TaskDeviceSummary({ selected, devices, disabled, onSelect }: Selection) {
  if (!selected) return null;
  const label = selected.length
    ? selected
        .map(({ deviceId, capabilities }) => {
          const device = devices?.find((item) => item.id === deviceId);
          if (!device) return "待核对设备";
          return capabilities.length < device.available.length
            ? `${device.label}（${capabilities.length} 项）`
            : device.label;
        })
        .join("、")
    : "仅工作环境";
  return (
    <div className="mx-2 flex min-w-0 items-center gap-2 rounded-md bg-muted px-2 py-1 text-label-md">
      <span className="shrink-0 text-muted-foreground">本次任务</span>
      <bdi role="status" className="min-w-0 flex-1 truncate" title={label}>
        {label}
      </bdi>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="取消本次设备选择"
        title="取消本次设备选择"
        disabled={disabled}
        onClick={() => onSelect(undefined)}
      >
        <Icon name="close" />
      </Button>
    </div>
  );
}

function DeviceOption({
  device,
  selected,
  onSelect,
}: Pick<Selection, "selected" | "onSelect"> & { device: Options[number] }) {
  const { id, label, reason, available } = device;
  const target = selected?.find((item) => item.deviceId === id);
  const blocked = !target && (!!reason || (selected?.length ?? 0) >= MAX_TASK_DEVICES);
  const removed = target?.capabilities.filter((action) => !available.includes(action)) ?? [];
  return (
    <div className="min-w-0 rounded-md hover:bg-accent">
      <label
        className={cn(
          "flex min-h-9 min-w-0 items-center gap-3 px-3 py-2 text-body-sm pointer-coarse:min-h-10",
          blocked ? "text-muted-foreground" : "cursor-pointer",
        )}
      >
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-brand"
          disabled={blocked}
          checked={!!target}
          onChange={() => onSelect(toggleDevice(selected, device))}
        />
        <span className="min-w-0 flex-1">
          <bdi className="block wrap-anywhere">{label}</bdi>
          {(!target || reason) && (
            <span className="block text-label-sm text-muted-foreground">
              {reason ?? available.map((action) => DEVICE_ACTION[action]).join("、")}
            </span>
          )}
        </span>
      </label>
      {selected && target && !reason && (
        <details className="min-w-0 pr-3 pb-2 pl-10">
          <summary
            className={cn(
              "cursor-pointer text-label-md",
              removed.length ? "text-attention" : "text-muted-foreground",
            )}
          >
            操作范围 ·{" "}
            {removed.length
              ? "有操作已停用"
              : `已选 ${target.capabilities.length} / ${available.length} 项`}
          </summary>
          <fieldset aria-label={`「${label}」的操作范围`} className="mt-1">
            {[...available, ...removed].map((action) => (
              <label
                key={action}
                className="flex min-h-8 cursor-pointer items-center gap-2 text-body-sm pointer-coarse:min-h-10"
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-brand"
                  checked={target.capabilities.includes(action)}
                  onChange={() => onSelect(toggleTaskAction(selected, device, action))}
                />
                {DEVICE_ACTION[action]}
                {removed.includes(action) && (
                  <span className="text-label-sm text-attention">已停用</span>
                )}
              </label>
            ))}
          </fieldset>
        </details>
      )}
    </div>
  );
}

/** 没有可选设备时仍可明确限定在工作环境，并可从这里进入设备页。 */
export function TaskDevicePicker({
  selected,
  devices,
  source,
  disabled,
  onSelect,
}: Selection & { source: DeviceChoices }) {
  const paths = usePaths();
  const full = (selected?.length ?? 0) >= MAX_TASK_DEVICES;
  const remaining =
    selected &&
    devices &&
    selected.filter(({ deviceId }) => devices.some((item) => item.id === deviceId));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="composer"
          variant="attach"
          disabled={disabled}
          aria-label="使用设备"
          title="使用设备"
          className={cn(selected && "bg-brand-container text-brand")}
        >
          <Icon name="machine" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="使用设备"
        side="top"
        sideOffset={10}
        collisionPadding={12}
        className="flex max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1.5rem)] flex-col"
      >
        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain">
          <fieldset disabled={disabled} className="min-w-0">
            <legend className="px-3 py-2 text-title">
              本次任务可请求的设备
              {full && (
                <span className="ml-2 text-label-sm text-muted-foreground">
                  最多 {MAX_TASK_DEVICES} 台
                </span>
              )}
            </legend>
            {["自动选择", "仅工作环境"].map((label, index) => {
              const active = index === 0 ? selected === undefined : selected?.length === 0;
              return (
                <button
                  type="button"
                  key={label}
                  aria-pressed={active}
                  onClick={() => onSelect(index === 0 ? undefined : [])}
                  className="flex min-h-9 w-full cursor-pointer items-center justify-between rounded-md px-3 text-body-sm hover:bg-accent focus-visible:-outline-offset-2 pointer-coarse:min-h-10"
                >
                  {label}
                  {active && <Icon name="check" className="text-brand" />}
                </button>
              );
            })}
            {remaining && selected && remaining.length < selected.length && (
              <Button variant="ghost" size="sm" onClick={() => onSelect(remaining)}>
                移除已失效的设备
              </Button>
            )}
            {remaining?.some((item) => item.capabilities.includes("computer")) && (
              <p className="px-3 pb-1 text-label-sm text-muted-foreground">
                操作电脑需要支持图片输入的模型。
              </p>
            )}
            {remaining?.some((item) => item.capabilities.includes("read")) && (
              <p className="px-3 pb-1 text-label-sm text-muted-foreground">
                文件副本会留在工作区，需要工作环境支持本地文件隔离。
              </p>
            )}
            {remaining?.some((item) => item.capabilities.includes("browser")) && (
              <p className="px-3 pb-1 text-label-sm text-muted-foreground">
                每次发送网页摘录前，需在对应的 Mac 上确认。
              </p>
            )}
            {source.error ? (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 border-t p-3 text-label-md text-destructive"
              >
                <span className="wrap-anywhere">{source.error}</span>
                {source.onRetry && (
                  <Button variant="outline" size="sm" onClick={source.onRetry}>
                    重试
                  </Button>
                )}
              </div>
            ) : !devices ? (
              <p role="status" className="p-3 text-label-md text-muted-foreground">
                正在读取设备…
              </p>
            ) : devices.length === 0 ? (
              <p className="border-t p-3 text-label-md text-muted-foreground">
                还没有可请求的设备。
              </p>
            ) : (
              [true, false].map((mine) => {
                const list = devices.filter((item) => item.mine === mine);
                if (!list.length) return null;
                const title = mine ? "我的设备" : "团队设备";
                return (
                  <section key={title} aria-label={title} className="mt-1 border-t pt-2">
                    <p className="px-3 pb-1 text-label-sm text-muted-foreground">{title}</p>
                    {list.map((device) => (
                      <DeviceOption
                        key={device.id}
                        device={device}
                        selected={selected}
                        onSelect={onSelect}
                      />
                    ))}
                  </section>
                );
              })
            )}
          </fieldset>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t py-1 pl-3 text-label-sm text-muted-foreground">
          <span>操作仍需所有者授权</span>
          <Button asChild variant="ghost" size="sm">
            <Link to={paths.devices}>
              管理设备
              <Icon name="chevron-right" />
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
