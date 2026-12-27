/**
 * 限量、短时的设备文件中转。设备只得到一个操作的一次性上传凭证，工作环境使用自己的任务令牌领取。
 * 不使用附件和成果存储。导入后确认、撤权、任务结束或过期都会释放字节。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DEVICE_FILE_MAX } from "@minibot/protocol";
import { AppError } from "#core/errors.ts";
import type { CallReply } from "#core/hub/hub.ts";

type Transfer = {
  jobId: string;
  key: Buffer;
  deadline: number;
  data?: Buffer;
  used: boolean;
  committed: boolean;
  timer: NodeJS.Timeout;
  cancel: AbortController;
};
const missing = () => new AppError("not-found", "没有可用的设备文件");
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest();

/** 每个 Server 一份。每台设备仅可向已获准的读操作上传一次。 */
export function createTransfers() {
  const slots = new Map<string, Transfer>();
  function discard(id: string) {
    const slot = slots.get(id);
    if (!slot) return;
    slots.delete(id);
    clearTimeout(slot.timer);
    slot.cancel.abort();
  }
  function requireSlot(id: string) {
    const slot = slots.get(id);
    if (!slot || slot.deadline <= Date.now()) throw missing();
    return slot;
  }
  return {
    reserve(id: string, jobId: string, deadline: number) {
      // 在分配任何字节前限制总并发，避免大量未完成的上传占用内存。
      if (slots.size >= 16 || slots.has(id))
        throw new AppError("too-many", "设备文件中转繁忙，请稍后再发起请求");
      const secret = randomBytes(32).toString("base64url");
      const timer = setTimeout(() => discard(id), Math.max(1, deadline - Date.now())).unref();
      slots.set(id, {
        jobId,
        key: hash(secret),
        deadline,
        used: false,
        committed: false,
        timer,
        cancel: new AbortController(),
      });
      return secret;
    },
    async upload(
      id: string,
      secret: string,
      size: number,
      stream: ReadableStream<Uint8Array> | null,
    ) {
      const slot = requireSlot(id);
      if (slot.used || !timingSafeEqual(slot.key, hash(secret))) throw missing();
      slot.used = true;
      if (
        !Number.isSafeInteger(size) ||
        size < 0 ||
        size > DEVICE_FILE_MAX ||
        (!stream && size !== 0)
      ) {
        discard(id);
        throw new AppError("invalid", "设备文件大小无效");
      }
      const reader = stream?.getReader();
      const cancel = () => void reader?.cancel().catch(() => undefined);
      slot.cancel.signal.addEventListener("abort", cancel, { once: true });
      try {
        const data = Buffer.alloc(size);
        let at = 0;
        for (;;) {
          const chunk = await reader?.read();
          if (!chunk || chunk.done) break;
          if (at + chunk.value.byteLength > size) throw missing();
          data.set(chunk.value, at);
          at += chunk.value.byteLength;
        }
        if (at !== size || requireSlot(id) !== slot) throw missing();
        slot.data = data;
      } catch {
        discard(id);
        throw missing();
      } finally {
        slot.cancel.signal.removeEventListener("abort", cancel);
        reader?.releaseLock();
      }
    },
    commit(id: string, name: string, size: number): NonNullable<CallReply["deviceFile"]> {
      const slot = requireSlot(id);
      if (slot.committed || !slot.data || slot.data.length !== size) throw missing();
      slot.committed = true;
      clearTimeout(slot.timer);
      slot.deadline = Date.now() + 60_000;
      slot.timer = setTimeout(() => discard(id), 60_000).unref();
      return { operationId: id, name, size, digest: hash(slot.data).toString("hex") };
    },
    get(id: string, jobId: string) {
      const slot = slots.get(id);
      if (!slot) throw new AppError("gone", "设备文件已领取或过期");
      if (slot.jobId !== jobId || !slot.committed || Date.now() >= slot.deadline || !slot.data)
        throw missing();
      return slot.data;
    },
    discard,
    end(jobId: string) {
      for (const [id, slot] of slots) if (slot.jobId === jobId) discard(id);
    },
  };
}
