-- v13（2026-12-19）
-- 纸面拍照判题：每次判卷留档 + 错词明细（家长可查历史；错词已同步进 word_state / 进度快照）


CREATE TABLE IF NOT EXISTS paper_grades (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'u6',
  total INTEGER NOT NULL,
  right_n INTEGER NOT NULL,
  score INTEGER NOT NULL,
  neat_score INTEGER,
  neat_low INTEGER NOT NULL DEFAULT 0,
  penalty_total INTEGER NOT NULL DEFAULT 0,
  wrong_n INTEGER NOT NULL DEFAULT 0,
  wrong_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_paper_grades_student_day ON paper_grades(student_id, day_key);

CREATE TABLE IF NOT EXISTS paper_misses (
  student_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  word TEXT NOT NULL,
  got TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  times INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, day_key, word)
);
