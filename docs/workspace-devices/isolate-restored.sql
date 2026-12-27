-- 仅用于停机后在隔离实例中恢复的协议 4 或 5 副本。用 psql -X -v restore_database=副本库名 执行。
-- 撤销备份里的设备身份、授权及登录入口，防止恢复到撤权前的状态。工作文件、消息和操作历史保留。
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog, public;
SET LOCAL minibot.restore_database TO :'restore_database';
DO $guard$
BEGIN
    IF current_database() <> current_setting('minibot.restore_database')
       OR current_database() NOT LIKE 'minibot\_restore\_%' ESCAPE '\' THEN
        RAISE EXCEPTION '只允许在明确指定的 minibot_restore_ 开头的副本库执行';
    END IF;
    IF EXISTS (SELECT FROM pg_stat_activity WHERE datname = current_database()
               AND pid <> pg_backend_pid() AND backend_type = 'client backend') THEN
        RAISE EXCEPTION '副本库还有其他客户端，请先停服并断开连接';
    END IF;
END
$guard$;

DELETE FROM public.device_pairs;
UPDATE public.devices SET revoked_at = now(), version = version + 1 WHERE revoked_at IS NULL;
UPDATE public.device_grants SET revoked_at = now() WHERE revoked_at IS NULL;
UPDATE public.device_operations
SET ended_at = now(), reason = 'restart',
    status = CASE WHEN status = 'executing' THEN 'unknown' ELSE 'cancelled' END
WHERE ended_at IS NULL;

DELETE FROM public.sessions;
UPDATE public.password_resets SET revoked_at = now() WHERE used_at IS NULL AND revoked_at IS NULL;
UPDATE public.invites SET expires_at = now() WHERE used_at IS NULL AND expires_at > now();
COMMIT;
