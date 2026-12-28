/** 管理页在登录外框内复用 Bot 的对话草稿。填写页独立加载，不请求工作台数据。 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { useChatEntry } from "#components/chat/session.tsx";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { intakeQueries, useIntakeActions } from "#lib/intake/queries.ts";
import { FormsView } from "#views/intake/forms.tsx";
import { FillView } from "#views/intake/fill.tsx";
import { ResultsView } from "#views/intake/results.tsx";
import { intakeDraft } from "#views/intake/results.logic.ts";

function Pending({ query }: { query: UseQueryResult }) {
  return query.isError ? (
    <LoadError what="表单" error={errorText(query.error)} onRetry={() => void query.refetch()} />
  ) : (
    <Loading />
  );
}
/** 发布后进入结果页复制链接。 */
export function FormsPage() {
  const query = useQuery(intakeQueries.list());
  const actions = useIntakeActions();
  const paths = usePaths();
  const navigate = useNavigate();
  return query.data ? (
    <FormsView
      forms={query.data}
      publish={async (body) => {
        const form = await actions.publish(body);
        await navigate(paths.results(form.id));
      }}
    />
  ) : (
    <Pending query={query} />
  );
}
/** 通过匿名链接直接填写。 */
export function FillPage() {
  const id = useParams().id!;
  const query = useQuery(intakeQueries.fill(id));
  const actions = useIntakeActions();
  return query.data ? (
    <FillView key={id} form={query.data} submit={(answers) => actions.submit(id, answers)} />
  ) : (
    <Pending query={query} />
  );
}
/** 生成草稿时暂存原先的内容，取消操作后可恢复。 */
export function ResultsPage() {
  const id = useParams().id!;
  const query = useQuery(intakeQueries.results(id));
  const actions = useIntakeActions();
  const paths = usePaths();
  const navigate = useNavigate();
  const { bots, get, upload } = useChatEntry();
  const form = query.data;
  if (!form) return <Pending query={query} />;
  return (
    <ResultsView
      key={id}
      form={form}
      bots={bots ?? []}
      close={() => actions.close(id)}
      prepare={(bot, goal) => {
        const { text, attachment } = intakeDraft(form, goal);
        const { draft } = get(bot.chatId);
        if (
          !draft.prepare(
            "整理表单回答",
            text,
            undefined,
            "请核对表单回答，发送后团队成员都能在对话中查看。",
          )
        )
          throw new Error("当前对话正在发送消息，请稍后再试");
        if (attachment)
          draft.attach(
            [new File([attachment], "表单回答.json", { type: "application/json" })],
            upload,
          );
        void navigate(paths.bot(bot.id));
      }}
    />
  );
}
