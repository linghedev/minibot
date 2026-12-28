/**
 * 只有对话消息下的入口才有工作区和引用来源。资料库和独立成果页继续用自己的打开方式。
 */
import { createContext, useContext } from "react";
import type { Target } from "./workspace.logic.ts";

const Open = createContext<((source: string, target: Target) => void) | undefined>(undefined);
const Source = createContext<string | undefined>(undefined);

/** 接收当前对话内的打开请求，工作区内容不继承原消息的来源。 */
export const WorkspaceOpener = Open.Provider;

/** 一条消息的所有附件和交付共用同一个引用来源。 */
export const WorkspaceSource = Source.Provider;

/** 无工作区或不在消息中时，调用方仍提供原来的独立入口。 */
export function useWorkspaceOpen() {
  const open = useContext(Open);
  const source = useContext(Source);
  return open && source ? (target: Target) => open(source, target) : undefined;
}
