# 把应用后端放到 Cloudflare

这是一份独立部署的网关。选用本地运行时的团队可以跳过本页。一个 miniBot Server 配一份网关、一个私有 R2 桶和一个专用 Turso 组。只有部署者需要操作云账号。

**数据去向**　浏览器仍访问 miniBot Server。Server 验证用户、分发静态资源，主动从内网连出 WSS。选择 Cloudflare 的应用会把编译后的后端代码、业务请求、已授权操作的结果交给网关处理。创建时选择 Cloudflare 的应用把版本代码、KV 和文件保存在 R2，SQL 数据保存在 Turso Cloud。已有应用切换执行环境时只更换运行后端的位置。原数据库、KV 和文件不搬迁，仍需保留原存储连接。主站 Cookie、模型密钥、Turso 管理令牌不交给应用。Server 离线时应用也无法打开。

## 部署一次

1. 准备已开通 [Dynamic Workers](https://developers.cloudflare.com/dynamic-workers/getting-started/) 的 Workers 付费账号、R2 以及 Turso Cloud 组织和数据库组。用专用组限制网关权限。运行 [Turso CLI](https://docs.turso.tech/cli/auth/api-tokens/mint) 生成仅限该组的管理令牌。将下例中的组织和组名换成实际值，妥善保存只显示一次的令牌。

   ```sh
   turso auth api-tokens mint minibot-apps --org my-team --group minibot \
     --scope read --scope db:create --scope db:delete --scope db:mint-token
   ```

2. 进入本目录，使用 Node.js 24 或更高版本安装部署工具。在 `wrangler.jsonc` 填入组织短名 `TURSO_ORG` 和已有组名 `TURSO_GROUP`。若修改桶名，下面的创建命令要使用同一个名字。桶保持私有，禁止公开读取。

   ```sh
   npm install
   npx wrangler login
   npx wrangler r2 bucket create minibot-apps
   npm test
   npx wrangler deploy --dry-run
   npm run deploy
   ```

3. 在密码管理器生成一个全新的 64 位十六进制随机串，作为这对 Server 与网关的配对密钥。用 [Wrangler secret](https://developers.cloudflare.com/workers/configuration/secrets/) 依次输入 Turso 管理令牌和配对密钥。没有配对密钥时，网关拒绝连接。不要把这两个值写入仓库、命令参数或应用代码。

   ```sh
   npx wrangler secret put TURSO_TOKEN
   npx wrangler secret put MINIBOT_TOKEN
   ```

4. 在 miniBot Server 的服务环境里设置以下两项，重启 Server。网关地址用部署输出的 HTTPS 根地址，省略路径和查询参数。配对密钥至少 32 个字符。两个值必须同时设置。

   | Server 环境变量        | 内容                                                    |
   | ---------------------- | ------------------------------------------------------- |
   | `MINIBOT_APPS_GATEWAY` | 例如 `https://minibot-apps-gateway.example.workers.dev` |
   | `MINIBOT_APPS_TOKEN`   | 第 3 步设置的 `MINIBOT_TOKEN`                           |

5. 告诉 Bot「用 Cloudflare 托管一个测试用的任务清单，做好后发布给团队」。在应用设置里确认运行环境，打开正式版添加一条任务，再刷新核对结果。应用对外域名由 Server 的 `MINIBOT_APPS_DOMAIN` 单独控制。网关地址仅供 Server 连接，直接用浏览器访问时应返回 404。反向代理需要允许 `/v1/apps` 的 WebSocket 升级，不支持重定向。

## 运维与费用

- 双方用一次性挑战和签名核对配对密钥。只有 Server 确认网关身份后才会发送业务内容。网关仅通过当前请求的连接调用 Server 已授权的能力。应用直接联网默认关闭。每次调用最多 64 次能力请求，业务请求体最多 512 KB，响应最多 2 MB，连接超时 30 秒。发生超时时操作可能已提交，检查状态后再试。
- 按部署批次、应用、版本、代码摘要和成员区分运行缓存。匿名请求每次单独加载。预览用单独的数据空间，首次执行 SQL 或非空迁移时才申请数据库。请监控 [Dynamic Workers 用量](https://developers.cloudflare.com/dynamic-workers/pricing/)、R2 操作和 Turso 数据库数。
- 发布和代码回退不删除业务数据。更换执行环境只清理原网关的代码前缀。删除应用会清理对应 R2 前缀，并删除已登记的 Turso 数据库。备份时同时保留 R2 的数据库登记对象和 Turso 数据，避免丢失映射。不要在仍有在用应用时直接更换桶、组织或组名。
- 配对密钥轮换时更新网关和 Server 两端，再重启 Server。若出现「Cloudflare 网关凭证无效」，核对两端密钥。若出现「Cloudflare 应用存储操作失败」，核对桶绑定、Turso 组和令牌权限。若出现「Cloudflare 应用网关不可用」，检查 WSS 连接、TLS 和地址。
