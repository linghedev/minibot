/** 应用设计稿。模拟一次预览、正式发布和版本回退，所有改动只在当前页面保留。 */
import type { AppHosting, HostedApp } from "@minibot/protocol/api";
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { NotFound, Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { usePaths } from "#lib/paths.ts";
import { AppDetailsView } from "#views/apps/details.tsx";
import { AppsView } from "#views/apps/overview.tsx";
import { useDesign } from "./store.ts";

function draft(slug: string, name: string, description: string, backend: string): HostedApp {
  const at = Date.now();
  return {
    id: slug,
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

/** 独立地址模拟打开应用，不调用正式服务。 */
export function DesignApps() {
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
  const [items, setItems] = useState(examples);
  const example = params.get("example");
  if (example) return <Example name={example} />;
  const apps = items.map((app) => {
    const url = paths.apps + "?example=" + encodeURIComponent(app.name);
    return {
      ...app,
      ...(app.activeVersion && { url }),
      ...(app.previewVersion &&
        app.canManage && { previewUrl: url + encodeURIComponent(" · 预览") }),
    };
  });
  if (!appId)
    return (
      <AppsView
        overview={{ apps, settings }}
        onConfigure={async (body) => setSettings({ ...settings, ...body })}
        onCreate={async (body) => {
          if (items.some((item) => item.slug === body.slug))
            throw new Error("这个地址标识已被使用");
          const app = draft(
            body.slug,
            body.name,
            body.description ?? "",
            body.backend ?? settings.defaultBackend,
          );
          setItems([app, ...items]);
          await navigate(paths.app(app.id));
        }}
      />
    );
  const app = apps.find((item) => item.id === appId);
  if (!app) return <NotFound what="应用" />;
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
        setItems(items.filter((item) => item.id !== app.id));
        await navigate(paths.apps, { replace: true });
      }}
    />
  );
}
