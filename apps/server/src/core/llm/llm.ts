/**
 * server 端与 pi 的全部接触面：用 pi 的 `ModelRuntime` 读取 `<数据目录>/pi` 里的凭证和模型目录。分六段：
 * 凭证目录和运行时；provider 列表和模型校验；网页登录（把 pi 登录过程中的提问和通知转成 `LoginStep`）和退出；
 * 终端命令 `minibot auth`（转给 pi 自己的 `auth` 命令）；主机 runner 不该继承的环境变量；
 * runner 的 `streamProxy` 所请求的 `POST /api/stream`。
 *
 * - 「已接入」以 pi 的判断为准，三种来源都算：存下的凭证（网页或 `minibot auth` 登录）、环境变量、`models.json`。
 *   已存的凭证优先于环境变量：两样都有时，退出只删掉存的那份，之后 pi 改用环境变量，provider 仍然是已接入。
 * - pi 把「哪些 provider 已接入」记在一份快照里，只在登录、退出和刷新时更新；终端里的 `minibot auth` 是另一个进程，
 *   改的是同一个凭证文件。所以列表、模型校验、退出之前都先刷新一遍（`sync`，只读本机文件，不联网）。
 * - 模型目录是 pi 这个版本自带的，接入后也不联网更新。
 * - 转发不做协议转换：上游返回的是 pi 的统一事件，这里只去掉每条事件里的 `partial`（runner 会自己拼），
 *   按 `data: <JSON>` 一行一条写回。模型以 server 的目录为准，runner 传来的模型对象只取 `provider` 和 `id`。
 */
import { AppError } from "#core/errors.ts";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type {
  AssistantMessageEvent,
  AuthContext,
  AuthEvent,
  AuthInteraction,
  AuthPrompt,
  Context,
  Provider as PiProvider,
  SimpleStreamOptions,
  Usage,
} from "@earendil-works/pi-ai";
import {
  CredentialSynchronizationError,
  main as piMain,
  ModelRuntime,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { COMPUTER_IMAGE_MAX, type JobModel, singleRequestToolOutput } from "@minibot/protocol";
import type { AuthMethod, LoginStep, Provider, StartLoginBody } from "@minibot/protocol/api";

// ---- 凭证目录和运行时 ----

/**
 * pi 的配置目录，绝对路径：`<数据目录>/pi`，数据目录是环境变量 `MINIBOT_HOME`，默认 `~/.minibot`。
 * 凭证 `auth.json`、自定义模型 `models.json` 都在里面，server 和 `minibot auth` 用的是这同一个目录，
 * 不碰这台机器上 pi 自己的 `~/.pi`。
 */
export const piDir = resolve(process.env.MINIBOT_HOME ?? join(homedir(), ".minibot"), "pi");

/** pi 的模型运行时。别的文件只用这个名字，不直接引用 pi。 */
export type Models = ModelRuntime;

// 每个运行时的配置目录，账号登录要在里面存设备标识。
const dirs = new WeakMap<Models, string>();

/**
 * 创建模型运行时。凭证在 `<dir>/auth.json`，自定义模型在 `<dir>/models.json`，不读这台机器上 pi 自己的配置。
 * @param dir pi 配置所在目录，默认是 `piDir`
 */
export async function createModels(dir = piDir): Promise<Models> {
  const models = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: join(dir, "models.json"),
  });
  dirs.set(models, dir);
  return models;
}

// 每个运行时排在最后的那次刷新。刷新一个接一个做：pi 里后开始的一次会让先开始的那次不更新快照，
// 同时进行时先开始的调用方会读到旧的快照。
const syncing = new WeakMap<Models, Promise<void>>();

// pi 内部给「检查各 provider 有没有凭证」的每一遍编的序号。它是 pi 的私有字段，没有公开的读法；
// pi 的版本是固定的（见 pnpm-workspace.yaml），升级 pi 时这个字段没有了，`refreshSeq` 返回 `undefined`，`sync` 退回只刷新一次。
const refreshSeq = (models: Models): number | undefined => {
  // SAFETY: 只读一个数字，读不到时按 `undefined` 处理，不影响 pi 自己。
  const seq = (models as unknown as { availabilityRefreshSeq?: unknown }).availabilityRefreshSeq;
  return typeof seq === "number" ? seq : undefined;
};

// 一次 `sync` 里最多刷新几遍，防止别处不停地刷新时永远等下去。
const SYNC_ATTEMPTS = 5;

// 重新读一遍凭证文件、`models.json` 和环境变量，更新 pi 的快照。只读本机文件，不联网。
function sync(models: Models): Promise<void> {
  const run = (syncing.get(models) ?? Promise.resolve()).then(async () => {
    // pi 自己也会在后台刷新（登录、退出、注册 provider 之后），不等结果。它的规则是后排上的一遍让先排上的那遍
    // 不更新快照就返回：我们这一遍被后台那遍顶掉时，`refresh` 返回了，快照却还是旧的。
    // 所以看序号：这一遍前后序号正好加一，说明期间没有别的刷新排进来，快照就是这一遍的；否则再刷一遍。
    for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt++) {
      const before = refreshSeq(models);
      await models.refresh({ allowNetwork: false });
      const after = refreshSeq(models);
      if (before === undefined || after === undefined || after === before + 1) return;
    }
  });
  // 刷新失败时快照还是上一次的，调用方照旧用它；失败的原因打印出来。
  const settled = run.catch((error: unknown) => console.error("刷新模型的接入状态出错：", error));
  syncing.set(models, settled);
  return settled;
}

// ---- provider 列表和模型校验 ----

// 一个 provider 能在网页里用哪几种方式接入。只靠这台机器上已有的配置（环境变量、云厂商的凭证文件）的 provider 没有登录这一步，返回空。
function authMethods(provider: PiProvider): AuthMethod[] {
  const methods: AuthMethod[] = [];
  if (provider.auth.apiKey?.login) methods.push("apiKey");
  if (provider.auth.oauth) methods.push("oauth");
  return methods;
}

// 来源和可用模型取自同一次刷新。只返回接入方式，不暴露环境变量名或凭证。
function authSource(models: Models, id: string): AuthMethod | "server" {
  if (models.getProviderAuthStatus(id).source !== "stored") return "server";
  return models.isUsingOAuth(id) ? "oauth" : "apiKey";
}

/**
 * pi 支持的全部 provider 和各自是否已接入。已接入的排在前面，各自再按名称排。
 * `models` 只有对话模型：已接入的是这份凭证实际能用的那些，没接入的是 pi 目录里它的全部模型。
 */
export async function listProviders(models: Models): Promise<Provider[]> {
  await sync(models);
  const usable = models.getAvailableSnapshot();
  return models
    .getProviders()
    .map((provider): Provider => {
      const connected = models.hasConfiguredAuth(provider.id);
      const list = connected
        ? usable.filter((model) => model.provider === provider.id)
        : provider.getModels();
      return {
        id: provider.id,
        name: provider.name,
        connected,
        ...(connected && { source: authSource(models, provider.id) }),
        auth: authMethods(provider),
        models: list.map((model) => `${provider.id}/${model.id}`),
        thinkingModels: list
          .filter((model) => model.reasoning)
          .map((model) => `${provider.id}/${model.id}`),
      };
    })
    .toSorted((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
}

/**
 * 检查一个模型现在能不能选：在 pi 的目录里，它的 provider 已接入，并且这份凭证能用它。设默认模型、给 Bot 选模型时用。
 * @param ref `provider/id`
 * @returns 能选时返回 `undefined`；不能选时返回一句可以直接显示给用户的原因
 */
export async function modelProblem(models: Models, ref: string): Promise<string | undefined> {
  const slash = ref.indexOf("/");
  const [providerId, id] = [ref.slice(0, slash), ref.slice(slash + 1)];
  const provider = models.getProvider(providerId);
  if (!provider || !models.getModel(providerId, id)) return `server 上没有模型 ${ref}`;
  await sync(models);
  if (!models.hasConfiguredAuth(providerId))
    return `${provider.name} 还没有接入，不能选它的模型 ${ref}。先在设置里接入 ${provider.name}`;
  const usable = models.getAvailableSnapshot();
  if (!usable.some((model) => model.provider === providerId && model.id === id))
    return `${provider.name} 现在的凭证用不了模型 ${ref}`;
  return undefined;
}

// ---- 网页登录和退出 ----

/** 一次接入的事件发给谁：发起它的登录会话，以及网页生成的 `loginId`。 */
export type LoginTarget = { sessionId: string; loginId: string; providerId: string };

/** `createLogins` 往外通知的两件事。两个函数都不应该抛错；抛了只打印，不影响这次接入。 */
export type LoginHooks = {
  /** 把一步发给发起这次接入的登录会话。 */
  send: (to: LoginTarget, step: LoginStep) => void;
  /** 凭证已经存好，在 `done` 这一步发出之后调用。 */
  connected: (providerId: string) => void;
};

/** 发起一次接入的结果。被拒绝时 `status` 是该用的 HTTP 状态码，`reason` 是可以直接显示给用户的原因。 */
export type LoginStart = { ok: true } | { ok: false; status: 400 | 404 | 409; reason: string };

// 一次接入从发起到结束最多这么久。用户一直不回答、授权页一直没人点，到时间就结束，不再占着这个 provider 和回调端口。
const LOGIN_TIMEOUT = 15 * 60_000;
// 记住最近结束的这么多个 loginId，用来拒绝拿已经结束的 loginId 再发起。
const FINISHED_KEPT = 500;

type Login = LoginTarget & {
  abort: AbortController;
  ended: boolean;
  /** 最近发出的一步，同一个 `loginId` 重复发起时重发它。 */
  step?: LoginStep;
  /** 正在等回答的那一步怎么收回答；回答不合适时什么都不做，继续等。 */
  pending?: ((value: string) => void) | undefined;
  /** pi 最近给的授权链接，后面要用户粘贴地址的提问用它拼成一步。 */
  url?: string;
  /** pi 的 `info` 通知，接在下一步的说明前面：网页只显示最新的一步，单独发会被紧跟着的提问盖掉。 */
  note?: string | undefined;
  timer?: NodeJS.Timeout;
};

const filled = (value: string) => value.trim() || undefined;

// pi 的提问被取消时要用这句话拒绝，pi 自己的界面也是这样做的。
const cancelled = () => new Error("Login cancelled");

function chooseStep(provider: PiProvider, methods: AuthMethod[]): LoginStep {
  const { apiKey, oauth } = provider.auth;
  return {
    kind: "choose",
    options: methods.map((id) =>
      id === "apiKey"
        ? { id, label: "API key", hint: `填写 ${apiKey?.name ?? "API key"}` }
        : { id, label: "账号登录", hint: oauth?.loginLabel ?? oauth?.name ?? provider.name },
    ),
  };
}

// pi 的登录流程抛出的错（英文原文）前面加一句怎么办。
function explain(provider: PiProvider, error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const advice = /timed out|expired/i.test(raw)
    ? "授权超时了：重新发起，并在有效期内完成授权。"
    : /denied/i.test(raw)
      ? "授权被拒绝了：确认登录的账号有对应的订阅，并在授权页上点了同意，再重新发起。"
      : /state mismatch|authorization code/i.test(raw)
        ? "粘贴回来的内容不对：要粘贴授权之后浏览器地址栏里的完整地址，再重新发起。"
        : /in use/i.test(raw)
          ? "server 上有另一个没结束的登录占着回调端口：等它结束或取消后再重新发起。"
          : "重新发起试试；一直不行时，在 server 那台机器上执行 minibot auth login 登录。";
  return `接入 ${provider.name} 没有成功。${advice}\n（${raw}）`;
}

/**
 * 网页里进行中的接入，以及退出。每个 server 只建一份（在 `features/settings/providers.service.ts` 里）。
 *
 * - 一次接入从 `start` 开始，中间的每一步经 `hooks.send` 发出，以恰好一步 `done` 或 `error` 结束，之后不再发任何东西。
 *   取消、超时、被取代也是以 `error` 结束。
 * - 同一个 provider 同时只有一次接入：pi 把同一个 provider 的登录排成队，后一次要等前一次结束，账号登录的回调端口也是固定的。
 *   所以新的一次发起时，旧的那次以 `error` 结束，不管是谁发起的。
 * - 密钥、粘贴回来的地址只交给 pi，不打印。
 * @param timeoutMs 一次接入最长多久，测试里改短
 */
export function createLogins(models: Models, hooks: LoginHooks, timeoutMs = LOGIN_TIMEOUT) {
  const live = new Map<string, Login>();
  const finished = new Set<string>();

  function emit(login: Login, step: LoginStep) {
    if (login.ended) return;
    login.step = step;
    const { sessionId, loginId, providerId } = login;
    try {
      hooks.send({ sessionId, loginId, providerId }, step);
    } catch (error) {
      console.error("发送接入模型的一步出错：", error);
    }
  }

  // 结束一次接入：发出最后一步，并让 pi 那边还在等的提问、轮询、回调端口都停下来。已经结束的不会再发第二次。
  function end(login: Login, step: Extract<LoginStep, { kind: "done" | "error" }>) {
    if (login.ended) return;
    emit(login, step);
    login.ended = true;
    login.pending = undefined;
    clearTimeout(login.timer);
    live.delete(login.loginId);
    finished.add(login.loginId);
    if (finished.size > FINISHED_KEPT) finished.delete(finished.values().next().value!);
    login.abort.abort();
  }

  const fail = (login: Login, message: string) => end(login, { kind: "error", message });

  /**
   * 发出一步并等它的回答。
   * @param parse 把回答转成要交给 pi 的值；返回 `undefined` 表示这个回答不合适，丢掉继续等
   * @param promptSignal pi 给这一个提问的取消信号：授权后浏览器直接跳回了 server 上的回调端口，就不用再等用户粘贴
   */
  function ask<T>(
    login: Login,
    step: LoginStep,
    parse: (value: string) => T | undefined,
    promptSignal?: AbortSignal,
  ): Promise<T> {
    return new Promise((done, reject) => {
      if (login.ended || promptSignal?.aborted) return reject(cancelled());
      const accept = (value: string) => {
        const parsed = parse(value);
        if (parsed === undefined) return;
        stop();
        done(parsed);
      };
      const stop = () => {
        if (login.pending === accept) login.pending = undefined;
        login.abort.signal.removeEventListener("abort", onEnd);
        promptSignal?.removeEventListener("abort", onPromptAbort);
      };
      const onEnd = () => {
        stop();
        reject(cancelled());
      };
      const onPromptAbort = () => {
        stop();
        emit(login, { kind: "waiting", message: "已经收到授权，正在完成登录…" });
        reject(cancelled());
      };
      login.abort.signal.addEventListener("abort", onEnd, { once: true });
      promptSignal?.addEventListener("abort", onPromptAbort, { once: true });
      login.pending = accept;
      emit(login, step);
    });
  }

  // pi 的提问：文本和密钥是一步 `prompt`，选项是 `select`，要粘贴回来的地址和前面的授权链接合成一步 `open-url`。
  function prompt(login: Login, question: AuthPrompt): Promise<string> {
    const message = login.note ? `${login.note}\n\n${question.message}` : question.message;
    login.note = undefined;
    if (question.type === "select") {
      // 网页回答的是选项的原文，pi 要的是选项的 id。
      const labels = question.options.map((option) =>
        option.description ? `${option.label}（${option.description}）` : option.label,
      );
      const step: LoginStep = { kind: "select", message, options: labels };
      return ask(login, step, (value) => question.options[labels.indexOf(value)]?.id);
    }
    if (question.type === "manual_code" && login.url) {
      const step: LoginStep = { kind: "open-url", message, url: login.url, pasteBack: true };
      return ask(login, step, filled, question.signal);
    }
    const secret = question.type === "secret";
    const step: LoginStep = {
      kind: "prompt",
      message,
      secret,
      ...(question.placeholder !== undefined && { placeholder: question.placeholder }),
    };
    // 普通的文本可以留空（如 GitHub 企业版的域名，留空就是 github.com）；密钥和粘贴回来的内容不能是空的。
    return ask(login, step, question.type === "text" ? (value) => value : filled, question.signal);
  }

  function notify(login: Login, event: AuthEvent) {
    if (event.type === "auth_url") {
      login.url = event.url;
      const message = event.instructions ?? "在浏览器里打开这个链接，完成授权。";
      emit(login, { kind: "open-url", message, url: event.url, pasteBack: false });
    } else if (event.type === "device_code") {
      emit(login, { kind: "device-code", url: event.verificationUri, code: event.userCode });
    } else if (event.type === "info") {
      const links = (event.links ?? []).map((l) => (l.label ? `${l.label}：${l.url}` : l.url));
      login.note = [event.message, ...links].join("\n");
      emit(login, { kind: "waiting", message: login.note });
    } else emit(login, { kind: "waiting", message: event.message });
  }

  async function run(
    login: Login,
    provider: PiProvider,
    methods: AuthMethod[],
    given?: AuthMethod,
  ) {
    try {
      const method =
        given ??
        (methods.length === 1
          ? methods[0]!
          : await ask(login, chooseStep(provider, methods), (v) => methods.find((m) => m === v)));
      const interaction: AuthInteraction = {
        signal: login.abort.signal,
        prompt: (question) => prompt(login, question),
        notify: (event) => notify(login, event),
      };
      await models
        .login(provider.id, method === "oauth" ? "oauth" : "api_key", interaction, {
          // OpenAI 的账号登录要一个固定的设备标识；用 pi 自己的设置文件存，和终端里的 `minibot auth` 是同一个。
          getDeviceId: () => {
            const dir = dirs.get(models) ?? piDir;
            return SettingsManager.create(dir, dir).getOrCreateDeviceId();
          },
        })
        .catch((error: unknown) => {
          // 凭证已经存好，只是 pi 的快照没更新成功；列表和校验每次都会重新刷新，按成功处理。
          if (!(error instanceof CredentialSynchronizationError)) throw error;
          console.error(`${provider.id} 的凭证已保存，但刷新接入状态出错：`, error);
        });
      const message =
        method === "oauth"
          ? `已经用账号登录 ${provider.name}。${provider.auth.oauth?.signedInLabel ?? ""}`
          : `已经保存 ${provider.name} 的 API key。它是否有效，要到 Bot 第一次调用模型时才知道。`;
      end(login, { kind: "done", message });
      // 取消、超时和 pi 存凭证正好同时发生时，这次接入已经以 error 结束，但凭证其实存下了：仍然要通知。
      try {
        hooks.connected(provider.id);
      } catch (error) {
        console.error("通知模型已接入出错：", error);
      }
    } catch (error) {
      fail(login, explain(provider, error));
    }
  }

  return {
    /**
     * 发起一次接入，立即返回，之后的每一步经 `hooks.send` 发出。发起前调用方要确认这个登录会话有在线的网页连接。
     * 同一个 `loginId` 还在进行时再发起（网页重试请求）：不重新开始，只把最近的一步重发一遍。
     * @param sessionId 发起者的登录会话，之后只认它发来的回答和取消
     * @returns 被拒绝的情况：没有这个 provider、它不能在网页里接入、不支持指定的方式、`loginId` 已经被别的接入用过或已经结束
     */
    start(sessionId: string, providerId: string, body: StartLoginBody): LoginStart {
      const provider = models.getProvider(providerId);
      if (!provider) return { ok: false, status: 404, reason: "没有这个 provider" };
      const methods = authMethods(provider);
      if (methods.length === 0) {
        const reason = `${provider.name} 不能在网页里接入：它用的是 server 那台机器上的环境变量或 models.json`;
        return { ok: false, status: 409, reason };
      }
      if (body.method && !methods.includes(body.method)) {
        const name = body.method === "oauth" ? "账号登录" : " API key ";
        return { ok: false, status: 400, reason: `${provider.name} 不支持用${name}接入` };
      }

      const same = live.get(body.loginId);
      if (same) {
        if (same.sessionId !== sessionId || same.providerId !== providerId)
          return { ok: false, status: 409, reason: "这个 loginId 正被另一次接入使用" };
        if (same.step) emit(same, same.step);
        return { ok: true };
      }
      if (finished.has(body.loginId))
        return { ok: false, status: 409, reason: "这次接入已经结束了，重试要重新发起" };

      for (const other of live.values())
        if (other.providerId === providerId)
          fail(other, `${provider.name} 的接入被重新发起了，这一次已经取消。`);

      const login: Login = {
        sessionId,
        loginId: body.loginId,
        providerId,
        abort: new AbortController(),
        ended: false,
      };
      login.timer = setTimeout(() => {
        const minutes = Math.round(timeoutMs / 60_000);
        fail(login, `这次接入超过 ${minutes} 分钟没有完成，已经取消。要接入请重新发起。`);
      }, timeoutMs);
      // 只剩这个定时器时不拦着进程退出。
      login.timer.unref();
      live.set(login.loginId, login);
      void run(login, provider, methods, body.method);
      return { ok: true };
    },

    /** 网页对当前这一步的回答。不是发起者发来的、这次接入已经结束、现在没有在等回答、回答不是给出的选项之一时，都直接丢掉。 */
    answer(sessionId: string, loginId: string, value: string): void {
      const login = live.get(loginId);
      if (login?.sessionId === sessionId) login.pending?.(value);
    },

    /** 取消一次接入，它以 `error` 结束。不是发起者发来的、已经结束的直接丢掉。 */
    cancel(sessionId: string, loginId: string): void {
      const login = live.get(loginId);
      if (login?.sessionId === sessionId) fail(login, "已经取消接入。");
    },

    /** 一个登录会话的网页连接全断了（关了网页、登出）：它发起的接入都结束，之后的步骤没有人能看到，也没有人能回答。 */
    dropSession(sessionId: string): void {
      for (const login of live.values())
        if (login.sessionId === sessionId)
          fail(login, "网页和 server 的连接断开了，这次接入已经取消。");
    },

    /**
     * 退出一个 provider：删掉 server 上存的它的凭证（网页或 `minibot auth` 登录存下的）。它进行中的接入先以 `error` 结束：
     * pi 把退出排在同一个 provider 的登录后面，不结束就一直等。
     * @returns 被拒绝的情况：没有这个 provider；它没有接入；它靠环境变量或 `models.json` 接入，没有可删的凭证
     */
    logout(providerId: string): Promise<LogoutResult> {
      return logoutProvider(models, providerId, () => {
        for (const login of live.values())
          if (login.providerId === providerId)
            fail(login, "这个 provider 被退出了，这次接入已经取消。");
      });
    },
  };
}

/**
 * 退出一个 provider 的结果。成功时 `connected` 是删掉凭证之后它是否仍然已接入（环境变量里还有 key 时仍然是）。
 * 被拒绝时 `status` 是该用的 HTTP 状态码，`reason` 是可以直接显示给用户的原因。
 */
export type LogoutResult =
  | { ok: true; connected: boolean }
  | { ok: false; status: 404 | 409; reason: string };

// `beforeDelete` 在确认有凭证可删之后、交给 pi 删除之前调用。
async function logoutProvider(
  models: Models,
  providerId: string,
  beforeDelete: () => void,
): Promise<LogoutResult> {
  const provider = models.getProvider(providerId);
  if (!provider) return { ok: false, status: 404, reason: "没有这个 provider" };
  const stored = await models.listCredentials();
  if (!stored.some((credential) => credential.providerId === providerId)) {
    await sync(models);
    const status = models.getProviderAuthStatus(providerId);
    if (!status.configured)
      return { ok: false, status: 409, reason: `${provider.name} 还没有接入，不用退出` };
    const where =
      status.source === "models_json_key" || status.source === "models_json_command"
        ? "它是在 server 数据目录的 pi/models.json 里配置的，要停用它，改这个文件里它的 apiKey。"
        : `它用的是 server 那台机器的环境里的凭证${status.label ? `（${status.label}）` : ""}，要停用它，去掉对应的环境变量再重启 server。`;
    return {
      ok: false,
      status: 409,
      reason: `${provider.name} 不能在网页里退出：server 上没有存它的凭证。${where}`,
    };
  }
  beforeDelete();
  await models.logout(providerId).catch((error: unknown) => {
    // 凭证已经删掉，只是 pi 的快照没更新成功；下面马上会再刷新一遍。
    if (!(error instanceof CredentialSynchronizationError)) throw error;
  });
  await sync(models);
  return { ok: true, connected: models.hasConfiguredAuth(providerId) };
}

/**
 * 进程退出前调用：等 pi 正在写的凭证写完。账号登录的令牌刷新后旧的那个就作废了，新的没写进文件就退出，
 * 下次启动手里只有作废的令牌。最多等 `limitMs`。
 */
export function settleCredentials(models: Models, limitMs = 3000): Promise<void> {
  return Promise.race([
    models.settleCredentialWrites().catch(() => {}),
    new Promise<void>((done) => setTimeout(done, limitMs).unref()),
  ]);
}

// ---- 终端命令 minibot auth ----

/**
 * 执行 pi 自己的 `auth` 命令，是 `minibot auth` 实际做事的一步。调用的是 pi-coding-agent 导出的 `main`，也就是 `pi` 命令本身，
 * 不起子进程；登录过程中的提示是 pi 输出的英文原文，直接打印到终端，失败时由 pi 设置 `process.exitCode`。
 * 副作用：把环境变量 `PI_CODING_AGENT_DIR` 设成 `piDir`，凭证写进 server 读的那个目录，不碰这台机器上 pi 自己的 `~/.pi`。
 * pi 的 `--agent-dir` 会把凭证目录改到别处，调用方要先拒绝它。
 * @param args `auth` 后面的参数，原样交给 pi
 */
export async function runPiAuth(args: string[]): Promise<void> {
  // pi 每次用到凭证目录时才读这个环境变量，不在加载时记下，所以加载 pi 之后再设也有效。
  process.env.PI_CODING_AGENT_DIR = piDir;
  // 第一个参数固定是 auth：pi 的 main 只有在这时才不会进入它自己的对话界面。
  await piMain(["auth", ...args]);
}

// ---- 主机 runner 不该继承的环境变量 ----

/**
 * 找出环境变量里被 pi 当成模型凭证的那些，主机 runner 不应该继承它们（PRD M-2：机器上没有任何模型凭证）。
 *
 * 名字不在这里列，而是问 pi：对每个 provider 调它自己判断「环境里有没有凭证」的函数，记下它读了哪些有值的变量；
 * 再把这些变量当作不存在重新问，直到它读不到新的有值变量为止。这样一个 provider 认的几个变量（排在后面的备用变量、
 * 要成对出现的访问密钥）都能问出来，`models.json` 里 `apiKey` 引用的变量也在内。
 * 同一批函数也会读项目、地区这类不是密钥的变量（如 `GOOGLE_CLOUD_PROJECT`），它们也在结果里。
 * @param env 要检查的环境变量，默认是当前进程的
 * @returns 变量名，只含 `env` 里有值的
 */
export async function credentialEnvNames(
  models: Models,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const names = new Set<string>();
  const signal = new AbortController().signal;
  for (const provider of models.getProviders()) {
    const auth = provider.auth.apiKey;
    if (!auth) continue;
    for (let found = true; found;) {
      found = false;
      // 这一轮新读到的变量，这一轮自己还看得到（成对的变量要第一个有值才会读第二个），下一轮才当作不存在。
      const hidden = new Set(names);
      const ctx: AuthContext = {
        env: async (name) => {
          const value = env[name];
          if (hidden.has(name) || typeof value !== "string" || value.trim() === "")
            return undefined;
          found = true;
          names.add(name);
          return value;
        },
        // 云厂商的凭证文件当作存在，让判断继续往下读后面的变量。
        fileExists: async () => true,
      };
      try {
        // 有 `check` 的用 `check`：它保证没有副作用，`resolve` 可能会执行 `models.json` 里配置的命令。
        await (auth.check ? auth.check({ ctx, signal }) : auth.resolve({ ctx, signal }));
      } catch {
        // 判断过程出错（如 models.json 里引用的变量缺了一个）：这一轮读到的变量已经记下了，不影响结果
      }
    }
  }
  return [...names];
}

// ---- 模型转发 ----

/**
 * 按 `provider/id` 查模型，转成下发给 runner 的元数据。去掉 `headers`：自定义模型可能把密钥写在里面。
 * 只看模型在不在 pi 的目录里，不看它的 provider 有没有接入：凭证在任务执行中也可能被退出，
 * 没有凭证的请求由 `streamHandler` 拒绝。要在派发任务之前就给出原因，先调 `modelProblem`。
 * @returns 找不到时返回 `undefined`
 */
export function findJobModel(models: ModelRuntime, ref: string): JobModel | undefined {
  const slash = ref.indexOf("/");
  const model = models.getModel(ref.slice(0, slash), ref.slice(slash + 1));
  if (!model) return undefined;
  const { headers: _headers, ...rest } = model;
  return rest;
}

/**
 * 一个有效的任务令牌对应的内容。普通请求使用固定的 `session` 做路由和提示词缓存。
 * 含个人电脑截图的请求另用一次性编号。`onUsage` 在一次请求结束时（成功或失败）
 * 收到上游报告的用量，由调用方按任务累计。
 */
export type StreamGrant = {
  session: string;
  model: Pick<JobModel, "provider" | "id">;
  onUsage: (usage: Usage) => void;
};

type ClaimComputerImage = (token: string, call: string, digest: string, mime: string) => boolean;

// 先核对整次请求，再消耗唯一的截图许可。工具结果中的文字占位和成员主动上传的附件不消耗许可。
function computerImage(messages: Context["messages"]) {
  let shot: { call: string; digest: string; mime: string } | undefined;
  for (const message of messages) {
    if (message?.role !== "toolResult") continue;
    if (typeof message.toolName !== "string") return false;
    if (!singleRequestToolOutput(message.toolName)) continue;
    if (!Array.isArray(message.content)) return false;
    for (const part of message.content) {
      if (part?.type !== "image") continue;
      if (
        shot ||
        message.toolName !== "computer" ||
        message.isError ||
        !message.toolCallId ||
        typeof message.toolCallId !== "string" ||
        (part.mimeType !== "image/png" && part.mimeType !== "image/jpeg") ||
        typeof part.data !== "string" ||
        !part.data ||
        part.data.length > 4 * Math.ceil(COMPUTER_IMAGE_MAX / 3)
      )
        return false;
      const bytes = Buffer.from(part.data, "base64");
      if (bytes.length > COMPUTER_IMAGE_MAX || bytes.toString("base64") !== part.data) return false;
      shot = {
        call: message.toolCallId,
        mime: part.mimeType,
        digest: createHash("sha256").update(bytes).digest("hex"),
      };
    }
  }
  return shot;
}

/**
 * 生成 `POST /api/stream` 的处理函数。
 * @param authorize 用任务令牌查出这次请求属于哪个会话、用量记在哪；令牌无效或任务已结束时返回 `undefined`，响应 401
 * @param claimComputerImage 发图前按任务、调用编号及图片摘要领取一次授权。省略时不转发个人电脑截图。
 * @returns 收 `Request` 返回 `Response` 的函数。请求体不对响应 400；模型的 provider 没有接入响应 502；
 *   上游的失败作为流里的 `error` 事件返回。
 *   客户端断开时取消上游请求。
 */
export function streamHandler(
  models: ModelRuntime,
  authorize: (token: string) => StreamGrant | undefined,
  claimComputerImage?: ClaimComputerImage,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    const grant = authorize(token);
    if (!grant) return Response.json({ error: "任务令牌无效或任务已结束" }, { status: 401 });

    const body = await req.json().catch(() => undefined);
    const ref = body?.model;
    if (
      typeof ref?.provider !== "string" ||
      typeof ref?.id !== "string" ||
      !Array.isArray(body?.context?.messages)
    )
      return Response.json({ error: "请求体缺少 model 或 context" }, { status: 400 });
    if (ref.provider !== grant.model.provider || ref.id !== grant.model.id)
      return Response.json({ error: "当前任务没有获准使用这个模型" }, { status: 403 });
    const model = models.getModel(ref.provider, ref.id);
    if (!model)
      return Response.json(
        { error: `server 上没有模型 ${ref.provider}/${ref.id}` },
        { status: 400 },
      );
    // 没有凭证时 pi 的报错是英文的。这里先查一遍（只看本机的凭证和环境变量，不联网），原因会原样出现在 Bot 的回复里。
    if (!(await models.checkAuth(model.provider).catch(() => undefined))) {
      const name = models.getProvider(model.provider)?.name ?? model.provider;
      const error = `${name} 还没有接入（或者已经退出），模型 ${ref.provider}/${ref.id} 现在用不了。在网页的设置里接入 ${name} 后再试`;
      return Response.json({ error }, { status: 502 });
    }

    const abort = new AbortController();
    req.signal.addEventListener("abort", () => abort.abort());
    // 请求体来自 runner 的 pi，context 已经是规范化后的消息列表，不带 systemPrompt 和 tools，再规范化一次不会变。
    const context: Context = { messages: body.context.messages };
    const shot = computerImage(context.messages);
    if (
      shot === false ||
      (shot &&
        (req.signal.aborted ||
          !model.input?.includes("image") ||
          !claimComputerImage?.(token, shot.call, shot.digest, shot.mime)))
    )
      return Response.json({ error: "电脑截图未获授权或已失效，请重新确认" }, { status: 403 });
    let events: AsyncIterator<AssistantMessageEvent>;
    try {
      const options: SimpleStreamOptions = {
        ...pickOptions(body.options),
        sessionId: grant.session,
        signal: abort.signal,
      };
      if (shot) {
        // 部分上游要求会话编号。单次编号避免把图片带入普通会话的续传或缓存。
        options.sessionId = randomBytes(16).toString("hex");
        options.maxRetries = 0;
        options.disableContinuation = true;
        options.cacheRetention = "none";
        options.transport = "sse";
        delete options.samplingParams;
      }
      events = models.streamSimple(model, context, options)[Symbol.asyncIterator]();
    } catch (error) {
      // 没有凭证时 pi 同步抛错，这时还没开始写流，可以直接返回错误状态码。
      return Response.json({ error: (error as Error).message }, { status: 502 });
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await events.next();
        if (next.done) return controller.close();
        const event = next.value;
        if (event.type === "done") grant.onUsage(event.message.usage);
        if (event.type === "error") grant.onUsage(event.error.usage);
        const out = toProxyEvent(event);
        if (out) controller.enqueue(encoder.encode(`data: ${JSON.stringify(out)}\n\n`));
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
    });
  };
}

// 只转发影响生成结果的选项。headers、metadata 这类会原样发给上游的字段不收；sessionId 由 server 按任务定，也不收。
function pickOptions(options: unknown): SimpleStreamOptions {
  if (typeof options !== "object" || options === null) return {};
  const o = options as Record<string, unknown>;
  const keys = [
    "temperature",
    "samplingParams",
    "maxTokens",
    "reasoning",
    "cacheRetention",
    "thinkingBudgets",
    "maxRetryDelayMs",
  ] as const;
  return Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
}

/**
 * 把 pi 的事件转成 `streamProxy` 认的格式（pi-agent-core 的 `ProxyAssistantMessageEvent`）：去掉 `partial`，
 * 签名和工具调用的 id、名称从 `partial` 里取出来单独放。
 */
function toProxyEvent(event: AssistantMessageEvent): object | undefined {
  switch (event.type) {
    case "start":
      return { type: "start" };
    case "text_start":
    case "thinking_start":
      return { type: event.type, contentIndex: event.contentIndex };
    case "text_delta":
    case "thinking_delta":
    case "toolcall_delta":
      return { type: event.type, contentIndex: event.contentIndex, delta: event.delta };
    case "text_end": {
      const block = event.partial.content[event.contentIndex];
      const signature = block?.type === "text" ? block.textSignature : undefined;
      return { type: event.type, contentIndex: event.contentIndex, contentSignature: signature };
    }
    case "thinking_end": {
      const block = event.partial.content[event.contentIndex];
      const signature = block?.type === "thinking" ? block.thinkingSignature : undefined;
      return { type: event.type, contentIndex: event.contentIndex, contentSignature: signature };
    }
    case "toolcall_start": {
      const block = event.partial.content[event.contentIndex];
      if (block?.type !== "toolCall") return undefined;
      return {
        type: event.type,
        contentIndex: event.contentIndex,
        id: block.id,
        toolName: block.name,
      };
    }
    case "toolcall_end":
      return { type: event.type, contentIndex: event.contentIndex, toolCall: event.toolCall };
    case "done":
      return { type: "done", reason: event.reason, usage: event.message.usage };
    case "error":
      return {
        type: "error",
        reason: event.reason,
        errorMessage: event.error.errorMessage,
        usage: event.error.usage,
      };
  }
}

/** 独立的单轮文本建议不带工具和对话历史。上游中断时不返回半截建议。 */
export async function suggestText(
  models: Models,
  ref: string,
  systemPrompt: string,
  content: string,
) {
  const problem = await modelProblem(models, ref);
  if (problem) throw new AppError("invalid", problem);
  const slash = ref.indexOf("/");
  const model = models.getModel(ref.slice(0, slash), ref.slice(slash + 1));
  if (!model) throw new AppError("invalid", "找不到 Bot 选用的模型");
  try {
    const stream = models.streamSimple(
      model,
      { systemPrompt, messages: [{ role: "user", content, timestamp: Date.now() }] },
      { signal: AbortSignal.timeout(90000), maxRetries: 0 },
    );
    for await (const event of stream) {
      if (event.type === "done" && event.reason === "stop") {
        const result = event.message.content
          .flatMap((item) => (item.type === "text" ? [item.text] : []))
          .join("")
          .trim();
        if (result) return result;
      }
    }
  } catch {
    throw new AppError("invalid", "模型请求失败，请检查模型接入后重试");
  }
  throw new AppError("invalid", "没有收到完整建议，请缩小选区后重试");
}
