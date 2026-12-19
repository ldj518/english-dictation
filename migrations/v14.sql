-- v14（2026-12-19 晚）
-- 每日 5/10 词包 + 两轮判题留档。

-- 当天词包（冻结，同一天两轮共用同一批词）
CREATE TABLE IF NOT EXISTS daily_packs (
  student_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  kind TEXT NOT NULL,          -- weekday | weekend
  n INTEGER NOT NULL,
  words_json TEXT NOT NULL,    -- [{word,cn,unit,sy,f,ex,exc}]
  rounds_json TEXT NOT NULL,   -- [{round,code,listen[],zh[]}]
  phase TEXT NOT NULL DEFAULT 'study',  -- study | dictate（进入听写后词表锁住）
  study_at INTEGER NOT NULL,
  dictation_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, day_key)
);

-- 每轮一条：第一次有效交卷为 official；后面重拍只算订正
CREATE TABLE IF NOT EXISTS daily_rounds (
  student_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  round INTEGER NOT NULL,
  code TEXT NOT NULL,
  official_at INTEGER,
  grade_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  official_json TEXT,
  PRIMARY KEY (student_id, day_key, round)
);

-- 每次拍照判卷（official=1 的那条是正式成绩；重拍也留档但不改成绩）
CREATE TABLE IF NOT EXISTS daily_grades (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  round INTEGER NOT NULL,
  code TEXT NOT NULL,
  official INTEGER NOT NULL DEFAULT 0,
  total_n INTEGER NOT NULL,
  both_ok_n INTEGER NOT NULL,
  listen_ok_n INTEGER NOT NULL,
  zh_ok_n INTEGER NOT NULL,
  neat_score INTEGER,
  neat_low INTEGER NOT NULL DEFAULT 0,
  penalty_total INTEGER NOT NULL DEFAULT 0,
  items_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_daily_grades_student_day ON daily_grades(student_id, day_key, round);
