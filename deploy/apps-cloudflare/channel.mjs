/**
 * 每条 WebSocket 只接收一个用本次挑战签名的操作。执行中只能沿原连接请求应用能力，
 * 不接受外部回调地址。连接结束后立即拒绝还没完成的回调。
 */

const encoder = new TextEncoder();
const maxBytes = 5 * 1024 * 1024;

async function decode(key, nonce, text) {
  const split = text.indexOf("\n");
  if (split !== 44) throw new Error("auth");
  const signature = Uint8Array.from(atob(text.slice(0, split)), (char) => char.charCodeAt(0));
  const payload = text.slice(split + 1);
  if (!(await crypto.subtle.verify("HMAC", key, signature, encoder.encode(nonce + "\n" + payload))))
    throw new Error("auth");
  const command = JSON.parse(payload);
  if (!/^[a-z0-9-]{1,80}$/.test(command.appId)) throw new Error("invalid");
  return command;
}

/** 调用方拥有升级后的连接。execute 不得把真实的凭证、异常、存储接口交给应用。 */
export async function serve(socket, token, clientNonce, execute) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

  const nonce = crypto.randomUUID();
  const callbacks = new Map();
  let sequence = 0;
  let ready = false;
  let closed = false;
  let timer = setTimeout(() => stop("auth"), 8000);

  function send(value) {
    const text = JSON.stringify(value);
    if (encoder.encode(text).byteLength > maxBytes) throw new Error("large");
    socket.send(text);
  }

  function stop(code, value) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    for (const callback of callbacks.values()) callback.reject(new Error("连接已关闭"));
    callbacks.clear();
    if (socket.readyState !== 1) return;
    try {
      send(code ? { type: "error", code } : { type: "done", value });
    } catch {
      // 写响应失败时只关闭这条通道，不把异常或请求内容记入日志。
    } finally {
      socket.close(1000);
    }
  }

  function invoke(operation, args) {
    if (closed || ++sequence > 64) throw new Error("本次调用已结束或超出次数");
    const id = sequence;
    return new Promise((resolve, reject) => {
      send({ type: "invoke", id, input: { operation, args } });
      callbacks.set(id, { resolve, reject });
    });
  }

  async function receive(text) {
    if (closed) return;
    if (typeof text !== "string" || encoder.encode(text).byteLength > maxBytes)
      return stop("large");
    if (ready) {
      const result = JSON.parse(text);
      const callback = callbacks.get(result.id);
      if (!callback) return stop("invalid");
      callbacks.delete(result.id);
      if (result.error) callback.reject(new Error(result.error));
      else callback.resolve(result.value);
      return;
    }
    // 收到首条消息立即消耗挑战，签名验证过程中也不能重用。
    ready = true;
    const command = await decode(key, nonce, text);
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => stop("timeout"), 29000);
    try {
      const value = await execute(command, invoke);
      stop(null, value ?? null);
    } catch (error) {
      if (error.message === "large" || error.message === "mismatch") stop(error.message);
      else stop(command.type === "run" ? "runtime" : "storage");
    }
  }

  socket.addEventListener("message", (event) => {
    void receive(event.data).catch(() => stop("auth"));
  });
  socket.addEventListener("close", () => stop("closed"));
  socket.addEventListener("error", () => stop("closed"));
  const proof = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode("gateway\n" + clientNonce + "\n" + nonce),
  );
  send({ type: "challenge", nonce, proof: btoa(String.fromCharCode(...new Uint8Array(proof))) });
}
