-- 在停掉新派发的旧库上运行。兼容 0003、0011 和 0012，只读，不返回凭证、消息、任务指令或 webhook 地址。
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';

-- 先等在途任务结束，再停止进程并备份。这里无法看见已离开 Server 的外部操作。
SELECT id AS run_id, bot_id, machine_id, started_at
FROM runs
WHERE status = 'running'
ORDER BY started_at, id;

-- last_seen_at 是最后一次连接状态变化的记录，不能作为当前在线的证明。
SELECT m.id, m.name, m.os, m.arch, m.runner_version, m.is_host, m.last_seen_at,
       count(b.id) AS bot_count,
       CASE WHEN m.is_host THEN '恢复原主机数据目录'
            ELSE '核对原凭证和数据目录，部署者单独登记工作环境' END AS next_step
FROM machines m
LEFT JOIN bots b ON b.machine_id = m.id
GROUP BY m.id
ORDER BY m.is_host DESC, m.id;

SELECT b.id AS bot_id, b.name, b.machine_id, m.name AS workspace_name,
       CASE WHEN b.machine_id IS NULL THEN '待启用'
            WHEN m.is_host THEN '原主机就绪后继续'
            ELSE '原工作环境待确认' END AS after_upgrade,
       count(r.id) AS routines,
       count(r.id) FILTER (WHERE r.enabled) AS enabled_routines
FROM bots b
LEFT JOIN machines m ON m.id = b.machine_id
LEFT JOIN routines r ON r.bot_id = b.id
GROUP BY b.id, m.id
ORDER BY b.id;

SELECT r.id AS routine_id, r.name, b.id AS bot_id, b.name AS bot_name, r.channel_id,
       r.enabled, r.cron, r.once_at, r.timezone, r.next_at,
       r.webhook_token IS NOT NULL AS has_webhook,
       CASE WHEN b.machine_id IS NULL THEN '待启用'
            WHEN m.is_host THEN '检查原主机'
            ELSE '待确认，不补跑' END AS workspace
FROM routines r
JOIN bots b ON b.id = r.bot_id
LEFT JOIN machines m ON m.id = b.machine_id
ORDER BY b.id, r.id;

COMMIT;
