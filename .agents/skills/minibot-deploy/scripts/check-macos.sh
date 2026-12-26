#!/bin/bash
# 在目标 Mac 只读检查外置卷、系统任务和服务端点。使用 macOS 工具和 pg_isready，无需读取应用凭证。
set -euo pipefail

fail() {
  printf '检查失败，%s\n' "$1" >&2
  exit 1
}

if [[ $# != 6 ]]; then
  echo '用法：bash check-macos.sh 卷UUID 挂载点 服务用户 HTTP端口 数据库端口 隧道指标端口或-' >&2
  exit 2
fi
uuid=$1
mount_path=$2
account=$3
http_port=$4
pg_port=$5
metrics=$6
[[ -n "$uuid" && -n "$account" && "$mount_path" = /* ]] || fail '请提供卷 UUID、绝对路径和服务用户'
validate_port() {
  [[ $1 =~ ^[1-9][0-9]{0,4}$ ]] || fail '端口格式错误'
  (( $1 <= 65535 )) || fail '端口超出范围'
}
validate_port "$http_port"
validate_port "$pg_port"
if [[ $metrics != - ]]; then validate_port "$metrics"; fi

volume=$(diskutil info -plist "$mount_path") || fail '找不到指定卷'
actual=$(plutil -extract VolumeUUID raw - <<<"$volume") || fail '无法读取卷 UUID'
point=$(plutil -extract MountPoint raw - <<<"$volume") || fail '无法读取挂载点'
[[ "$actual" = "$uuid" && "$point" = "$mount_path" ]] || fail '挂载点或卷 UUID 不符'
echo '已确认外置卷'
uid=$(id -u "$account") || fail '找不到服务用户'

check_service() {
  local label="local.minibot.$1" report
  report=$(launchctl print "system/$label") || fail "$label 未加载"
  grep -Eq '^[[:space:]]*state = running$' <<<"$report" || fail "$label 未运行"
  [[ "$(awk '$1 == "username" && $2 == "=" {print $3; exit}' <<<"$report")" = "$account" ]] || fail "$label 用户不符"
  if launchctl print "gui/$uid/$label" >/dev/null 2>&1; then fail "$label 还有登录任务"; fi
  echo "$label 正常"
}

mount_report=$(launchctl print system/local.minibot.mount) || fail '自动挂载任务未加载'
grep -Fq "$uuid" <<<"$mount_report" || fail '自动挂载任务的卷 UUID 不符'
grep -Eq '^[[:space:]]*last exit code = 0$' <<<"$mount_report" || fail '自动挂载任务尚未成功退出'
echo '自动挂载任务正常'
check_service postgres
check_service server
pg_ready=${PG_ISREADY:-/opt/homebrew/opt/postgresql@16/bin/pg_isready}
"$pg_ready" -q -t 4 -h 127.0.0.1 -p "$pg_port" -U minibot -d minibot_local || fail '数据库未就绪'
echo '数据库接受连接'

check_http() {
  local result body count
  result=$(curl -q --noproxy '*' -fsS --max-time 5 -w '\n%{http_code}' "http://127.0.0.1:$1/$2") || fail "$2 请求失败"
  [[ ${result##*$'\n'} = 200 ]] || fail "$2 未返回 HTTP 200"
  body=${result%$'\n'*}
  if [[ $2 = ready ]]; then
    count=$(plutil -extract readyConnections raw -expect integer - <<<"$body") || fail '无法读取连接数'
    [[ $count =~ ^[1-9][0-9]*$ ]] || fail '隧道没有可用连接'
  else
    [[ "$(plutil -extract ok raw -expect bool - <<<"$body")" = true ]] || fail '服务健康检查异常'
  fi
  echo "$2 正常"
}

check_http "$http_port" api/health
if [[ "$metrics" != - ]]; then
  check_service tunnel
  check_http "$metrics" ready
fi
