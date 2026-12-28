/** 输入框从外框读取分工。目录尚未加载时仍可发送。 */
import { createContext } from "react";
import type { TeamRole } from "@minibot/protocol/api";

/** 只用于提示，不决定发送权限。 */
export const RoleDirectory = createContext<TeamRole[]>([]);
