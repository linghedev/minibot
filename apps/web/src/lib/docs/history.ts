/**
 * 只在路由状态里记录从对话或资料库进入文档后走过的步数。
 * 切换留档和历史保留浏览器的逐页后退，关闭文档则一次回到入口。复制的链接不带来源。
 */
import { useCallback, useEffect } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { usePaths } from "#lib/paths.ts";

/** 对话卡片、资料库和导入成功后打开文档时写入。 */
export const docEntry = { docSteps: 1 };

/** 从在线版、留档或历史切到另一页时，只有已知入口的文档才累计步数。 */
export function useNextDocState() {
  const { state } = useLocation();
  return state?.docSteps ? { docSteps: state.docSteps + 1 } : undefined;
}

/** 直接打开地址时回团队资料库，避免退到站外。弹层与输入控件优先处理 Esc。 */
export function useCloseDoc() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { library } = usePaths();
  const steps = state?.docSteps;
  const close = useCallback(() => {
    if (Number.isSafeInteger(steps) && steps > 0) void navigate(-steps);
    else void navigate(library, { replace: true });
  }, [steps, navigate, library]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || event.repeat)
        return;
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]',
        ) ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable]"))
      )
        return;
      close();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close]);
  return close;
}

/** 正式阅读页与设计页使用同一套打开、后退和刷新行为。 */
export function useHistoryPanel() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const nextState = useNextDocState();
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
    setParams(search, {
      replace: !next,
      state: next ? { ...nextState, docHistory: true } : undefined,
      preventScrollReset: true,
    });
  }
  return { open, toggle };
}
