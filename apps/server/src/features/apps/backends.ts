/**
 * 在这里组装应用运行环境。编译、发布策略、鉴权和工具协议不依赖具体执行器或数据库。
 * 首次实际使用时才创建实例；环境失效时保留原应用的选择，绝不自动改用其他位置。
 */
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { AppHosting } from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import { createCloudflareBackend } from "./cloudflare/backend.ts";
import type { AppRuntime, RuntimeInput } from "./runtime/runtime.ts";
import { createWorkerdRuntime } from "./runtime/workerd.ts";
import { createLocalStorage } from "./storage/local.ts";
import type { AppStorage } from "./storage/storage.ts";

/** 计算、存储可独立组合。远端可在切换版本前上传代码，重复调用必须幂等。 */
export type AppBackend = {
  runtime: AppRuntime;
  storage: AppStorage;
  prepare?: (input: Pick<RuntimeInput, "appId" | "version" | "code">) => Promise<void>;
  /** 只清理已上传的代码，不得删除数据、文件或迁移记录。 */
  undeploy?: (appId: string) => Promise<void>;
};

/** id 随应用持久化，替换实现时保留原来的数据命名与访问约定。 */
export type BackendProvider = { id: string; name: string; open?: () => AppBackend };

/** 运行配置仅由部署者提供，不从应用清单读取服务地址或凭证。 */
export type HostingConfig = {
  root?: string;
  domain?: string;
  cloudflare?: { url: string; token: string };
  providers?: BackendProvider[];
};

/** 应用域名必须是独立的通配符区域，主站和它的 API 不得落在该区域。 */
export function readHostingConfig(env: NodeJS.ProcessEnv, serverUrl?: string): HostingConfig {
  const domain = env.MINIBOT_APPS_DOMAIN?.trim().toLowerCase().replace(/^\*\./, "");
  if (domain) {
    if (
      !serverUrl?.startsWith("https://") ||
      domain.length > 210 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) ||
      new URL(serverUrl).hostname === domain ||
      new URL(serverUrl).hostname.endsWith("." + domain)
    )
      throw new Error("MINIBOT_APPS_DOMAIN 需要独立的应用域名，并配置 HTTPS 的 MINIBOT_URL");
  }
  const url = env.MINIBOT_APPS_GATEWAY?.trim();
  const token = env.MINIBOT_APPS_TOKEN?.trim();
  if (url || token) {
    const target = url ? URL.parse(url) : null;
    if (
      !target ||
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      target.pathname !== "/" ||
      !token ||
      token.length < 32
    )
      throw new Error("MINIBOT_APPS_GATEWAY 需要 HTTPS 根地址，MINIBOT_APPS_TOKEN 至少 32 个字符");
  }
  return { ...(domain && { domain }), ...(url && token && { cloudflare: { url, token } }) };
}

function defaults(config: HostingConfig): BackendProvider[] {
  const { cloudflare } = config;
  return [
    {
      id: "local",
      name: "本地运行",
      ...(process.platform !== "win32" && {
        open: () => ({
          runtime: createWorkerdRuntime(),
          storage: createLocalStorage(
            config.root ??
              resolve(process.env.MINIBOT_HOME ?? resolve(homedir(), ".minibot"), "apps"),
          ),
        }),
      }),
    },
    {
      id: "cloudflare",
      name: "Cloudflare",
      ...(cloudflare && { open: () => createCloudflareBackend(cloudflare) }),
    },
  ];
}

/** 同一个配置项只创建一次。关机先中止运行，最后释放数据库。 */
export function createBackends(config: HostingConfig) {
  const providers = config.providers ?? defaults(config);
  const backends = new Map<string, AppBackend>();
  function requireProvider(id: string) {
    const entry = providers.find((provider) => provider.id === id);
    if (!entry?.open) throw new AppError("conflict", "应用的运行环境未配置或在这台服务器上不可用");
    return entry.open;
  }
  function get(id: string) {
    const opened = backends.get(id);
    if (opened) return opened;
    const backend = requireProvider(id)();
    backends.set(id, backend);
    return backend;
  }
  return {
    describe(defaultBackend: string): AppHosting {
      return {
        defaultBackend,
        backends: providers.map(({ id, name, open }) => ({ id, name, available: !!open })),
        ...(config.domain && { domain: config.domain }),
      };
    },
    requireProvider,
    get,
    forApp({
      backend,
      runtimeBackend,
    }: {
      backend: string;
      runtimeBackend: string | null;
    }): AppBackend {
      const data = get(backend);
      if (!runtimeBackend || runtimeBackend === backend) return data;
      return { ...get(runtimeBackend), storage: data.storage };
    },
    async close() {
      await Promise.all(
        [...backends.values()].map(async ({ runtime, storage }) => {
          try {
            await runtime.close();
          } finally {
            await storage.close();
          }
        }),
      );
      backends.clear();
    },
  };
}
