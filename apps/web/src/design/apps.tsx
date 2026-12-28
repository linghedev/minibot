/** 应用设计稿。模拟一次预览、正式发布和版本回退，所有改动只在当前页面保留。 */
import type { AppHosting, HostedApp } from "@minibot/protocol/api";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useContext,
  useState,
} from "react";
import type { ChatApps } from "#components/chat/app-card.tsx";
import type { FrameProps } from "#components/chat/app-frame.tsx";
import { AppPinsProvider } from "#components/layout/app-pins.tsx";
import { RunAppView } from "#views/apps/run.tsx";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { NotFound, Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { usePaths } from "#lib/paths.ts";
import { AppDetailsView } from "#views/apps/details.tsx";
import { AppsView } from "#views/apps/overview.tsx";
import { actions, useDesign } from "./store.ts";

function draft(slug: string, name: string, description: string, backend: string): HostedApp {
  const at = Date.now();
  return {
    id: slug,
    botId: "bot-host-35",
    slug,
    name,
    description,
    backend,
    enabled: true,
    canManage: true,
    access: "team",
    memberIds: [],
    permissions: { ai: false, notify: false, origins: [], bots: [] },
    createdAt: at,
    updatedAt: at,
    previewVersion: 1,
    versions: [{ version: 1, createdAt: at, summary: "创建应用示例", tools: [] }],
    logs: [{ at, message: "生成了第一个预览版本" }],
  };
}

function examples(): HostedApp[] {
  const at = Date.now();
  return [
    {
      ...draft("tasks", "团队待办", "记录本周的工作，按负责人查看进展。", "local"),
      activeVersion: 2,
      previewVersion: 3,
      versions: [
        {
          version: 3,
          createdAt: at,
          summary: "增加本周到期筛选",
          tools: ["list_tasks", "create_task"],
        },
        {
          version: 2,
          createdAt: at - 3600000,
          publishedAt: at - 3000000,
          summary: "支持按负责人查看进展",
          tools: ["list_tasks"],
        },
        {
          version: 1,
          createdAt: at - 86400000,
          publishedAt: at - 86000000,
          summary: "团队共享清单",
          tools: [],
        },
      ],
      logs: [
        { at, message: "预览已更新到 v3" },
        { at: at - 3000000, message: "已发布 v2" },
      ],
    },
    draft("assets", "资产借用登记", "登记借用设备、领用人和归还时间。", "local"),
    {
      ...draft("seats", "会议室预约", "查看今天的空闲时间。", "cloudflare"),
      canManage: false,
      activeVersion: 1,
      versions: [],
      logs: [],
    },
  ];
}

function Example({ name }: { name: string }) {
  const [done, setDone] = useState(false);
  return (
    <Page narrow title={name} description="设计稿中的示例应用">
      <Button className="self-start" onClick={() => setDone(!done)}>
        {done ? "已完成" : "标记为完成"}
      </Button>
    </Page>
  );
}

const DesignCatalog = createContext<{
  apps: HostedApp[];
  setItems: Dispatch<SetStateAction<HostedApp[]>>;
} | null>(null);

/** 设计稿内切换路由时共用应用目录和置顶状态，刷新后恢复示例。 */
export function DesignAppProvider({ children }: { children: ReactNode }) {
  const paths = usePaths();
  const [items, setItems] = useState(examples);
  const [pins, pin] = useState<string[]>([]);
  const apps = items.map((app) => {
    const url = paths.apps + "?example=" + encodeURIComponent(app.name);
    return {
      ...app,
      ...(app.activeVersion && { url }),
      ...(app.previewVersion &&
        app.canManage && { previewUrl: url + encodeURIComponent(" · 预览") }),
    };
  });

  return (
    <DesignCatalog value={{ apps, setItems }}>
      <AppPinsProvider
        value={{
          items: pins.flatMap((id) =>
            apps.filter((item) => item.id === id && item.enabled && !!item.activeVersion),
          ),
          retry: () => {},
          change: async (id, pinned) =>
            pin((old) => [...(pinned ? [id] : []), ...old.filter((item) => item !== id)]),
        }}
      >
        {children}
      </AppPinsProvider>
    </DesignCatalog>
  );
}

/** 与正式对话共用卡片和工作区，示例内容只改本地勾选状态。 */
export function useDesignApps(): ChatApps {
  const { apps } = useContext(DesignCatalog)!;
  return {
    Frame: DesignFrame,
    items: new Map(apps.map((app) => [app.id, app])),
    error: undefined,
    retry: () => {},
  };
}

function DesignFrame({ app, preview, onSelect }: FrameProps) {
  const [done, setDone] = useState(false);
  const [selecting, select] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-2">
        {onSelect && (
          <Button
            size="sm"
            variant="outline"
            aria-pressed={selecting}
            onClick={() => select(!selecting)}
          >
            {selecting ? "取消点选" : "点选修改"}
          </Button>
        )}
        <Button asChild variant="ghost" size="sm" className="ml-auto">
          <a href={preview ? app.previewUrl : app.url} target="_blank" rel="noopener noreferrer">
            单独打开
          </a>
        </Button>
      </div>
      <div className="mx-auto w-full max-w-content space-y-5 overflow-auto px-6 py-8">
        <h2 className="text-headline-md">{app.name}</h2>
        <p className="text-body-md text-muted-foreground">{app.description}</p>
        <Button
          onClick={() => {
            if (!selecting) setDone(!done);
            else if (onSelect?.({ label: "标记为完成", selector: "button:nth-of-type(1)" }))
              select(false);
          }}
        >
          {done ? "已完成" : "标记为完成"}
        </Button>
      </div>
    </div>
  );
}

/** 独立地址模拟打开应用，不调用正式服务。 */
export function DesignApps({ run = false }: { run?: boolean }) {
  const { members, bots } = useDesign();
  const { appId } = useParams();
  const [params] = useSearchParams();
  const paths = usePaths();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<AppHosting>({
    defaultBackend: "local",
    domain: "apps.example.com",
    backends: [
      { id: "local", name: "本地运行", available: true },
      { id: "cloudflare", name: "Cloudflare", available: true },
    ],
  });
  const { apps, setItems } = useContext(DesignCatalog)!;
  const example = params.get("example");
  if (example) return <Example name={example} />;
  if (!appId)
    return (
      <AppsView
        overview={{ apps, settings }}
        onConfigure={async (body) => setSettings({ ...settings, ...body })}
        onAsk={async (bot, body) => {
          actions.send(bot.chatId, body.text);
          await navigate(paths.bot(bot.id));
        }}
      />
    );
  const app = apps.find((item) => item.id === appId);
  if (!app) return <NotFound what="应用" />;
  if (run) return <RunAppView app={app} Frame={DesignFrame} />;
  const update = (patch: Partial<HostedApp>) =>
    setItems((prev) =>
      prev.map((item) =>
        item.id === app.id ? { ...item, ...patch, updatedAt: Date.now() } : item,
      ),
    );
  return (
    <AppDetailsView
      key={app.id}
      app={app}
      settings={settings}
      onSwitch={async ({ to }) =>
        update({ backend: to, storageBackend: app.storageBackend ?? app.backend })
      }
      directory={{ bots, members }}
      onUpdate={async (body) =>
        update({
          name: body.name ?? app.name,
          description: body.description ?? app.description,
          enabled: body.enabled ?? app.enabled,
          access: body.access ?? app.access,
          memberIds: body.memberIds ?? app.memberIds,
          permissions: body.permissions ?? app.permissions,
        })
      }
      onPublish={async (version) => {
        const at = Date.now();
        const { previewVersion: _, previewUrl: __, ...published } = app;
        const next = {
          ...published,
          activeVersion: version,
          updatedAt: at,
          versions: app.versions.map((item) =>
            item.version === version ? { ...item, publishedAt: at } : item,
          ),
          logs: [{ at, message: "已发布 v" + version }, ...app.logs],
        };
        setItems((prev) => prev.map((item) => (item.id === app.id ? next : item)));
      }}
      onRollback={async (version) =>
        update({
          activeVersion: version,
          logs: [{ at: Date.now(), message: "已回退到 v" + version }, ...app.logs],
        })
      }
      onRemove={async () => {
        setItems((prev) => prev.filter((item) => item.id !== app.id));
        await navigate(paths.apps, { replace: true });
      }}
    />
  );
}
