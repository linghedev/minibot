/**
 * 扫码授权仅对发起人有效。超时、替换和取消都会终止后台轮询，网页拿不到设备码或 App Secret。
 */
import { randomUUID } from "node:crypto";
import {
  imCredentialsSchema,
  type ScanPlatform,
  type ImScan,
  type ImApp,
  type ImCredentials,
} from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import { registerDevice } from "./device.ts";

type Scan = {
  botId: string;
  memberId: string;
  control: AbortController;
  result?: ImCredentials;
  verify?: (pin: string) => void;
  error?: string;
  installing?: Promise<ImApp>;
  expiresAt: number;
};

/** 扫码完成后由网页轮询触发一次保存。 */
export function createScans(
  save: (botId: string, c: ImCredentials, memberId: string) => Promise<ImApp>,
) {
  const scans = new Map<string, Scan>();
  function cancel(id: string, memberId: string) {
    const scan = scans.get(id);
    if (scan?.memberId !== memberId) return;
    scans.delete(id);
    scan.control.abort();
  }
  function start(botId: string, memberId: string, platform: ScanPlatform) {
    for (const [id, scan] of scans) if (scan.memberId === memberId) cancel(id, memberId);
    const id = randomUUID();
    const scan: Scan = {
      botId,
      memberId,
      control: new AbortController(),
      expiresAt: Date.now() + 600000,
    };
    scans.set(id, scan);
    return new Promise<ImScan>((resolve, reject) => {
      const fail = () =>
        reject(new AppError("invalid", "暂时无法获取二维码，请刷新或更换接入方式"));
      const timeout = setTimeout(() => cancel(id, memberId), 20000);
      timeout.unref();
      scan.control.signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timeout);
          fail();
        },
        { once: true },
      );
      void registerDevice(
        platform,
        scan.control.signal,
        (qr) => {
          clearTimeout(timeout);
          const ttl = Math.min(600, qr.expireIn) * 1000;
          scan.expiresAt = Date.now() + ttl;
          const expiry = setTimeout(() => cancel(id, memberId), ttl);
          expiry.unref();
          scan.control.signal.addEventListener("abort", () => clearTimeout(expiry), { once: true });
          resolve({ id, url: qr.url, expiresAt: scan.expiresAt, interval: 2000 });
        },
        () =>
          new Promise<string>((done, cancelPin) => {
            const stop = () => cancelPin(new Error("授权已结束"));
            scan.control.signal.addEventListener("abort", stop, { once: true });
            scan.verify = (value) => {
              scan.control.signal.removeEventListener("abort", stop);
              delete scan.verify;
              done(value);
            };
          }),
      )
        .then((data) => {
          scan.result = imCredentialsSchema.parse(data);
        })
        .catch(() => {
          scan.error = "授权未完成，请刷新二维码或更换接入方式";
          fail();
        });
    });
  }
  async function poll(id: string, memberId: string) {
    const scan = scans.get(id);
    if (!scan || scan.memberId !== memberId || scan.expiresAt <= Date.now())
      throw new AppError("gone", "二维码已过期，请刷新");
    if (scan.error) throw new AppError("invalid", scan.error);
    if (!scan.result) return { needsPin: !!scan.verify };
    scan.installing ??= save(scan.botId, scan.result, memberId);
    const app = await scan.installing;
    cancel(id, memberId);
    return { app };
  }
  return {
    start,
    verify(id: string, memberId: string, pin: string) {
      const scan = scans.get(id);
      if (scan?.memberId !== memberId || !scan.verify || scan.expiresAt <= Date.now())
        throw new AppError("gone", "当前授权无需验证码或已过期");
      scan.verify(pin);
    },
    poll,
    cancel,
    close() {
      for (const [id, scan] of scans) cancel(id, scan.memberId);
    },
  };
}
