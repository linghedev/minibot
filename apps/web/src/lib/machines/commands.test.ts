import assert from "node:assert/strict";
import { test } from "node:test";
import { addMachineCommands } from "./commands.ts";

test("加机器的两种命令都带上 server 地址和加入密钥", () => {
  const commands = addMachineCommands("http://192.168.1.10:3000", "7Q2M-K9XD");
  assert.equal(
    commands.binary,
    [
      "curl -fL -o minibot-runner https://github.com/linghedev/minibot/releases/latest/download/minibot-runner-$(uname -s | tr A-Z a-z)-$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')",
      "chmod +x minibot-runner",
      "sudo ./minibot-runner \\\n  --server http://192.168.1.10:3000 \\\n  --key 7Q2M-K9XD \\\n  --install-service",
    ].join("\n"),
  );
  assert.equal(
    commands.npm,
    "curl -fL -o minibot.tgz https://github.com/linghedev/minibot/releases/latest/download/minibot.tgz\nnpm i -g ./minibot.tgz\nminibot runner \\\n  --server http://192.168.1.10:3000 \\\n  --key 7Q2M-K9XD \\\n  --install-service",
  );
});
