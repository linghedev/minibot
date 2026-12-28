/** 知识库设计稿，在页面内模拟文档录入和 Bot 绑定。 */
import { useState } from "react";
import type { KnowledgeBase } from "@minibot/protocol/api";
import { KnowledgeView, ChunkList } from "#views/knowledge.tsx";
import { useDesign } from "./store.ts";

/** 设计稿不读取网络或解析 PDF。 */
export function DesignKnowledge() {
  const { bots } = useDesign();
  const [bases, setBases] = useState<KnowledgeBase[]>([
    {
      id: "handbook",
      name: "项目维护手册",
      documents: [{ id: "guide", name: "发布流程.md", url: null, count: 1 }],
      botIds: bots.slice(0, 2).map((b) => b.id),
    },
  ]);
  const [texts, setTexts] = useState<Record<string, string>>({
    guide: "每周三发布稳定版。发布前由两位维护者复核变更记录。",
  });
  return (
    <KnowledgeView
      bases={bases}
      bots={bots}
      onCreate={async (name) => {
        const id = crypto.randomUUID();
        setBases([{ id, name, documents: [], botIds: [] }, ...bases]);
        return { id };
      }}
      onBind={async (id, botId, bound) =>
        setBases(
          bases.map((b) =>
            b.id === id
              ? {
                  ...b,
                  botIds: bound ? [...b.botIds, botId] : b.botIds.filter((key) => key !== botId),
                }
              : b,
          ),
        )
      }
      onAdd={async (id, input) => {
        const key = crypto.randomUUID();
        const name = input.kind === "url" ? input.url : input.name;
        setTexts({ ...texts, [key]: input.kind === "text" ? input.text : "设计稿示例片段" });
        setBases(
          bases.map((b) =>
            b.id === id
              ? {
                  ...b,
                  documents: [
                    { id: key, name, count: 1, url: input.kind === "url" ? input.url : null },
                    ...b.documents,
                  ],
                }
              : b,
          ),
        );
      }}
      onRemove={async (id) =>
        setBases(bases.map((b) => ({ ...b, documents: b.documents.filter((d) => d.id !== id) })))
      }
      renderChunks={(id) => <ChunkList chunks={[{ position: 1, content: texts[id] ?? "" }]} />}
    />
  );
}
