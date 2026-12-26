# Cloudflare Tunnel 和公网切换

## 复用原域名

先从源机实际进程的 `--config` 找到对应隧道，核对域名、隧道 ID、源站端口和凭证类型。新机即使已经登录 Cloudflare 或正在运行 cloudflared，也要核实其服务是否属于本实例。保留其他隧道、默认配置、DNS 和指标端口。

本次使用本地管理的命名隧道。沿用原隧道和已有 DNS 路由，只通过 SSH 传输这个隧道的连接凭证 JSON，权限设为 400 或 600。无需复制账号级 cert.pem。远程管理的隧道按已有方式使用受限令牌，避免在命令行或日志中显示。缺凭证时先核实账号和权限，不擅自更换 DNS。

示例配置放在 `$BASE/cloudflared/minibot.yml`。替换实际 ID、绝对路径、域名和空闲端口。下例使用 HTTP/2，适合原环境 UDP 7844 不稳定的情况。服务端使用相同的 `MINIBOT_URL=https://bot.example.com`，同机回源时绑定 `HOST=127.0.0.1`。

```yaml
tunnel: TUNNEL_ID
credentials-file: /Volumes/data/minibot/cloudflared/connector.json
protocol: http2
metrics: 127.0.0.1:20243
ingress:
  - hostname: bot.example.com
    service: http://127.0.0.1:3080
  - service: http_status:404
```

```bash
CF="$BASE/bin/cloudflared"
CONFIG="$BASE/cloudflared/minibot.yml"
"$CF" tunnel --config "$CONFIG" ingress validate
"$CF" tunnel --config "$CONFIG" ingress rule "$MINIBOT_URL/api/health"
```

核对命中的源站。恢复的数据库和主机身份验证通过后，确认旧机连接器已停，再启动新机专用任务。新装时不要把未初始化的管理员设置页面放到公网。不要将两份独立数据库同时挂到同一域名下。

## 分层验证

1. 新机直连 `http://127.0.0.1:3080/api/health` 预期 HTTP 200 且 JSON 的 ok 为 true。看 server 日志里主机 runner 已连接。
2. 专用指标端口的 `/ready` 要返回 HTTP 200 且 readyConnections 大于 0。只看 PID 无法判断是否连上边缘节点。
3. 断开临时 SSH 连接，从源机或其他外部网络请求公网首页、首页实际引用的 JS、`/api/health` 和 `/api/session`。验证 HTTPS 证书和响应正文，避免只看到缓存页。恢复过账号的实例无登录 Cookie 时应返回 signedOut。如果意外进入首次设置，立即撤下新公网入口并核查目标库。
4. 公网 1033 时先看目标隧道的 `/ready` 和日志。若本机正常、连接数为零，查 DNS、网络、7844 连接和 TLS 超时。代理开启 Fake-IP 时，比较当前 `region1.v2.argotunnel.com`、`region2.v2.argotunnel.com` 的解析结果和失败日志的地址。地址变化只是线索。确认原因后，在授权范围内只重启本实例的 tunnel 并复测。连接正常却出现 502 时核对 ingress 命中、回源端口和监听地址。不要顺手修改全机代理。
5. 若 `/ready` 有连接但公网仍报 1033，用 `lsof -nP -iTCP:20243 -sTCP:LISTEN` 核对指标端口的 PID，追溯它的父进程和实际加载的配置。核对 Cloudflare 中域名路由指向的隧道 ID、配置的 tunnel 和凭证中的 TunnelID，确认三者一致。只报告是否匹配。不要输出凭证、带令牌的完整命令行或把其他隧道的连接数算进来。
