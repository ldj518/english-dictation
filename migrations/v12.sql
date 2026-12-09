-- v12（2026-12-09）
-- 重教通道 12-07 上线时只落在设备本地，云端看不到也留不住。

-- 1. 「上次重教是哪天」。needsReteach 靠它算 3 天冷却；
--    不加这一列，换手机 / 清缓存后冷却就丢了，同一批词会被反复当新的教。
ALTER TABLE word_state ADD COLUMN rt TEXT;

-- 2. 答案流水不再借 kind 表示重教（kind 走题型白名单，漏一个就变空串，12-08/12-09 就是这么丢的）。
--    这里只补索引：按天查重教条数要用到。
CREATE INDEX IF NOT EXISTS idx_answers_day_kind ON answers(student_id, day_key, kind);
