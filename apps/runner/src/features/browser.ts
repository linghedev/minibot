/** 把任务专用浏览器交给 Pi。页面、截图和表单内容只在这次调用的上下文里使用。 */
import { browserArgsSchema, browserToolParameters } from "@minibot/protocol";
import type { Feature } from "./features.ts";

/** 有浏览器实例时才登记工具。浏览器操作按序执行，进程恢复时不得重放。 */
export const browserFeature: Feature = {
  tools(ctx) {
    const browser = ctx.capabilities?.browser;
    // 成员明确指定设备浏览器时不提供另一个同用途入口，避免登录页面被工作环境直接访问。
    if (!browser || ctx.job.deviceTargets?.some((item) => item.capabilities.includes("browser")))
      return [];
    const supportsImages = ctx.job.model.input?.includes("image");
    return [
      {
        name: "browser",
        policy: { execution: "sequential", replay: "never", visibility: "private" },
        description:
          "用本次任务的浏览器访问 HTTP 或 HTTPS 站点，默认支持本机和内网。navigate 打开网址，snapshot 读取可见页面结构，screenshot 查看屏幕，scroll 用 direction 和可选 pixels 滚动。tabs 列出标签页，newTab 打开标签页，switchTab 和 closeTab 用标签页编号，close 结束本次浏览器。获准网页交互后，click、input、upload 和 download 必须使用最新 snapshot 中的 ref。input 传 text，upload 传工作区内的相对 path，download 把链接返回的文件保存到工作区。操作后需要新的元素引用时再取一次 snapshot。",
        parameters: browserToolParameters,
        async execute(input, signal) {
          const args = browserArgsSchema.safeParse(input);
          if (!args.success) throw new Error("浏览器参数无效，请检查操作所需的字段及其格式");
          if (args.data.op === "screenshot" && !supportsImages)
            throw new Error("当前模型不能读取截图，请用 snapshot 读取页面结构");
          return browser.execute(args.data, signal);
        },
      },
    ];
  },
};
