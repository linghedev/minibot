/** 握手拒绝说明。凭证异常时先恢复已登记的身份，绝不自动把缺少原文件的空目录当作旧工作区。 */
import { REJECT_REASON } from "@minibot/protocol";

/** 已知原因给出本机可执行的恢复步骤。未知的原因由连接直接显示。 */
export function rejectHint(reason: string, file: string): string | undefined {
  switch (reason) {
    case REJECT_REASON.joinKey:
    case REJECT_REASON.workspace:
      return "团队加入密钥不能登记工作环境。请部署者设置 MINIBOT_WORKSPACE_KEY 后重启，个人设备请用 minibot runner device 配对。";
    case REJECT_REASON.hostRecovery:
    case REJECT_REASON.credential:
    case REJECT_REASON.unknown:
    case REJECT_REASON.taken:
    case REJECT_REASON.removed:
      return `请先停止 Runner，核对所连的 Server，恢复原数据目录和机器凭证 ${file}。更换工作环境须在 Bot 的高级设置中确认，原文件和本地会话不会自动迁移。`;
    case REJECT_REASON.notHost:
      return "--host 只给 Server 拉起的主机 Runner 使用。其他工作环境请去掉 --host。";
    default:
      return undefined;
  }
}

/** 未取得凭证时优先提示如何避免工作区丢失。 */
export const missingKeyHint = (file: string) =>
  `找不到工作环境凭证 ${file}。请恢复原数据目录。首次登记请由部署者设置 MINIBOT_WORKSPACE_KEY，个人设备请用 minibot runner device 配对。`;
