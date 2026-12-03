-- v10（2026-12-03）：逐题流水补字段 + 幂等键。
--
-- 为什么：11-28 起后台看到 38 次中断、7 次重开后从头来，可流水里查不出为什么——
--   · 同一批 5 条的 at 一模一样（客户端不带答题时刻，服务端按收到的时间记）；
--   · 不知道这题属哪一段、四选一选了哪个、音频到底播没播出来；
--   · 跨境一趟 1–9 秒，客户端超时后补发，服务端两遍都写进去（2045 条里 37 条重复，
--     12-02 的 pick genie 存了 6 遍），题数和首答正确率全被带偏。
--
-- 五列都可空：老流水没有这些信息，不编造。
--   rid    客户端生成的幂等键，重发只存一行
--   seg    属今天计划的第几段（0 起；-1 = 补充练习）
--   choice 四选一 / 句意选择选了哪个选项
--   aud    音频有没有真播出来（1 真人录音 / 0 系统朗读或被拦）
--   re     进场标记：1 接着断点做 / 3 开了新的一场 / 5 从头重做
--
-- 唯一索引带 WHERE：SQLite 里 NULL 互不相等，不带 rid 的老数据照样能写多行。
-- 新数据同一条重发几次都只认第一次（配合 INSERT OR IGNORE）。
--
-- ⚠️ 这一步必须先于新代码上线：新接口按 19 列写库，表里没这几列的话上报整批失败。

ALTER TABLE answers ADD COLUMN rid TEXT;
ALTER TABLE answers ADD COLUMN seg INTEGER;
ALTER TABLE answers ADD COLUMN choice TEXT;
ALTER TABLE answers ADD COLUMN aud INTEGER;
ALTER TABLE answers ADD COLUMN re INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_answers_rid
  ON answers(student_id, rid) WHERE rid IS NOT NULL;
