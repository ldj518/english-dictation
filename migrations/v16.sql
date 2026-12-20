-- v16（2026-12-20）
-- 每日听写改成：一天一遍（正式 attempt=0）+ 换顺序重来（attempt 1/2 加练，不计分）
-- + 拍照自己判对错 + 家长按日期核对/改判 + 看中文读英文录音。

-- 每一遍（attempt）一行：题序、A/B 码、照片、自判、家长改判、判前状态快照
CREATE TABLE IF NOT EXISTS daily_attempts (
  student_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,     -- 0 = 正式遍（只认这一遍）；1/2 = 加练
  code TEXT NOT NULL,                      -- A 卷（听音写）码
  zh_code TEXT NOT NULL,                   -- B 卷（看中文写）码
  study_order_json TEXT NOT NULL,          -- 学习 / 练习纸词序（words 下标）
  listen_json TEXT NOT NULL,               -- A 卷听音题序（words 下标）
  zh_json TEXT NOT NULL,                   -- B 卷看中文题序（words 下标）
  phase TEXT NOT NULL DEFAULT 'study',     -- study | dictate | done
  study_at INTEGER NOT NULL,
  read_at INTEGER,                         -- 进入听写（读完英文）的时刻
  photo_a_key TEXT, photo_b_key TEXT,      -- R2 照片 key（家长核对看原图）
  a_at INTEGER, b_at INTEGER,
  self_json TEXT,                          -- 自判：{marksA, marksB, wordStatus, ...}
  self_at INTEGER,
  prev_states_json TEXT,                   -- 判分前 word_state 快照（家长改判按它重算）
  official_at INTEGER,                     -- attempt=0 正式成绩锁定时间
  audit_json TEXT, audit_at INTEGER, audit_by TEXT,
  audit_changed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, day_key, attempt)
);

-- 看中文读英文的录音（每词一段，R2 存音频；按日期回放）
CREATE TABLE IF NOT EXISTS daily_reads (
  student_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  word TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  mime TEXT,
  ms INTEGER,
  at INTEGER NOT NULL,
  PRIMARY KEY (student_id, day_key, word)
);

-- 词包上存当天的「今日不考 · 认读区」（工作日 5 词把练习页铺满）
ALTER TABLE daily_packs ADD COLUMN review_json TEXT;
