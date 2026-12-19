-- v15（2026-12-19 晚）
-- 听写拆 A / B 卷、分两次交卷（防「做 B 卷时照抄 A 卷」）：
--   A 卷（听音写）先交、先锁，交完不公布对错；家长收走 A 卷后孩子再做 B 卷（看中文写）。
--   B 卷第一次有效交卷 = 本轮 official（合并 A 卷结果一起判「两向都过」）。
ALTER TABLE daily_rounds ADD COLUMN listen_json TEXT;
ALTER TABLE daily_rounds ADD COLUMN listen_at INTEGER;
ALTER TABLE daily_rounds ADD COLUMN listen_grade_id TEXT;
