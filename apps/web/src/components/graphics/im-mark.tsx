/** 聊天软件的品牌图片随网页发布。来源记录在 docs/im-logos.md，操作按钮仍用站内图标。 */
import { useState } from "react";
import { imPlatforms, platformName, type ImPlatform } from "@minibot/protocol/api";
import { cn } from "#lib/utils.ts";

const sizes = {
  message: "size-4 rounded-sm",
  list: "size-6 rounded-sm",
  account: "size-9 rounded-md",
  setup: "size-14 rounded-xl border p-2",
};

/** 旁边保留文字名称。历史平台没有图片，加载失败时也不请求外部站点。 */
export function ImMark({ platform, size }: { platform: ImPlatform; size: keyof typeof sizes }) {
  const [failed, setFailed] = useState<ImPlatform>();
  const key = platform === "wecom_callback" ? "wecom" : platform;
  if (!imPlatforms.includes(platform) || failed === platform) {
    if (size === "message") return null;
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-grid shrink-0 place-items-center bg-muted text-label-sm font-medium",
          sizes[size],
        )}
      >
        {platformName(platform).slice(0, 1)}
      </span>
    );
  }
  return (
    <img
      alt=""
      src={"/im/" + key + ".png"}
      onError={() => setFailed(platform)}
      className={cn(
        "shrink-0 object-contain",
        sizes[size],
        (size === "setup" || platform === "mattermost") && "bg-white",
      )}
    />
  );
}
