/**
 * 团队配置。时区和加入密钥跟着服务器更新，文件占用单独加载。密钥更换后要重新遮住。
 */
import { CopyField } from "#components/copy-field.tsx";
import { TimezonePicker } from "#components/timezone-picker.tsx";
import { Card } from "#components/ui/card.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { formatFileSize } from "#lib/files/files.ts";
import { useAction } from "#lib/use-action.ts";
import { JoinKeyRotate } from "./account.tsx";

/** 时区列表包含当前值。来自环境变量的加入密钥不能在网页上更换。 */
export type TeamSettings = {
  timezone: string;
  timezones: readonly string[];
  commonTimezones: readonly string[];
  joinKey: string;
  joinKeyFromEnv: boolean;
  fileBytes?: number | undefined;
};

/** 时区选中就保存，更换加入密钥要先确认。失败原因保留在对应操作旁边。 */
export function TeamFields({
  timezone,
  timezones,
  commonTimezones,
  joinKey,
  joinKeyFromEnv,
  fileBytes,
  onTimezone,
  onRotateJoinKey,
}: TeamSettings & {
  onTimezone: (timezone: string) => Promise<unknown> | void;
  onRotateJoinKey: () => Promise<unknown> | void;
}) {
  const setTimezone = useAction(onTimezone);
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
          {setTimezone.error && <FieldHint error>没有改成：{setTimezone.error}</FieldHint>}
        </Card>
      </section>
      <section className="space-y-3">
        <h2 className="px-3 text-headline-md">机器</h2>
        <Card>
          <h3 className="text-label-lg">加入密钥</h3>
          <CopyField key={joinKey} value={joinKey} secret />
          <JoinKeyRotate fromEnv={joinKeyFromEnv} onRotate={onRotateJoinKey} />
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
