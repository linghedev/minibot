---
name: minibot-deploy
description: 在 macOS 上部署或迁移 minibot，尤其适合通过 SSH 端口映射换到 Mac mini、把程序和 PostgreSQL 放到外置 SSD、配置 launchd 免登录启动、沿用 Cloudflare Tunnel 域名，以及排查迁移后的断线和回滚。仅排障或仅改启动方式时按需执行对应部分。
---

# 在 Mac 上部署 minibot

先确定用户要迁移现有实例、新装、改成开机启动，还是只检查故障。只做已授权的部分。仓库内可对照 `docs/deploy.md` 的版本要求、主机凭证和备份章节。下面的示例对应 0.3，执行前用现有服务配置核实路径、版本和端口。

## 先认清两台机器

- 在本机项目的 `.env` 中按名称读取 `MINIBOT_SSH_HOST`、`MINIBOT_SSH_PORT`、`MINIBOT_SSH_USER` 和可选的 `MINIBOT_SSH_PASSWORD`。端口映射示例为本机 `127.0.0.1:5020` 转到目标机 SSH 22。连入后核对 SSH 主机密钥、`hostname`、`id`、`uname -m`、`sw_vers`。映射变更导致密钥不符时先核实目标。
- 优先使用现有 SSH 密钥。使用密码时，通过受限的临时 askpass 程序按需读取，结束后清理。不要把密码写入命令行、输出、模板或聊天。仅在用户要求保存时更新上述字段，保留原配置，确认文件权限为 600 且 Git 忽略、未跟踪。不要把项目 `.env` 整份传给服务。
- 分开记录源机实际运行的版本、数据库、数据目录、隧道，以及目标机已有服务。检查 `launchctl print`、`ps`、`lsof -nP -iTCP -sTCP:LISTEN` 和启动文件，输出时过滤凭证。源机可能用一次性启动脚本，任务已退出但后台进程仍在。检查实际监听者。
- 用 `diskutil info` 核实外置盘的卷 UUID、挂载点、格式、可写性、加密和剩余空间。多块盘难以区分时先问清。核对目标目录和数据库是否已有数据，不能覆盖不明实例。检查 `fdesetup status`，有开机解锁要求时说明限制，保留原加密设置。

## 按任务选步骤

1. 换机或新装时读 [迁移数据和程序](references/migration.md)。换机先准备空目标和回退点，再停写、备份、传输、恢复、比对。相同主机凭证只能有一个活动实例。新装跳过旧机步骤，先在受控入口完成首个管理员设置。
2. 需要开机免登录或处理外置盘权限时读 [系统启动和外置盘](references/launchd.md)。已迁完数据时直接从权限测试开始。把原登录任务留作可恢复的备份，避免两套任务同时拉起进程。
3. 需要原域名、配置公网或排查 1033 时读 [Cloudflare 和切换](references/cloudflare.md)。先验本机，再验隧道，最后从另一台机器验公网。只排障时先读状态，不重启全部服务。
4. 中途断开后先查进程、端口、任务和恢复记录，确认哪些操作已经完成。恢复失败、目标卷不符或源机仍在写入时，暂停切换，保留两端数据，按迁移文档回退。

## 验收

在目标机用普通服务用户运行 [只读检查脚本](scripts/check-macos.sh)。脚本适用于本技能的四个系统任务，默认库名为 `minibot_local`，用户为 `minibot`。其他布局按现场配置逐项核对。参数依次为事先核实的卷 UUID、挂载点、服务用户、HTTP 端口、PostgreSQL 端口、隧道指标端口。没有隧道时最后一项传 `-`。若 PostgreSQL 工具不在 Homebrew 的默认 16 目录，设置 `PG_ISREADY` 为其绝对路径。

```bash
bash scripts/check-macos.sh "$VOLUME_UUID" /Volumes/data "$SERVICE_USER" 3080 5433 20243
```

`pg_isready` 只说明数据库接受连接。按服务实际的连接参数执行 `SELECT current_database(), current_user, inet_server_port()`，用该实例管理员执行 `SHOW data_directory`，确认是目标 SSD 上的新库。另查最新 server 日志里主机 runner 已连接，数据库中的主机身份与预期相同，巡检的下次执行时间、时区和路径正确。

脚本不判断数据一致性、模型可用性或公网。断开临时 SSH 控制连接后从外部再验公网。回报实际部署位置、版本、备份去向、各项实测结果及未测项。系统域运行通过只能证明当前服务独立于登录任务。只有获得重启授权、实测无人登录时可用，才能报告冷启动验证通过。
