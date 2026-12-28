/** 团队日历复用成员、Bot 与例行任务缓存，并读取独立的手工记录。 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { calendarQuery, useSaveCalendar } from "#lib/calendar/queries.ts";
import { routineQueries } from "#lib/routines/queries.ts";
import { errorText } from "#lib/errors.ts";
import { CalendarView } from "#views/calendar.tsx";

/** 已登录成员可以查看和更新团队事项。 */
export function CalendarPage() {
  const bots = useQuery(botQueries.list());
  const members = useQuery(accountQueries.members());
  const records = useQuery(calendarQuery);
  const save = useSaveCalendar();
  const routines = useQueries({ queries: (bots.data ?? []).map((b) => routineQueries.list(b.id)) });
  const failed = [bots, members, records, ...routines].find((q) => q.isError && !q.data);
  if (failed)
    return (
      <LoadError
        what="日历"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!bots.data || !members.data || !records.data || routines.some((q) => !q.data))
    return <Loading />;
  return (
    <CalendarView
      bots={bots.data}
      members={members.data}
      records={records.data}
      routines={routines.flatMap((q) => q.data ?? [])}
      onSave={save.mutateAsync}
    />
  );
}
