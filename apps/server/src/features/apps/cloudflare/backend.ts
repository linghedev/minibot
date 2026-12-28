/**
 * 云端计算和存储使用本地相同的运行约定。静态资源与用户会话留在 Server，
 * 发给网关的只有当前应用的执行包和业务请求。回调复用 Server 已绑定身份的 invoke。
 */
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError } from "#core/errors.ts";
import { appHeaders, APP_WORKER_MODULE } from "#features/apps/runtime/bindings.ts";
import type { AppRuntime, RuntimeInput } from "#features/apps/runtime/runtime.ts";
import { appMigrations, storageCommand, type AppStorage } from "#features/apps/storage/storage.ts";
import { createChannel } from "./channel.ts";

type Release = Pick<RuntimeInput, "appId" | "version" | "code">;

const responseSchema = z.strictObject({
  status: z.int().min(200).max(599),
  headers: z.array(z.tuple([z.string(), z.string()])).max(128),
  body: z.base64().nullable(),
});

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function delivery({ appId, version, code }: Release) {
  if (!/^[1-9]\d{0,15}$/.test(version)) throw new AppError("invalid", "云端应用版本号无效");
  if (Buffer.byteLength(code) > 2 * 1024 * 1024)
    throw new AppError("too-large", "后端代码不能超过 2 MB");
  const source = JSON.stringify({ code, entry: APP_WORKER_MODULE });
  const hash = digest(source);
  return { source, appId, version, hash, key: appId + "/" + version + "/" + hash };
}

async function encode(request: Request) {
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (request.body) {
    for await (const chunk of request.body) {
      length += chunk.byteLength;
      if (length > 512 * 1024) throw new AppError("too-large", "应用请求不能超过 512 KB");
      chunks.push(chunk);
    }
  }
  const body = request.body ? Buffer.concat(chunks) : null;
  const headers = appHeaders(request.headers);
  return {
    method: request.method,
    url: request.url,
    headers: [...headers],
    body: body?.toString("base64") ?? null,
  };
}

function decode(value: unknown) {
  const parsed = responseSchema.safeParse(value);
  if (!parsed.success) throw new AppError("conflict", "Cloudflare 应用响应格式无效");
  const { status, headers, body } = parsed.data;
  const bytes = body === null ? null : Buffer.from(body, "base64");
  if (bytes && bytes.length > 2 * 1024 * 1024)
    throw new AppError("too-large", "应用响应不能超过 2 MB");
  try {
    return new Response(bytes, { status, headers: appHeaders(new Headers(headers)) });
  } catch {
    throw new AppError("conflict", "Cloudflare 应用响应格式无效");
  }
}

/**
 * 一个后端只连接一个受信 Gateway。prepare 可在发布切换前预热，未预热的版本首次运行时上传。
 * 移除应用才会删除云端数据。evict 只清除本机记录并取消该应用的在途调用。
 */
export function createCloudflareBackend(
  config: { url: string; token: string },
  connect?: Parameters<typeof createChannel>[1],
) {
  const channel = createChannel(config, connect);
  const data = createChannel(config, connect);
  const queue = new Map<string, Promise<void>>();
  let stopping = false;

  // 已经送出的 SQL 可能仍会提交。移除时等同一应用的写入完成，再让网关删除数据。
  async function serialize<T>(id: string, operation: () => Promise<T>): Promise<T> {
    if (stopping) throw new AppError("gone", "应用存储已关闭");
    const pending = (queue.get(id) ?? Promise.resolve()).then(operation);
    const completed = pending.then(
      () => undefined,
      () => undefined,
    );
    queue.set(id, completed);
    try {
      return await pending;
    } finally {
      if (queue.get(id) === completed) queue.delete(id);
    }
  }

  const uploads = new Map<string, Promise<string>>();
  const evict = async (appId: string) => {
    channel.evict(appId);
    for (const key of uploads.keys()) if (key.startsWith(appId + "/")) uploads.delete(key);
  };

  function upload({ source, appId, version, hash, key }: ReturnType<typeof delivery>) {
    const existing = uploads.get(key);
    if (existing) return existing;
    const pending = channel.call({ type: "prepare", appId, version, hash, source }).then(
      () => randomUUID(),
      (error: unknown) => {
        if (uploads.get(key) === pending) uploads.delete(key);
        throw error;
      },
    );
    uploads.set(key, pending);
    if (uploads.size > 256) uploads.delete(uploads.keys().next().value!);
    return pending;
  }

  async function close() {
    channel.close();
    uploads.clear();
  }

  const runtime: AppRuntime = {
    async run(input) {
      input.request.signal.throwIfAborted();
      const release = delivery(input);
      const deployment = await upload(release);
      const { appId, version, hash } = release;
      const request = await encode(input.request);
      // 同一版本撤下后重新部署，也不能取回旧实例里的全局状态。匿名请求始终单独加载。
      const scope = input.cacheScope ? digest(deployment + "/" + input.cacheScope) : null;
      const value = await channel.call(
        { type: "run", appId, version, hash, scope, request },
        input,
      );
      return decode(value);
    },
    evict,
    close,
  };

  const storage: AppStorage = {
    async invoke(appId, operation, args) {
      const command = storageCommand(operation, args);
      return serialize(appId, () => data.call({ type: "storage", appId, command }));
    },
    async migrate(appId, migrations) {
      const files = appMigrations(migrations);
      await serialize(appId, () => data.call({ type: "migrate", appId, migrations: files }));
    },
    async remove(appId) {
      await evict(appId);
      await serialize(appId, () => data.call({ type: "remove", appId }));
    },
    async close() {
      stopping = true;
      await Promise.all(queue.values());
      data.close();
    },
  };
  return {
    runtime,
    storage,
    async prepare(release: Release) {
      await upload(delivery(release));
    },
    async undeploy(appId: string) {
      await evict(appId);
      await channel.call({ type: "undeploy", appId });
    },
  };
}
