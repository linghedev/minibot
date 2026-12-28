/** 从侧栏浏览团队技能，或接收消息菜单传来的草稿。请求落库后跳转到 Bot 对话。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { botQueries } from "#lib/bots/queries.ts";
import { teamSkillQueries } from "#lib/team-skills/queries.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { SkillLibraryView } from "#views/team-skills.tsx";

/** 保存成功后重取列表，让新建技能可以立即运行。 */
export function TeamSkillsPage() {
  const skills = useQuery(teamSkillQueries.list());
  const bots = useQuery(botQueries.list());
  const navigate = useNavigate();
  const paths = usePaths();
  if (!skills.data || !bots.data) {
    const failed = [skills, bots].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="技能库"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <SkillLibraryView
      skills={skills.data}
      bots={bots.data}
      onSave={async (body, id) => {
        const saved = await teamSkillQueries.save(body, id);
        await skills.refetch();
        return saved.id;
      }}
      onRun={async (id, body) => {
        const sent = await teamSkillQueries.run(id, body);
        void navigate(paths.botMessage(body.botId, sent.messageId));
      }}
    />
  );
}
