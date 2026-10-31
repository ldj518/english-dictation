-- v9（2026-10-31）：纸笔段留底。
--
-- 一张照片对应一组词（周末 6–8 个），是一对多，所以单独一张表，
-- 不塞进 answers（塞进去会把同一个 photo_key 复制 8 份，改判时也改不全）。
--
-- photo_key 为空串 = 这次没拍照（孩子点了跳过）。留这个口子是因为
-- 网络差的时候如果强制拍照，他就卡在这一步做不下去了。

CREATE TABLE IF NOT EXISTS paper_shots (
  id          TEXT PRIMARY KEY,
  student_id  TEXT NOT NULL,
  day_key     TEXT NOT NULL,
  photo_key   TEXT NOT NULL DEFAULT '',
  seg_index   INTEGER NOT NULL DEFAULT 0,
  /* [{word, cn, ok, parentOk}] —— ok=null 还没判 */
  words       TEXT NOT NULL DEFAULT '[]',
  /* 家长改判记录 [{at, word, from, to}]，只追加不删 */
  audit       TEXT NOT NULL DEFAULT '[]',
  right_n     INTEGER NOT NULL DEFAULT 0,
  total_n     INTEGER NOT NULL DEFAULT 0,
  uploaded_at INTEGER NOT NULL,
  /* 0 = 还没判分 */
  judged_at   INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_paper_shots_day ON paper_shots(student_id, day_key);

-- 不需要给 answers 加 photo_key：照片与词的对应关系已经在 paper_shots.words 里
-- （同一学生、同一天、同一组词）。多加一列反而多一条「表结构没跟上就整批写库失败」的
-- 风险，而这一列能提供的信息其实一点没多。
