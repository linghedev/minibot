/**
 * 历史视图占用一个导航位置。关闭时退回原文档，直接打开历史地址时只清除历史参数。
 * 不在 URL 里附带快照或表单数据。
 */
import { useLocation, useNavigate, useSearchParams } from "react-router";

/** 正式阅读页与设计页使用同一套打开、后退和刷新行为。 */
export function useHistoryPanel() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const open = params.has("history");
  function toggle(next: boolean) {
    if (next === open) return;
    if (!next && location.state?.docHistory === true) {
      void navigate(-1);
      return;
    }
    const search = new URLSearchParams(params);
    if (next) search.set("history", "1");
    else search.delete("history");
    setParams(search, { replace: !next, state: { docHistory: next }, preventScrollReset: true });
  }
  return { open, toggle };
}
