/**
 * 外部链接按随机令牌查找，可另外要求口令或登录。每次读取、提交都检查期限和撤销状态。
 * 访问者标识派生自链接与独立的浏览器密钥，不接受客户端指定的成员或回执 ID。
 */
import { checkCommand } from "@minibot/doc";
import type { z } from "zod";
import type { ApiBody, DocShare, shareSchema, SharedPage } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { hashPassword, hashToken, newToken, verifyPassword } from "#features/account/passwords.ts";
import { actionRepo } from "./actions.repository.ts";
import { receipt, type ActionsService } from "./actions.service.ts";
import { dataRepo } from "./data.repository.ts";
import { docRepo } from "./docs.repository.ts";
import { freezeScope, projectShare } from "./projection.ts";
import { shareRepo, type ShareRecord } from "./shares.repository.ts";
import { active, digest, validate } from "./validation.ts";

function present(row: ShareRecord): DocShare {
  return {
    id: row.id,
    label: row.label,
    roots: row.scope.roots,
    actions: Object.keys(row.scope.actions),
    protected: !!row.passwordHash,
    requireLogin: row.requireLogin,
    seq: row.seq,
    expiresAt: row.expiresAt?.getTime() ?? null,
    revokedAt: row.revokedAt?.getTime() ?? null,
    createdAt: row.createdAt.getTime(),
  };
}

function current(row?: ShareRecord): asserts row is ShareRecord {
  if (!row || row.revokedAt || (row.expiresAt && row.expiresAt.getTime() <= Date.now()))
    throw new AppError("gone", "此分享链接已失效");
}

/** 登录成员管理链接，持链接访问者仅能使用已授权的读取和提交。 */
export function createSharesService(db: Db, actions: ActionsService) {
  const attempts = new Map<string, { at: number; count: number }>();
  async function authenticate(
    token: string,
    input: ApiBody<"POST /api/shared/:token">,
    member?: string,
  ) {
    const row = await shareRepo.find(db, hashToken(token));
    current(row);
    if (row.requireLogin && !member) throw new AppError("unauthenticated", "请先登录团队账号");
    if (row.passwordHash) {
      if (!input.password) throw new AppError("unauthenticated", "请输入访问口令");
      const prior = attempts.get(row.id);
      if (prior && prior.at > Date.now() - 60000 && prior.count >= 10)
        throw new AppError("too-many", "口令尝试过多，请稍后再试");
      if (attempts.size > 1000)
        for (const [key, value] of attempts)
          if (value.at < Date.now() - 60000) attempts.delete(key);
      attempts.set(row.id, {
        at: Date.now(),
        count: (prior && prior.at > Date.now() - 60000 ? prior.count : 0) + 1,
      });
      if (!(await verifyPassword(input.password, row.passwordHash)))
        throw new AppError("unauthenticated", "访问口令不正确");
      attempts.delete(row.id);
    }
    const actor = "guest-" + digest([row.id, row.requireLogin ? member : input.visitor]);
    return { row, actor };
  }

  return {
    async create(id: string, options: z.infer<typeof shareSchema>) {
      if (options.seq && options.actions.length)
        throw new AppError("invalid", "历史报告不能执行操作");
      if (
        options.expiresAt &&
        (options.expiresAt <= Date.now() || !Number.isFinite(new Date(options.expiresAt).getTime()))
      )
        throw new AppError("invalid", "有效期需要晚于当前时间");
      const token = newToken(),
        passwordHash = options.password ? await hashPassword(options.password) : null;
      return db.transaction(async (tx) => {
        const doc = await docRepo.get(tx, id, true);
        active(doc);
        if (options.expectedSeq !== undefined && options.expectedSeq !== (options.seq ?? doc.seq))
          throw new AppError("conflict", "文档已更新，请核对当前分享范围");
        const snapshot = await docRepo.snapshot(tx, doc, options.seq);
        const ids = await dataRepo.identities(tx, id);
        const scope = freezeScope(snapshot, options, ids);
        validate(() => projectShare(snapshot, scope, ids));
        const row = await shareRepo.create(tx, {
          docId: id,
          tokenHash: hashToken(token),
          label: options.label,
          scope,
          passwordHash,
          seq: options.seq ?? null,
          requireLogin: options.requireLogin,
          expiresAt: options.expiresAt ? new Date(options.expiresAt) : null,
        });
        return { ...present(row), token };
      });
    },
    async list(id: string) {
      return (await shareRepo.list(db, id)).map(present);
    },
    async revoke(id: string, share: string) {
      await db.transaction(async (tx) => {
        await docRepo.get(tx, id, true);
        const row = await shareRepo.revoke(tx, id, share);
        if (!row) throw new AppError("not-found", "没有有效的分享链接");
        await actionRepo.revoke(tx, share);
      });
    },
    async open(
      token: string,
      input: ApiBody<"POST /api/shared/:token">,
      member?: string,
    ): Promise<SharedPage> {
      const { row, actor } = await authenticate(token, input, member);
      return db.transaction(
        async (tx) => {
          current(await shareRepo.find(tx, row.tokenHash));
          const doc = await docRepo.get(tx, row.docId);
          active(doc);
          const allowed = Object.keys(row.scope.actions);
          const response: SharedPage = {
            receipts: (await actionRepo.list(tx, row.docId, { actor })).map((item) =>
              receipt(item, actor),
            ),
            readonly: !!row.seq || !allowed.length,
            allowed,
            disabled: [],
          };
          if (input.since !== (row.seq ?? doc.seq)) {
            const snapshot = await docRepo.snapshot(tx, doc, row.seq ?? undefined);
            const ids = row.seq ? row.scope.sources : await dataRepo.identities(tx, row.docId);
            response.snapshot = validate(() => projectShare(snapshot, row.scope, ids));
          }
          return response;
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },
    async submit(
      token: string,
      input: ApiBody<"POST /api/shared/:token/request">,
      member?: string,
    ) {
      const { row, actor } = await authenticate(token, input, member);
      const { intent } = input;
      if (
        row.seq ||
        !Object.hasOwn(row.scope.actions, intent.request) ||
        !row.scope.nodes.includes(intent.nodeId)
      )
        throw new AppError("invalid", "链接未开放该操作");
      return actions.submit(row.docId, intent, {
        actor,
        shareId: row.id,
        authorize: async (tx, snapshot) => {
          current(await shareRepo.find(tx, row.tokenHash, true));
          const ids = await dataRepo.identities(tx, row.docId);
          const projected = validate(() => projectShare(snapshot, row.scope, ids));
          if (projected.nodes[intent.nodeId]?.props.request !== intent.request)
            throw new AppError("invalid", "操作不在分享范围内");
          validate(() => checkCommand(projected, intent.nodeId, intent.inputs, intent.rowId));
        },
      });
    },
  };
}
