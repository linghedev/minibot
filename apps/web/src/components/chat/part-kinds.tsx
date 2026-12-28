/**
 * 消息里每种 `Part` 显示成什么，一种一行（`PART_VIEWS`）。`conversation.tsx` 对每一段调用 `renderPart`。
 * 加一种段落：在 `@minibot/protocol/api` 的 `Part` 里加上，写一个组件，在这里登记一行；漏了登记类型检查会报错。
 */
import { fileIdOfImageSrc, isDeviceTool } from "@minibot/protocol";
import type { ReactNode } from "react";
import type { ConversationDirectory } from "./conversation.tsx";
import { ConversationDeviceOperation } from "#components/devices/requests.tsx";
import { DelegationPart } from "./delegation.tsx";
import { AppCard, AppReference } from "./app-card.tsx";
import { useWorkspaceOpen } from "#components/workspace/entry.tsx";
import { DocumentCard } from "./document-card.tsx";
import { DeliverableCard } from "./deliverable-card.tsx";
import { MessageImage } from "./message-image.tsx";
import { Bubble, EventLine } from "./parts.tsx";
import { SecretCard, type SecretFill, SecretFilledLine } from "./secret-card.tsx";
import { SkillDraftCard } from "./skill-draft.tsx";
import { SkillEventLine } from "./skill-event.tsx";
import { MarkdownBlock } from "#components/markdown.tsx";
import { deliverableOfFile, placeDeliverables } from "#lib/chats/deliverables.ts";
import { stepText } from "#lib/chats/work-log.ts";
import { parseBlocks } from "#lib/text/markdown.ts";
import { connectionEventText, hidesToolLine } from "#lib/connections/connections.ts";
import { routineEventText } from "#lib/routines/routines.ts";
import { skillEventText } from "#lib/skills/skills.ts";
import { zh } from "#lib/text/spacing.ts";
import type { Message, Part } from "@minibot/protocol/api";

/**
 * 画一段时要知道的：是不是当前成员自己说的话（靠右），要高亮的 `@名称`，按 id 查成员和 Bot 的名称、连接还在不在（`dir`），
 * 消息的对话地址和全部段落（分派可定位同一对话中的回复，成果卡片要和交付它的那次 `deliver` 调用对上），
 * 以及凭证卡片保存时调用的 `onFillSecret`。
 */
export type PartContext = {
  self: boolean;
  mentions: ReadonlySet<string>;
  dir: Pick<ConversationDirectory, "bots" | "members" | "connections" | "meId" | "drafts">;
  message: Message;
  group: boolean;
  onFillSecret: (secret: SecretFill) => Promise<unknown> | void;
};

type PartView<K extends Part["kind"]> = (
  part: Extract<Part, { kind: K }>,
  key: string,
  ctx: PartContext,
) => ReactNode;

function OpenCode({ part, block }: { part: number; block: number }) {
  const open = useWorkspaceOpen();
  return (
    open && (
      <button
        type="button"
        className="mt-1 cursor-pointer text-label-sm underline-offset-2 hover:underline max-md:min-h-9"
        onClick={() => open({ kind: "code", part, block })}
      >
        在工作区查看
      </button>
    )
  );
}

// 一段文字按 Markdown 分块，每块一个气泡：代码块和表格可以撑满整行。
// 单独一行、指向 server 上文件的图片不放进气泡，直接显示图片；别的地址的图片留在气泡里按原文显示。
const PART_VIEWS: { [K in Part["kind"]]: PartView<K> } = {
  text: (part, key, { self, mentions, message: { parts } }) => [
    part.appTarget && <AppReference key={key + "-app"} target={part.appTarget} />,
    ...parseBlocks(part.text).map((block, b) => {
      const image = block.kind === "image" ? block : undefined;
      const fileId = image && fileIdOfImageSrc(image.src);
      if (image && fileId)
        return (
          <MessageImage
            key={`${key}-${b}`}
            fileId={fileId}
            alt={image.alt}
            self={self}
            deliverable={deliverableOfFile(parts, fileId)}
          />
        );
      return (
        <Bubble
          key={`${key}-${b}`}
          self={self}
          wide={block.kind === "code" || block.kind === "table"}
        >
          <MarkdownBlock block={block} mentions={mentions} onPrimary={self} />
          {block.kind === "code" && <OpenCode part={Number(key)} block={b} />}
        </Bubble>
      );
    }),
  ],
  app: (part, key, { message }) => <AppCard key={key} id={part.appId} message={message} />,
  doc: (part, key) => <DocumentCard key={key} part={part} />,
  notice: (part, key) => (
    <Bubble key={key} muted>
      {part.text}
    </Bubble>
  ),
  // 普通工具调用已由 `splitWork` 收进工作时间下的步骤。
  tool: (part, _key, { message, group, dir }) => {
    if (part.draft)
      return (
        <SkillDraftCard
          key={part.id}
          name={part.draft.name}
          id={part.draft.id}
          review={dir.meId === part.draft.memberId ? dir.drafts : undefined}
        />
      );
    if (isDeviceTool(part.tool))
      return part.tool === "computer" && !part.device ? (
        <EventLine key={part.id} icon="machine">
          {stepText(part).label}
        </EventLine>
      ) : (
        <ConversationDeviceOperation
          key={part.id}
          device={part.device}
          chatId={message.chatId}
          state={part.state}
        />
      );
    if (part.tool === "delegate_task")
      return (
        <DelegationPart key={part.id} part={part} message={message} group={group} bots={dir.bots} />
      );
    if (hidesToolLine(part)) return null;
    // `deliver` 成功了：这一行换成它交付的卡片；交付的图片写进了正文时是空的，这一行什么都不画。
    const cards = placeDeliverables(message.parts).byCall.get(part.id);
    if (cards) return cards.map((card) => <DeliverableCard key={card.deliverableId} part={card} />);
    if (
      part.tool === "team_memory" &&
      part.state === "ok" &&
      (part.target === "append" || part.target === "replace")
    )
      return (
        <EventLine key={part.id} icon="memory">
          已更新团队记忆
        </EventLine>
      );
    const owner = part.connection?.owner;
    const connection = connectionEventText(
      part,
      owner?.kind === "bot" ? dir.bots.get(owner.botId)?.name : undefined,
    );
    if (connection)
      return (
        <EventLine key={part.id} icon="plug">
          {connection}
        </EventLine>
      );
    const event = routineEventText(part);
    if (event) return <EventLine key={part.id}>{event}</EventLine>;
    const skillOwner = part.skill?.owner;
    if (skillEventText(part))
      return (
        <SkillEventLine
          key={part.id}
          part={part}
          ownerName={skillOwner?.kind === "bot" ? dir.bots.get(skillOwner.botId)?.name : undefined}
        />
      );
    return null;
  },
  deliverable: (part, key, { message: { parts } }) =>
    placeDeliverables(parts).placed.has(part.deliverableId) ? null : (
      <DeliverableCard key={key} part={part} />
    ),
  secret: (part, key, { dir, onFillSecret }) => (
    <SecretCard
      key={key}
      part={part}
      filledBy={part.filledBy ? dir.members.get(part.filledBy)?.name : undefined}
      connectionExists={dir.connections?.has(part.connectionId)}
      onFill={onFillSecret}
    />
  ),
  "secret-filled": (part, key, { dir }) => (
    <SecretFilledLine key={key} part={part} memberName={dir.members.get(part.memberId)?.name} />
  ),
  "machine-changed": (part, key, { dir }) => {
    const who = dir.members.get(part.memberId)?.name ?? "已离开的成员";
    return (
      <EventLine key={key} icon="machine">
        {part.machine ? zh`${who}把工作环境换到了${part.machine}` : zh`${who}移除了原工作环境`}
      </EventLine>
    );
  },
};

/**
 * 把消息里的一段画出来。
 * @param index 这一段在消息里的下标，用来生成 React 的 `key`
 */
export function renderPart(part: Part, index: number, ctx: PartContext): ReactNode {
  // `part.kind` 和取出来的函数是对应的，但 TypeScript 推不出这种按键对应的关系。
  const view = PART_VIEWS[part.kind] as PartView<Part["kind"]>;
  return view(part, String(index), ctx);
}
