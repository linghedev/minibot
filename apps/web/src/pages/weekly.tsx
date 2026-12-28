/** 由地址区分历史和正式周报，草稿确认后跳转到可分享的正文。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { weeklyQueries, useWeeklyActions } from "#lib/weekly/queries.ts";
import { WeeklyView, ReportView } from "#views/weekly.tsx";

function History() {
  const history = useQuery(weeklyQueries.history());
  const settings = useQuery(settingsQueries.settings());
  const { generate, save } = useWeeklyActions();
  const navigate = useNavigate();
  const paths = usePaths();
  if (!history.data || !settings.data) {
    const failed = history.isError ? history : settings;
    return failed.isError ? (
      <LoadError
        what="周报"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <WeeklyView
      timezone={settings.data.timezone}
      history={history.data}
      generate={generate}
      save={async (draft) => {
        const report = await save(draft);
        void navigate(paths.report(report.id));
      }}
    />
  );
}

function Report({ id }: { id: string }) {
  const report = useQuery(weeklyQueries.report(id));
  if (!report.data)
    return report.isError ? (
      <LoadError
        what="周报"
        error={errorText(report.error)}
        onRetry={() => void report.refetch()}
      />
    ) : (
      <Loading />
    );
  return <ReportView report={report.data} />;
}

/** 登录后可以直接访问任意一份正式周报。 */
export function WeeklyPage() {
  const { reportId } = useParams();
  return reportId ? <Report id={reportId} /> : <History />;
}
