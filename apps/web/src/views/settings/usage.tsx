/**
 * 设置与 Bot 详情共用的用量卡片。先看总量，展开一行可核对四类 token。
 * 接话判断单列，避免把选人时的用量归给被选中的 Bot。
 */
import {
  type UsageQuery,
  type UsageReminder,
  type UsageReport,
  type UsageTotals,
  usageReminderSchema,
} from "@minibot/protocol/api";
import { useId, useState } from "react";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import { reminderText, tokenCount, usageCost, usageCounts, usageNumber } from "./usage.logic.ts";

type Period = UsageQuery["period"];
type Dimension = "bots" | "models" | "routines";
type SaveReminder = (body: UsageReminder) => Promise<unknown> | void;
const periods = { today: "今天", week: "本周", month: "本月" };
const dimensions = { bots: "Bot", models: "模型", routines: "例行任务" };
const categories = { input: "输入", output: "输出", cacheRead: "缓存读取", cacheWrite: "缓存写入" };

function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Partial<Record<T, string>>;
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex gap-0.5 rounded-full bg-muted p-0.75"
    >
      {(Object.keys(options) as T[]).map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cn(
            "h-7 cursor-pointer rounded-full px-3 text-label-md font-medium text-muted-foreground max-md:h-10",
            value === key && "bg-card text-foreground ring-1 ring-border",
          )}
        >
          {options[key]}
        </button>
      ))}
    </div>
  );
}

function Tokens({ row }: { row: UsageTotals }) {
  return (
    <dl className="grid grid-cols-2 gap-3 @lg:grid-cols-4">
      {(Object.keys(categories) as (keyof typeof categories)[]).map((key) => (
        <div key={key}>
          <dt className="text-label-sm text-muted-foreground">{categories[key]}</dt>
          <dd className="mt-1 font-mono text-mono-md wrap-anywhere tabular-nums">
            {usageNumber(row[key])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function UsageRow({
  row,
  name,
  botId,
  model,
  reminder,
  counts = usageCounts(row),
}: {
  row: UsageTotals;
  name: string;
  botId?: string | undefined;
  model?: boolean;
  reminder?: string | undefined;
  counts?: string;
}) {
  return (
    <details className="group/usage border-t">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-3 text-body-sm">
        {botId && <BotAvatar id={botId} size={20} />}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className={cn("wrap-anywhere", model ? "font-mono text-mono-md" : "text-title")}>
              {name}
            </span>
            <span className="font-mono text-mono-md tabular-nums">
              {usageNumber(tokenCount(row))} token
            </span>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-label-sm text-muted-foreground">
            <span>{counts}</span>
            <span className="tabular-nums">{usageCost(row)}</span>
          </div>
          {reminder && <p className="text-label-sm text-attention">{reminder}</p>}
        </div>
        <Icon
          name="chevron-right"
          className="shrink-0 text-muted-foreground group-open/usage:rotate-90"
        />
      </summary>
      <div className="pb-3">
        <Tokens row={row} />
      </div>
    </details>
  );
}

function MonthlyReminder({
  botId,
  value,
  reached,
  onSave,
}: {
  botId: string;
  value: number | undefined;
  reached: boolean;
  onSave: SaveReminder;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const save = useAction(onSave);
  const body = { botId, monthlyTokens: Number(draft) };
  const problem = draft === undefined ? undefined : schemaProblem(usageReminderSchema, body);
  function submit(input: UsageReminder) {
    void save.run(input).then((ok) => {
      if (ok) setDraft(undefined);
    });
  }
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-title">每月用量提醒</h4>
        {draft === undefined && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              save.reset();
              setDraft(value?.toString() ?? "");
            }}
          >
            {value === undefined ? "设置提醒" : "修改提醒"}
          </Button>
        )}
      </div>
      {draft === undefined ? (
        value !== undefined &&
        !reached && (
          <FieldHint>本月达到 {usageNumber(value)} token 时会在今日简报中提醒。</FieldHint>
        )
      ) : (
        <form
          noValidate
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!problem && !save.pending) submit(body);
          }}
        >
          <Label htmlFor={id}>这个 Bot 每月用到多少 token 时提醒团队</Label>
          <Input
            id={id}
            type="number"
            inputMode="numeric"
            value={draft}
            disabled={save.pending}
            aria-invalid={Boolean(draft && problem)}
            onChange={(event) => {
              setDraft(event.target.value);
              save.reset();
            }}
          />
          {draft && problem ? (
            <FieldHint error>{problem}</FieldHint>
          ) : (
            <FieldHint>在今日简报和用量里提示，任务照常执行。</FieldHint>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {value !== undefined && (
              <Button
                variant="ghost"
                size="sm"
                disabled={save.pending}
                onClick={() => submit({ botId, monthlyTokens: null })}
              >
                关闭提醒
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={save.pending}
              onClick={() => {
                setDraft(undefined);
                save.reset();
              }}
            >
              取消
            </Button>
            <Button size="sm" type="submit" disabled={!!problem || save.pending}>
              {save.pending ? "正在保存" : "保存"}
            </Button>
          </div>
        </form>
      )}
      {save.error && (
        <FieldHint role="alert" error>
          没有保存，{save.error}
        </FieldHint>
      )}
      {save.done && (
        <FieldHint role="status">{value === undefined ? "已关闭提醒" : "已保存"}</FieldHint>
      )}
    </div>
  );
}

function Breakdown({
  report,
  botId,
  dimension,
  onDimension,
  onReminder,
}: {
  report: UsageReport;
  botId: string | undefined;
  dimension: Dimension;
  onDimension: (dimension: Dimension) => void;
  onReminder: SaveReminder;
}) {
  const { total, selection, timezone, period, reminders } = report;
  const thresholds = new Map(reminders.map((r) => [r.botId, r.monthlyTokens]));
  const monthly = botId ? thresholds.get(botId) : undefined;
  const notice = reminderText(total, monthly);
  return (
    <>
      <p className="text-label-sm wrap-anywhere text-muted-foreground">
        团队时区 {timezone}
        {period === "week" && " · 周一开始"}。按任务开始时间统计，结束后更新 token。
      </p>
      {total.runs || total.selections ? (
        <>
          <div className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="font-mono text-headline-md tabular-nums">
                {usageNumber(tokenCount(total))} token
              </span>
              <span className="text-label-md tabular-nums">{usageCost(total)}</span>
            </div>
            <p className="text-label-md text-muted-foreground">{usageCounts(total)}</p>
            {notice && (
              <p role="status" className="text-label-md text-attention">
                {notice}
              </p>
            )}
          </div>
          <Tokens row={total} />
          {selection.selections > 0 && (
            <UsageRow
              row={selection}
              name="自动接话判断"
              counts={`${usageNumber(selection.selections)} 次 · 已计入合计`}
            />
          )}
          <div className="space-y-3">
            <Choices<Dimension>
              label="用量分组"
              options={botId ? { models: "模型", routines: "例行任务" } : dimensions}
              value={dimension}
              onChange={onDimension}
            />
            <div>
              {report[dimension].map((row) => (
                <UsageRow
                  key={`${dimension}:${row.id ?? ""}`}
                  name={row.name}
                  row={row}
                  model={dimension === "models"}
                  botId={dimension === "bots" ? row.id : undefined}
                  reminder={
                    dimension === "bots" && row.id
                      ? reminderText(row, thresholds.get(row.id))
                      : undefined
                  }
                />
              ))}
              {!report[dimension].length && (
                <p className="text-body-sm text-muted-foreground">
                  {dimension === "bots"
                    ? "这段时间没有 Bot 执行任务。"
                    : "这段时间没有执行例行任务。"}
                </p>
              )}
            </div>
          </div>
          <FieldHint>
            费用按 pi 模型目录当前基础单价估算，以提供方实际收费为准。
            {total.uncovered > 0 && "未覆盖的记录缺少模型、单价或用量。"}
          </FieldHint>
        </>
      ) : (
        <p role="status" className="text-body-sm text-muted-foreground">
          这段时间还没有模型用量。
        </p>
      )}
      {botId && period === "month" && (
        <MonthlyReminder botId={botId} value={monthly} reached={!!notice} onSave={onReminder} />
      )}
    </>
  );
}

/** 收起时周期为 undefined。展开默认看本月，切换周期由页面发起查询。 */
export function UsageView({
  botId,
  period,
  onPeriod,
  report,
  error,
  refreshing,
  onRefresh,
  onReminder,
}: {
  botId: string | undefined;
  period: Period | undefined;
  onPeriod: (period: Period | undefined) => void;
  report: UsageReport | undefined;
  error?: string | undefined;
  refreshing?: boolean;
  onRefresh: () => void;
  onReminder: SaveReminder;
}) {
  const open = period !== undefined;
  const [dimension, setDimension] = useState<Dimension>(botId ? "models" : "bots");
  return (
    <Card id={botId ? "usage" : undefined} className="@container gap-0 p-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onPeriod(open ? undefined : "month")}
        className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl px-4 py-3 text-label-lg hover:bg-accent"
      >
        {botId ? "模型用量" : "团队模型用量"}
        <Icon name={open ? "chevron-down" : "chevron-right"} className="text-muted-foreground" />
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Choices<Period>
              label="统计周期"
              options={periods}
              value={period}
              onChange={onPeriod}
            />
            <Button size="sm" variant="ghost" disabled={refreshing} onClick={onRefresh}>
              {error ? "重试" : refreshing ? "正在刷新" : "刷新"}
            </Button>
          </div>
          {error && (
            <FieldHint role="alert" error>
              没有取到最新用量，{error}
            </FieldHint>
          )}
          {report ? (
            <Breakdown
              report={report}
              botId={botId}
              dimension={dimension}
              onDimension={setDimension}
              onReminder={onReminder}
            />
          ) : (
            !error && (
              <p role="status" className="text-body-sm text-muted-foreground">
                正在读取用量
              </p>
            )
          )}
        </div>
      )}
    </Card>
  );
}
