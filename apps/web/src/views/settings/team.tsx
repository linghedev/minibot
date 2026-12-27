/**
 * 团队配置。时区跟着服务器更新，文件占用单独加载，设备管理链接沿用当前页面前缀。
 */
import { Link } from "react-router";
import { Button } from "#components/ui/button.tsx";
import { usePaths } from "#lib/paths.ts";
import { TimezonePicker } from "#components/timezone-picker.tsx";
import { Card } from "#components/ui/card.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { formatFileSize } from "#lib/files/files.ts";
import { useAction } from "#lib/use-action.ts";

/** 时区列表包含当前值，文件占用可单独加载。 */
export type TeamSettings = {
  timezone: string;
  timezones: readonly string[];
  commonTimezones: readonly string[];
  fileBytes?: number | undefined;
};

/** 时区选中就保存，失败原因保留在时区操作旁边。 */
export function TeamFields({
  timezone,
  timezones,
  commonTimezones,
  fileBytes,
  onTimezone,
}: TeamSettings & {
  onTimezone: (timezone: string) => Promise<unknown> | void;
}) {
  const setTimezone = useAction(onTimezone);
  const paths = usePaths();
  return (
    <>
      <section className="space-y-3">
        <h2 className="px-3 text-headline-md">例行任务</h2>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="text-label-lg" htmlFor="timezone">
              默认时区
            </label>
            <TimezonePicker
              id="timezone"
              className="sm:w-72"
              value={timezone}
              timezones={timezones}
              common={commonTimezones}
              disabled={setTimezone.pending}
              onChange={(tz) => void setTimezone.run(tz)}
            />
          </div>
          <FieldHint>跟随团队时区的周期任务会按新时区执行，原有设备授权需要重新授予。</FieldHint>
          {setTimezone.error && <FieldHint error>没有改成：{setTimezone.error}</FieldHint>}
        </Card>
      </section>
      <section className="space-y-3">
        <h2 className="px-3 text-headline-md">设备</h2>
        <Card className="items-start">
          <Button variant="outline" asChild>
            <Link to={paths.devices}>管理设备</Link>
          </Button>
        </Card>
      </section>
      {fileBytes !== undefined && (
        <section className="space-y-3">
          <h2 className="px-3 text-headline-md">存储</h2>
          <Card className="flex-row items-center justify-between">
            <h3 className="text-label-lg">文件占用</h3>
            <span className="text-body-sm text-muted-foreground">{formatFileSize(fileBytes)}</span>
          </Card>
        </section>
      )}
    </>
  );
}
