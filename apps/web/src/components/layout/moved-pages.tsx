/**
 * 旧看板和 Bot 成果页的书签。正式页面和设计稿共用跳转规则，保留查询参数和定位连接的锚点。
 */
import { Navigate, useLocation, useParams } from "react-router";
import { type TeamSection, usePaths } from "#lib/paths.ts";

function MovedPage({ section, devices }: { section?: TeamSection; devices?: boolean }) {
  const paths = usePaths();
  const { botId, skillId } = useParams();
  const { search, hash } = useLocation();
  let pathname = paths.library;
  if (devices) pathname = paths.devices;
  else if (botId) pathname = paths.botLibrary(botId);
  else if (skillId) pathname = paths.skill(skillId);
  else if (section) pathname = paths.team(section);
  return <Navigate replace to={{ pathname, search, hash }} />;
}

/** 用新地址替换当前历史记录，后退时不会再次回到旧地址。 */
export const movedPages = [
  { path: "machines", element: <MovedPage devices /> },
  { path: "board", element: <MovedPage /> },
  { path: "board/deliverables", element: <MovedPage /> },
  { path: "bots/:botId/deliverables", element: <MovedPage /> },
  { path: "board/skills/:skillId?", element: <MovedPage section="skills" /> },
  { path: "board/connections", element: <MovedPage section="connections" /> },
];
