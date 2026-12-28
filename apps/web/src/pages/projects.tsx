/** 项目目录和详情的取数与跳转，项目对话沿用群聊的负责人和成员选择。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { projectQueries, useNewProject, useProjectChange } from "#lib/projects/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { useCreateChat } from "#lib/chats/queries.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { Loading, LoadError, NotFound } from "#components/layout/layout.tsx";
import { ProjectView, ProjectsView } from "#views/projects.tsx";

/** 归档项目仍可从目录打开。 */
export function ProjectsPage() {
  const projects = useQuery(projectQueries.list());
  const create = useNewProject();
  const navigate = useNavigate(),
    paths = usePaths();
  if (!projects.data)
    return projects.isError ? (
      <LoadError
        what="项目"
        error={errorText(projects.error)}
        onRetry={() => void projects.refetch()}
      />
    ) : (
      <Loading />
    );
  return (
    <ProjectsView
      projects={projects.data}
      create={async (body) => {
        const p = await create.mutateAsync(body);
        await navigate(paths.project(p.id));
      }}
    />
  );
}

/** 切换项目时卸载原项目弹窗，避免把未提交的内容写到新项目。 */
export function ProjectPage() {
  const { id = "" } = useParams();
  const projects = useQuery(projectQueries.list()),
    detail = useQuery(projectQueries.detail(id)),
    members = useQuery(accountQueries.members()),
    bots = useQuery(botQueries.list());
  const change = useProjectChange(id),
    chat = useCreateChat();
  const navigate = useNavigate(),
    paths = usePaths();
  const failed = [projects, detail, members, bots].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="项目"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!projects.data || !detail.data || !members.data || !bots.data) return <Loading />;
  const project = projects.data.find((p) => p.id === id);
  if (!project) return <NotFound what="项目" />;
  return (
    <ProjectView
      key={id}
      project={project}
      projects={projects.data}
      detail={detail.data}
      members={members.data}
      bots={bots.data}
      change={change.mutateAsync}
      createChat={async (body) => {
        const group = await chat.mutateAsync({ ...body, projectId: id });
        await navigate(paths.chat(group.id));
      }}
    />
  );
}
