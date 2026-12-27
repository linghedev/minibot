/** 设备端诊断命令共用的参数白名单和回执校验。 */
import type { DeviceAction } from "./device.ts";

type Command = Extract<DeviceAction, { action: "command" }>;

/** 逐项匹配程序和参数。执行时只使用这里返回的固定参数。 */
export function deviceCommand({ command, args }: Command) {
  if ((command === "true" || command === "/usr/bin/true") && !args.length)
    return ["/usr/bin/true"] as const;
  if ((command === "uname" || command === "/usr/bin/uname") && args.length === 1) {
    if (args[0] === "-m") return ["/usr/bin/uname", "-m"] as const;
    if (args[0] === "-s") return ["/usr/bin/uname", "-s"] as const;
  }
  if (
    (command === "df" || command === "/bin/df") &&
    args.length === 2 &&
    args[0] === "-h" &&
    args[1] === "."
  )
    return ["/bin/df", "-h", "."] as const;
  if ((command === "date" || command === "/bin/date") && args.length === 1 && args[0] === "-u")
    return ["/bin/date", "-u", "+%Y-%m-%dT%H:%M:%SZ"] as const;
  if (
    (command === "sw_vers" || command === "/usr/bin/sw_vers") &&
    args.length === 1 &&
    args[0] === "-productVersion"
  )
    return ["/usr/bin/sw_vers", "-productVersion"] as const;
}

/** 只返回预定的数值、时间、版本、系统名、架构或空结果。 */
export function validCommandOutput(operation: Command, text: string): boolean {
  const command = deviceCommand(operation);
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return false;
  switch (command?.[0]) {
    case "/usr/bin/true":
      return text === "";
    case "/usr/bin/uname":
      return command[1] === "-s" ? text === "Darwin" : /^(arm64|x86_64|i386)$/.test(text);
    case "/bin/df":
      return /^总计 [0-9.]{1,12}[BKMGTPE]i?，已用 [0-9.]{1,12}[BKMGTPE]i?，可用 [0-9.]{1,12}[BKMGTPE]i?，使用率 [0-9]{1,3}%$/.test(
        text,
      );
    case "/bin/date":
      return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)Z$/.test(
        text,
      );
    case "/usr/bin/sw_vers":
      return /^\d{1,3}\.\d{1,3}(?:\.\d{1,3})?$/.test(text);
    default:
      return false;
  }
}
