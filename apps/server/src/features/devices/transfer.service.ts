/**
 * 限量、短时的设备文件中转。设备只得到一个操作的一次性上传凭证，工作环境使用自己的任务令牌领取。
 * 不使用附件和成果存储。导入后确认、撤权、任务结束或过期都会释放字节。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  COMPUTER_IMAGE_MAX,
  COMPUTER_IMAGE_NAME,
  DEVICE_FILE_MAX,
  computerImageDimensions,
  type DeviceOutcome,
} from "@minibot/protocol";
import { AppError } from "#core/errors.ts";
import type { CallReply } from "#core/hub/hub.ts";

type Transfer = {
  jobId: string;
  key: Buffer;
  deadline: number;
  screenshot: boolean;
  data?: Buffer;
  used: boolean;
  committed: boolean;
  timer: NodeJS.Timeout;
  cancel: AbortController;
};
const missing = () => new AppError("not-found", "没有可用的设备文件");
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest();

type Image = Extract<DeviceOutcome, { kind: "computer-image" }>;

/** 每个 Server 一份。设备仅可为获准的读操作或截图上传一次。 */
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
  function get(id: string, jobId: string) {
    const slot = slots.get(id);
    if (!slot) throw new AppError("gone", "设备文件已领取或过期");
    if (slot.jobId !== jobId || !slot.committed || Date.now() >= slot.deadline || !slot.data)
      throw missing();
    return slot.data;
  }
  return {
    reserve(id: string, jobId: string, deadline: number, screenshot = false) {
      // 在分配任何字节前限制总并发，避免大量未完成的上传占用内存。
      if (slots.size >= 16 || slots.has(id))
        throw new AppError("too-many", "设备文件中转繁忙，请稍后再发起请求");
      const secret = randomBytes(32).toString("base64url");
      const timer = setTimeout(() => discard(id), Math.max(1, deadline - Date.now())).unref();
      slots.set(id, {
        jobId,
        key: hash(secret),
        deadline,
        screenshot,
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
        size > (slot.screenshot ? COMPUTER_IMAGE_MAX : DEVICE_FILE_MAX) ||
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
    commit(
      id: string,
      name: string,
      size: number,
      image?: Image,
    ): NonNullable<CallReply["deviceFile"]> {
      const slot = requireSlot(id);
      if (slot.committed || !slot.data || slot.data.length !== size || slot.screenshot !== !!image)
        throw missing();
      if (image) {
        const dimensions = computerImageDimensions(image.mime, slot.data);
        if (
          name !== COMPUTER_IMAGE_NAME[image.mime] ||
          dimensions?.width !== image.width ||
          dimensions.height !== image.height
        )
          throw missing();
      }
      slot.committed = true;
      clearTimeout(slot.timer);
      const now = Date.now();
      slot.deadline = slot.screenshot ? Math.min(slot.deadline, now + 20_000) : now + 60_000;
      slot.timer = setTimeout(() => discard(id), slot.deadline - now).unref();
      return { operationId: id, name, size, digest: hash(slot.data).toString("hex") };
    },
    get,
    takeScreenshot(id: string, jobId: string) {
      const data = get(id, jobId);
      if (!slots.get(id)?.screenshot) throw missing();
      discard(id);
      return data;
    },
    discard,
    end(jobId: string) {
      for (const [id, slot] of slots) if (slot.jobId === jobId) discard(id);
    },
  };
}
