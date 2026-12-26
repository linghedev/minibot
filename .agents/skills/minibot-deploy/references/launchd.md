# macOS 免登录启动

先看当前配置。只改启动方式时复用工作正常的程序、数据库、隧道、服务用户和既有启动器，不重新导入数据。minibot 自带的 `--install-service` 面向 systemd。macOS 用 `/Library/LaunchDaemons` 的 `system` 域，用户目录下的 LaunchAgents 依赖登录会话。

## 外置卷和授权

1. 获取 `diskutil info -plist "$MOUNT" | plutil -extract VolumeUUID raw -`，核对盘和目录。主机 FileVault、外置盘解锁、网络连接有登录前依赖时，分别交代。不要通过自动登录、关闭加密或给通用 shell 授予完全磁盘访问来解决。
2. 本次在 `/Library/LaunchDaemons/local.minibot.mount.plist` 配置独立挂载任务。程序参数依次为 `/usr/sbin/diskutil`、`mount`、已核实的卷 UUID。用 `RunAtLoad=true`、`KeepAlive={SuccessfulExit=false}`、`ThrottleInterval=30`。系统只需用管理员权限运行固定的挂载命令。成功后任务退出是正常现象。检查实际挂载点和卷 UUID，名称冲突或未挂载时不创建替代数据目录。准备拔盘前先卸载相关任务。
3. SSH 能读写 SSD 仍需验证 launchd 身份。先在 system 域用与正式服务相同的用户和启动器做一次只读探测。确认任务真实读取了 SSD 文件、退出码为 0，再卸载探测任务。遇到 `Operation not permitted`，查看启动错误和 `tccd` 中对应的应用标识与权限类型。确认新机的可执行文件没有通过符号链接落到「文稿」等受保护目录。

### 需要可移动卷权限时

本次使用服务用户内置盘上的 `~/Applications/Minibot Service.app`。原机有这套配置时，先检查应用签名、`~/.minibot-service/service.c` 和 `~/.minibot-service/start`，保留已授权的应用身份。新机需要创建时按以下约定实现。

- 用固定的 `CFBundleIdentifier`（示例 `local.minibot.service`）、`CFBundleExecutable=MinibotService`、`CFBundlePackageType=APPL`、`LSUIElement=true` 和 `NSRemovableVolumesUsageDescription` 写入 Contents/Info.plist。用途说明写清读取 SSD 上的数据库和附件。将本地编译的启动器放入 Contents/MacOS，用 `codesign -s - --force "$APP"` 签名并 `codesign --verify "$APP"`。
- 启动器先只读打开该卷上已存在的非敏感文件，无参数时按读取结果返回成功或失败。正式启动只接受 `postgres`、`server`、`tunnel` 三个固定参数。启动器作为父进程，启动固定绝对路径的服务脚本，转发 SIGTERM、SIGINT，等待子进程并返回退出状态。不要执行外部传入的任意命令。
- 先在桌面会话用 `open -gj "$APP"` 触发应用授权，如有系统弹窗请用户允许访问可移动宗卷。然后按上面的方式在 system 域复测。权限未解决时保留可用服务，说明还需要的交互。一次性的桌面授权和日常开机启动分开验证。

## 配置三项独立服务

每项服务一份 plist。下例为 server 模板，替换用户、主目录、启动器路径和服务名后生成完整 XML plist。不要将凭证放进 plist。使用单独的数据库或隧道时，按实际需要生成相应任务。

```xml
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>local.minibot.server</string>
  <key>UserName</key><string>SERVICE_USER</string>
  <key>GroupName</key><string>staff</string>
  <key>EnvironmentVariables</key><dict>
    <key>HOME</key><string>SERVICE_HOME</string>
    <key>USER</key><string>SERVICE_USER</string>
    <key>LOGNAME</key><string>SERVICE_USER</string>
  </dict>
  <key>ProgramArguments</key><array>
    <string>SERVICE_HOME/Applications/Minibot Service.app/Contents/MacOS/MinibotService</string>
    <string>server</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>20</integer>
  <key>ExitTimeOut</key><integer>60</integer>
</dict></plist>
```

启动脚本使用绝对路径，显式设置 HOME、PATH、LANG 和 `umask 077`。校验实际挂载路径的 UUID 后才进入部署目录和打开日志。三个分支都以前台进程运行，使用 exec，让 launchd 跟踪退出。不要在脚本里用 nohup 或后台运行后立即退出。

| 服务后缀 | 启动条件和操作 |
| --- | --- |
| postgres | 确认数据目录存在，用 `exec "$PGBIN/postgres" -D "$BASE/pg"`。缺目录时返回失败，不自动 initdb |
| server | 用 `pg_isready` 等待指定的 127.0.0.1、端口、用户及库。导出 DATABASE_URL、MINIBOT_HOME、HOST、PORT、MINIBOT_URL 和实际模型需要的变量。从受限文件读取凭证。用 `exec "$BASE/bin/node" "$BASE/app/dist/cli.mjs" server`。server 自己拉起主机 runner |
| tunnel | 等待本机 `/api/health` 成功。用 `exec "$BASE/bin/cloudflared" tunnel --no-autoupdate --config "$BASE/cloudflared/minibot.yml" run` |

等待时带连接超时和重试间隔，验收时限定观察窗口。对长期不就绪的依赖检查日志和配置，避免反复重建。各项 stdout/stderr 分别写入 `$BASE/logs`，挂载前错误查系统日志。

## 从登录启动切换

- 用 `plutil -lint` 和 `plutil -p` 核对每份文件，特别检查参数数组长度和顺序。确认目标路径无冲突，用管理员权限 `install -o root -g wheel -m 0644` 安装到 /Library/LaunchDaemons。先备份已有配置。不要让 root 执行用户可写的启动器，三个业务任务必须写明 UserName。
- 记录原服务用户 UID 和标签。逐项 `launchctl bootout "gui/$uid/$label"` 并将对应 plist 移出 LaunchAgents 保存。停应用后再停其独占的旧数据库，确认端口和旧 PID 已释放。共享数据库不要停。仅换启动方式时可让原隧道等到新应用就绪再切换。
- 逐项以管理员权限 `launchctl bootstrap system "/Library/LaunchDaemons/$label.plist"`，从挂载、数据库、server 到隧道。已加载的任务先看 `launchctl print "system/$label"`，需要替换定义时先 bootout。检查实际用户、父子进程、日志、端口和旧 gui 标签，确保没有双开。服务进程退出后会重启，仍在运行的断线进程要另查就绪状态。
- 若切换失败，对本次创建的任务逆序执行 `launchctl bootout "system/$label"`，把相应 plist 移出自动加载目录，再恢复备份的脚本、登录任务和原启动顺序。保留数据目录，确认旧实例已重新提供服务。
