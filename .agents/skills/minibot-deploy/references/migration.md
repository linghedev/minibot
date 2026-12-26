# 换机和恢复

## 准备目标

本次布局以 `BASE=/Volumes/data/minibot` 为例。检查挂载后的卷 UUID 再创建目录，使用 `umask 077`。数据目录权限 700，密钥 600 或 400。外置卷关闭所有权检查或没有加密时，说明物理访问风险。不要格式化、改卷所有权或接管其他服务。

| 位置 | 内容 |
| --- | --- |
| `$BASE/app`、`$BASE/bin` | 发布包及其 node_modules、Node、独立的 cloudflared |
| `$BASE/home` | MINIBOT_HOME，包含主机身份、Bot 数据和附件 |
| `$BASE/pg`、`$BASE/run` | 独立 PostgreSQL 数据目录和 Unix 套接字目录 |
| `$BASE/cloudflared`、`$BASE/logs` | 该隧道的配置、连接凭证及各进程日志 |
| 服务用户的 `~/.minibot-service` | 启动脚本、独立数据库密码文件、启动配置备份。留在内置盘 |

从已安装包的 `package.json` 和运行进程确定版本。0.3 要求 Node.js 22.19+、PostgreSQL 16+。同为 Apple Silicon 且系统兼容时，可复制已验证的 Node 可执行文件和完整的 `@linghe28322/minibot` 安装目录，保留权限及相对符号链接，确认依赖没有指向源机。跨架构时在目标机安装匹配版本和本地依赖。迁移时先保持原版本，避免同时升级数据库或应用。用 `"$BASE/bin/node" "$BASE/app/dist/cli.mjs" --help` 验证入口。不要从开发树的未提交改动构建替代品。

目标有其他 PostgreSQL 时使用独立目录和空闲端口。使用确认过的版本绝对路径，例如 `PGBIN=/opt/homebrew/opt/postgresql@16/bin`。全新实例才运行 initdb。管理员及业务密码分别随机生成，保存到受限文件。下例假定源库为 UTF8、排序规则为 C，并且 5433 空闲。

```bash
set -euo pipefail
umask 077
S="$HOME/.minibot-service"
test ! -e "$BASE/pg"
"$PGBIN/initdb" -D "$BASE/pg" -U "$SERVICE_USER" --locale=C -E UTF8 \
  --auth=scram-sha-256 --pwfile="$S/pg-admin"
```

在新建实例的 postgresql.conf 指定 `listen_addresses = '127.0.0.1'`、`port = 5433`、`unix_socket_directories = '/Volumes/data/minibot/run'`。用 `pg_ctl -D "$BASE/pg" -l "$BASE/logs/restore.log" -w start` 临时启动。通过受限凭证连接，先执行 `SHOW data_directory` 核对实例，再建非超级用户 `minibot` 和以它为所有者的空库 `minibot_local`。给应用独立的连接参数。不要把数据库管理员密码传给服务。

## 停写和备份

- 在停机前确认目标环境、迁移范围和可回退的旧配置。查活动任务和定时任务，选无写入的窗口。停旧机专属隧道、server 和主机 runner，先卸载会重新拉起它们的启动任务。按标签或经核对的 PID 停，等待端口释放。保留原 PostgreSQL 运行以便导出，尤其是与开发环境共享时。
- 保留原始标签和文件路径。若源机还有自动加载配置，备份后将该实例的 plist 移出 LaunchAgents 或 LaunchDaemons，或持久禁用对应标签。仅执行 bootout 可能导致源机在下次登录或开机时重新连接。保留与其他实例共用的挂载、代理和数据库任务。
- 核对**实际部署**使用的库名和用户。项目 `.env` 里的 DATABASE_URL 可能指向开发库。分别在源端和目标端指定 PGHOST、PGPORT、PGUSER、PGDATABASE，用受限 PGPASSFILE 认证。核实 `SELECT current_database(), current_user, inet_server_port()`。源端工具应与源库版本兼容。
- 对停写后的库和数据目录做同一时点备份。用 `pg_dump -Fc -O -x -f "$STAGE/minibot.dump"`，再用 `pg_restore -l "$STAGE/minibot.dump" >/dev/null` 检查目录。完整保留 MINIBOT_HOME 中的隐藏文件、`machine.json`、`bots/`、`pi/`、`files/`、`ledger.md*`、其他附件和模型配置。区分数据与旧机脚本、PID、日志，后者仅留作参考。不要复制正在运行的 pg 数据目录。
- 在权限 700 的临时目录中打包，用 SSH 传输，校验传输前后的 SHA-256、解包后的文件清单和权限。压缩包、数据库转储、机密文件不进入 Git 或公开下载目录。已有目录先暂存到独立位置，不叠加解包。

## 恢复和核对

应用未启动时，以库所有者在**已确认的空库**中执行下列命令。失败先检查残留对象，不做覆盖式重试。

```bash
pg_restore --no-owner --no-acl --exit-on-error --single-transaction \
  -d "$PGDATABASE" "$STAGE/minibot.dump"
```

在两端用相同 SQL 生成行数清单，比较差异。示例使用 psql 的 `\gexec`，只执行由系统目录生成的统计查询。

```sql
SELECT format('SELECT %L, count(*) FROM %I.%I', schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables WHERE schemaname IN ('public','drizzle')
ORDER BY schemaname COLLATE "C", tablename COLLATE "C"
\gexec
```

使用 `psql -XAt -v ON_ERROR_STOP=1 -f counts.sql`。对每条 `files.id` 检查 `home/files/<id 前两字符>/<id>` 的大小及源端哈希。核对机器、用户、对话、任务、技能、模型配置和登录会话。对比主机 ID，不打印凭证。不要把某次迁移的行数当成固定预期。

升级到协议 3 时，server 与 runner 一起升级。保留旧的 `ledger.md` 和数据库归档，不再创建新台账。检查 routines.instruction、Bot 记忆和职责里引用的旧路径。只对明确属于迁移的路径做有备份、有行数检查的精确替换，例如将任务引用的附件目录改为新位置。保留历史消息和任务记录。核实启用状态、时区和下次执行时间。切换到系统任务前，先用 `pg_ctl -D "$BASE/pg" -m fast -w stop` 停掉本次临时启动的实例。

## 回滚

先停止新端的隧道、应用及其自动拉起任务，确认新 runner 已退出。若切换后已有新写入，先保存新库和新数据目录，核实如何合并或反向迁移，不能直接让旧库恢复接收写入。没有新写入时，按原配置恢复旧数据库连接、旧 server 和原隧道，验证主机身份与公网。切换成功后清理自己创建的临时凭证和传输文件，保留原始数据及约定的备份。
