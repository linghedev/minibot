# 工作环境与设备授权验收记录

2026-12-27，协议 4。对照[验收用例](acceptance.md)检查了开发工作区的源码与本地构建产物。使用独立测试库、临时数据目录、合成文件与测试账号，未连接用户的设备或更改线上部署。

## 核心场景

[端到端测试](../../apps/server/src/features/devices/device.e2e.test.ts)使用两个成员、两个独立 Runner 进程、真实文件和可控制时间的调度器。Pi 使用可重复的 faux 模型。单独的真实模型评测见下表。

1. 小林的 Mac 上，测试销售表两笔金额为 245 和 120。丞相工作区有同名文件，金额为 9999。小周看不到审批详情，也不能批准。
2. 小林只允许读取一次。原任务读取设备副本，合计 365。工作区原文件和标记保持不变，原件未自动交付。断开 Mac 后将测试时钟推进到次日 9 点，原定时日报完成。小周无法借用小林的许可。
3. 重新连接后，依次验证创建、修改、受限命令和删除。创建已生效时强制结束工作环境 Runner，再用原身份恢复。传输编号变化，操作只执行一次。

## 检查结果

| 范围 | 已验证的行为 | 复查入口 |
| --- | --- | --- |
| W1–W4 | 团队助手只创建一次，删除后不重建。新建只填名称。工作环境离线时保留草稿、引用、附件，恢复后同一消息只派发一次。群内点名、引用、负责人、子任务、插话和例行任务遵守各自来源 | [工作环境](../../apps/server/src/features/bots/bots.workspace.test.ts)、[群聊](../../apps/server/src/features/chats/chats.routes.team.test.ts)、[分派](../../apps/server/src/features/chats/delegation.test.ts) |
| W5–W6 | 两个 Bot 并发写入，重启后可读各自文件。路径、链接、命令、交付和技能打包不能越过工作区。关闭隔离时仍可问答，相关能力停用 | [工具隔离](../../apps/runner/src/tools/tools.test.ts)、[工作区](../../apps/runner/src/machine/workspace.ts) |
| D1–D4 | 一次性配对、角色限制、所有者审批、并发决定、过期和目标变更。成员移出群后重新加入、换模型再改回、移除同名环境后重接均不能复用旧授权 | [设备身份](../../apps/server/src/features/devices/identity.service.test.ts)、[权限与去重](../../apps/server/src/features/devices/operations.test.ts) |
| D5–D8 | 设备再次核对目标、本地策略和操作范围。拒绝文件替换、链接、越界路径和伪造回执。换账号、跨成员插话、撤权和成员移除会阻止继续借用授权 | [本机操作](../../apps/runner/src/device/operations.test.ts)、[私有查询](../../apps/web/src/lib/devices/queries.test.ts) |
| D9–D11 | 手动、定时、webhook 分开授权。定义变更、时区影响实际调度或改绑文档后，原版本失效。磁盘仅带回约定字段，设备操作的共享记录不含原始参数、输出或错误标记。验证实际文件及执行次数 | [授权测试](../../apps/server/src/features/devices/operations.test.ts)、[文件中转](../../apps/server/src/features/devices/transfer.service.test.ts) |
| R1–R5 | 拒绝、超时、断线、停任务、删除、重启和迟到回执不会复活旧审批。重试核对稳定操作编号，未知结果不自动补做。停止 API 仍可用于取消，网页没有停止按钮，Esc 不打断 Bot | [Runner 恢复](../../apps/runner/src/jobs/pi-restart.test.ts)、[派发恢复](../../apps/server/src/core/hub/hub.recovery.test.ts)、[设备端到端](../../apps/server/src/features/devices/device.e2e.test.ts) |
| M1–M2 | 0011 和 0012 测试库分别升级后启动两次。主机归属保持，远端待确认，未安排待启用。核对协议拒绝、原身份恢复、运行中禁止更换、历史与旧会话保留、无补跑 | [迁移测试](../../apps/server/src/features/bots/bots.workspace.test.ts)、[部署与恢复](../deploy.md#8-升级备份卸载) |

## 构建与交付

- 在 macOS 27.2.1 arm64 非 root 账号上，使用 Node.js 26.13.1、pnpm 12.23.0、Bun 1.4.5 和 PostgreSQL 16.16。运行 `pnpm check`、`pnpm test`、`pnpm build`、`pnpm build:runner`，全量 958 项通过，跳过 0 项。
- 执行 `pnpm pack`，在独立目录安装生成的包。检查命令行帮助、静态页面、迁移文件和依赖。通过本地 Nginx TLS 用打包安装的 Server、macOS 独立 Runner 验证登录、Secure 会话、来源校验、网页实时连接、工作环境登记、设备配对与重连。
- `EVAL_RUNS=1 pnpm eval:prompt` 使用 `opencode-go/deepseek-v4.1-flash`。初始 16/16，扩充到 23 项后发现记忆文件选错、查技能未读说明。修订并更新提示词快照后，记忆单项复测 3/3，最终一轮 23/23。各场景为单轮样本，模型回复会波动。
- 用 Edge 检查正式页面 10 条路径与 `/design` 13 条路径。390 和 1440 像素两种宽度，各跑浅色和深色。另测键盘点名、分派、跨页批准与拒绝、旁观者、切换账号、授权中模型变化、撤销、长路径、不可见字符、旧入口、空状态和失败重试。真实设备和工作环境进程已退出，临时测试库已清理。

## 升级、恢复和限制

按[升级步骤](../deploy.md#81-升级)核对[只读清单](pre-upgrade.sql)，停止派发，备份 PostgreSQL、配置和各数据目录。用同一版本更新 Server、网页和所有 Runner，保留原凭证。确认原 Bot、成员范围、例行任务、文件和会话，再开放入口。

在独立测试库用 `pg_dump`、`pg_restore` 和两份目录副本演练，核对恢复后的数据、凭证、会话和摘要。协议 4 的[恢复副本隔离脚本](isolate-restored.sql)已验证拒绝库名不匹配、拒绝其他活动连接、重复执行、旧授权和会话作废以及重新登录。真正回退须使用同一备份点的程序和数据，见[备份和恢复](../deploy.md#82-备份和恢复)。未启动旧版二进制或切换生产流量。

| 范围 | 限制 |
| --- | --- |
| 平台 | Linux x64、arm64 完成交叉构建，未实机运行或验证 systemd。Linux 文件、Shell 和设备执行目前关闭。macOS 需非 root 账号和[隔离组件](../deploy.md#41-默认工作环境)。 |
| 网络 | 本机默认 DNS 将 Exa 解析到保留地址，工具按设计拒绝。仅在隔离测试进程用公网解析验证公开文档查询。未更改宿主 DNS。未验证生产域名、外部 MCP 服务和第三方 OAuth 全流程。 |
| 数据和权限 | 信任部署者、Server 及受控的 Runner 进程。获准带回的资料可进入工作环境、模型和共享回复。撤销不会取回已交付的数据或回滚设备操作。结果未知时先查设备和操作记录。 |
| 恢复 | 原工作环境异常退出后需要原数据、凭证和仍在 Server 上运行的原任务才能续接。正常退出或 Server 重启不自动恢复执行。 |
