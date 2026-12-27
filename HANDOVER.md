# 交接文档 · 英语听写学习系统（english-dictation）

> 面向对象：第一次接手这套系统的开发者 / 运维 / 家长。
> 读完这份文档，应当能独立完成：找到所有服务器与账号、看懂代码结构、改功能、跑测试、发布上线、排查常见故障、把数据备份出来。
>
> 最后核对时间：2026-12-27。文档里的 IP、表名、目录、命令均已对照线上实机/接口核对。
> ⚠️ 仓库根目录的 `README.md` 是最早期（纯前端、无后端）的说明，**内容已过时**，以本文为准。

---

## 目录

1. [5 分钟速览](#1-5-分钟速览)
2. [名词表（先认这几个词）](#2-名词表先认这几个词)
3. [系统全景架构](#3-系统全景架构)
4. [账号、密钥与登录入口](#4-账号密钥与登录入口)
5. [Cloudflare 侧详解（Pages / Functions / D1 / R2）](#5-cloudflare-侧详解pages--functions--d1--r2)
6. [VPS 侧详解（nginx / 静态站 / 证书 / 部署脚本）](#6-vps-侧详解nginx--静态站--证书--部署脚本)
7. [代码仓库详解（目录、前端、页面、后端、词库、测试）](#7-代码仓库详解目录前端页面后端词库测试)
8. [业务规则与学习引擎（口径，改之前必读）](#8-业务规则与学习引擎口径改之前必读)
9. [新人操作手册（本地跑、只读排查、改东西、发布、回滚）](#9-新人操作手册本地跑只读排查改东西发布回滚)
10. [家长 / 孩子使用说明（非技术）](#10-家长--孩子使用说明非技术)
11. [故障排查表](#11-故障排查表)
12. [已知限制、技术债与改进建议](#12-已知限制技术债与改进建议)
13. [附录（URL、命令、文件索引、交接清单）](#13-附录)

---

## 1. 5 分钟速览

- **这是什么**：给一个初中生（鲁教五四制七年级上，368 个单词）每天反复练「听音写 + 看中文写」的英语听写系统。核心是每天 5 个词（周末 10 个）的「每日听写练习」，另有一套较早的闯关式 SPA（v28）和几个辅助页面。
- **谁在用**：孩子用手机完成每日听写；家长用同一个页面里的「🔒 家长」面板核对照片、回放读英文录音、改判；还有只读后台 `admin.5208090.xyz`。
- **三个域名**（都是家长名下 `5208090.xyz` 的子域名）：

  | 域名 | 实际托管在哪 | 作用 |
  |---|---|---|
  | **https://ting.5208090.xyz** | 洛杉矶 VPS（nginx，静态文件在 `/var/www/t`） | **主入口（推荐固定用这个）**；静态资源走 VPS，`/api/*` 由 nginx 反代到 `https://tingxie.5208090.xyz` |
  | **https://tingxie.5208090.xyz** | Cloudflare Pages 项目 `english-dictation` | 同一份前端静态包的 Cloudflare 版；**所有后端 API（Pages Functions）与 D1/R2 都在这个 Cloudflare 项目上** |
  | **https://admin.5208090.xyz** | 洛杉矶 VPS（nginx，页面在 `/var/www/admin`） | 家长只读后台；`/api/admin/live` 同样反代到 Cloudflare |

  > 同一个 Cloudflare 域名下还有一个默认地址：`https://english-dictation-evi.pages.dev`。

- **数据存在哪**：
  - **Cloudflare D1**（SQLite）：数据库 `english-dictation-db`，绑定名 `DB`；存每日词包、每一遍的题序/照片 key/自判/改判、词状态 `word_state`、进度快照、答题流水、后台统计等 25 张表。
  - **Cloudflare R2**（对象存储）：桶 `english-dictation-audio`，绑定名 `BUCKET`；存单词音频（VPS 静态音频之外的另一份）、每日听写 A/B 卷照片、读英文录音、跟读录音、旧纸质卷照片。
  - **浏览器 localStorage**：旧 SPA 的本地进度（`eng-dict-v1:<学生id>`）、身份档案、家长解锁状态等；按「域名」隔离，所以 `ting.` 和 `tingxie.` 的 localStorage 是两份。
- **代码在哪**：GitHub `https://github.com/ldj518/english-dictation`，分支 `main`；本机目录 `C:/Users/51183/WorkBuddy/2026-10-01-15-56-41/english-dictation`。
- **怎么发布**：
  - GitHub 收到 `main` 的 push 会自动跑 Actions → 构建 → 部署到 Cloudflare Pages（只更新 `tingxie.` 那套）。
  - **VPS 不会自动更新**，必须手动执行 `bash scripts/deploy-vps.sh`。
  - 每次发完都要核对两个站点的 `index.html` 引用的是**同一个** `assets/index-xxxx.js`，且 `paper/daily.html` 字节数一致。
- **现在线上的最新状态**（2026-12-27 发布，含缓存修复与真实词包一页版收紧）：SPA 包 `assets/index-j52VtNqs.js` + `assets/index-CzQ2JMf1.css`；Service Worker 版本 `3b0eddf501`（注册地址带 `?v=j52VtNqs&r=20261227-cachefix`）；`paper/daily.html` 88,927 字节（`ting.` / `t.` / `tingxie.` 三入口内容一致，SHA-256 `77832009E95315C4…`）；周末练习纸已上线「回炉词 6 个 + 短语 3 个」不计分加练区，真实词包渲染确认练习纸一张、周末整套 4 页；数据库仍为 v16，无新迁移（D1 发布前备份在仓库外 `../_backup/d1-2026-12-27-1327-before-weekend-print.sql`）。

---

## 2. 名词表（先认这几个词）

| 词 | 含义 |
|---|---|
| **每日词包（daily pack）** | 每天给孩子冻结的一组词。平日 5 个、周末 10 个，按 `studentId + 日期（北京时间）` 存一行在 `daily_packs`。当天第一次打开页面时生成，之后不再变（除了重启换顺序）。 |
| **认读区 / 周末加练区** | 平日练习纸下半部分是「认读区」：8 个今天不考、只认读抄一遍的旧词/错词（不判分、不拍照）。周末同一列 `daily_packs.review_json` 改存「加练区」对象：**6 个回炉词**（旧错词优先，不足用已学未掌握弱词补，排除今天 10 词）+ **3 个已学短语**（不足才用今天自带的短语补）；只印在周末练习纸底部，带首字母提示和可折叠答案栏，不计分、不改词状态、不进 A/B 卷。 |
| **一遍 / 一遍制（attempt）** | 同一份词，一天最多练 3 遍：`attempt=0` 是**正式遍**（唯一计分、唯一改 `word_state` 的一遍）；`attempt=1、2` 是**加练**（换顺序、换码，不计分、不改词状态），由结果页「换顺序再练一遍（不计分）」触发。学习页没判完之前点重启，是同一 attempt 内重洗。 |
| **A 卷 / B 卷** | 一张卷拆成两张、分两次交，防止「看着中文写时照抄听音写」：**A 卷 = 听音写**（纸上只有题号 1..n 和四线格，没有英文/中文，页脚印一个「今日码」）；**B 卷 = 看中文写**（题号 n+1..2n，每题印中文，另一个「今日码」）。A 卷拍完照要交给家长收走，才做 B 卷。 |
| **题序（study / listen / zh）** | 每一遍有三个互不相同的乱序：`study` 决定学习页/练习纸顺序；`listen` 决定 A 卷和听写播放的题号顺序；`zh` 决定 B 卷题号顺序。三者都是 `words` 数组的下标排列，存在 `daily_attempts` 的 `study_order_json / listen_json / zh_json`。 |
| **自己判** | 孩子交完 A/B 两张照片后，在「自己判」页按题号逐格点 ✓/✗（默认空白，必须全部点完才能交）。规则：同一词听音和看中文**两向都对才算过**；错的方向（或两向都错）一律**罚写 5 遍**，不叠加。 |
| **判罚 / 罚写** | 判错后，卷子底部的「罚写区」按 A 卷听音写题号顺序列出错词（如 `A·4 invite ×5`），每个抄 5 遍。结果表和清单都按 A 卷听音写题序排列，与打印的卷子一致。 |
| **家长改判（audit）** | 家长在面板里看照片和答案，把孩子的自判改成实际对错并保存。系统不是「在原状态上补差」，而是用**判前快照** `prev_states_json` + 最终对错**整体重算**（错↔对反复改都不会多算 `lapses`）。 |
| **换顺序再练一遍** | 结果页按钮。正式遍判完后点 = 新建下一遍 `attempt+1`（重洗 study/listen/zh、换 A/B 码、重新卡学习时长）；未判完前点 = 放弃当前进度，同一 attempt 重来。 |
| **毕业 / 错词本连击** | 旧 SPA 记忆引擎里的概念，详见第 8 节；每日听写页也会读写 `word_state` 和进度快照里的 `spellMiss`。 |
| **家长解锁码（PIN）** | 每日页右上角「🔒 家长」的 4–6 位数字口令。库里只存 SHA-256 哈希（`parent_pin` 表），错 3 次锁 10 分钟，解锁后 30 分钟免输。 |
| **后台口令** | `admin.5208090.xyz` 的口令，服务端校验，默认 `201309`（可用环境变量 `ADMIN_KEY` 覆盖）。 |

---

## 3. 系统全景架构

### 3.1 请求怎么走

```
                          ┌──────────────────────────────────────────────┐
   孩子/家长手机           │              Cloudflare（账号 004d0b…）        │
   ┌──────────┐          │  Pages 项目 english-dictation                 │
   │ 浏览器    │──HTTPS──▶│  ├─ 静态包（dist/ 构建产物）                    │
   │ /paper/  │          │  │    tingxie.5208090.xyz                    │
   │ daily.html│          │  ├─ Pages Functions（functions/ → /api/*）     │
   └────┬─────┘          │  │    /audio/* → R2 代理（同域，国内可达）      │
        │                │  ├─ D1 数据库  DB = english-dictation-db       │
        │                │  └─ R2 桶      BUCKET = english-dictation-audio│
        │                └──────────────────────────────────────────────┘
        │                               ▲
        │ 直接访问 ting.5208090.xyz      │ /api/* 反代（nginx proxy_pass）
        ▼                               │
   ┌────────────────────────────────────┴────────────────────────────────┐
   │ 洛杉矶 VPS  154.26.232.104（Debian 12，nginx 1.22）                   │
   │  t.5208090.xyz / ting.5208090.xyz                                    │
   │    /var/www/t              ← SPA 静态包 + 本地音频（admin 不在 dist）  │
   │    /audio/                 ← 本地静态音频 267MB（不绕 Cloudflare）     │
   │    /api/  ──proxy_pass──▶ https://tingxie.5208090.xyz/api/           │
   │  admin.5208090.xyz                                                   │
   │    /var/www/admin/index.html（只读后台单文件）                         │
   │    /api/  ──proxy_pass──▶ https://tingxie.5208090.xyz/api/           │
   │  另：证书 Let's Encrypt、xray 代理（与本站无关，勿动）                  │
   └──────────────────────────────────────────────────────────────────────┘

   开发者改代码：
   git push origin main ──▶ GitHub Actions ──▶ 构建 dist ──▶ wrangler pages deploy（只更新 Cloudflare Pages / tingxie）
   本地手动：npx wrangler pages deploy dist --project-name=english-dictation --branch=main
   本地手动：bash scripts/deploy-vps.sh（把 dist 同步到 VPS /var/www/t）
```

### 3.2 三个域名对照

| 项目 | ting.5208090.xyz | tingxie.5208090.xyz | admin.5208090.xyz |
|---|---|---|---|
| DNS | A 记录 → `154.26.232.104` | Cloudflare CDN（A 记录 104.21.x.x / 2606:4700…） | A 记录 → `154.26.232.104` |
| 网站文件 | VPS `/var/www/t` | Cloudflare Pages 部署产物（`dist/`） | VPS `/var/www/admin/index.html` |
| 后端 `/api/*` | nginx 反代到 `https://tingxie.5208090.xyz` | Pages Functions（本机） | nginx 反代到 `https://tingxie.5208090.xyz` |
| 音频 `/audio/*` | nginx 直接读 `/var/www/t/audio`（磁盘 267MB） | Pages Function `functions/audio/[[path]].ts` 代理到 R2（边缘缓存） | 无 |
| 证书 | Let's Encrypt，SAN 含 `t.` 与 `ting.`，到期 2027-01-28（自动续） | Cloudflare 托管 | Let's Encrypt（`admin.` 单独一张，自动续） |
| 说明 | **日常学习推荐入口**；打开快、音频走 VPS 不跨境 | 构建/部署源头，也是后端真实所在；旧版首页曾用这个 | 只读后台，和学习端**不同源**，故意隔离 localStorage |

> 注意：**后端数据是同一份**（VPS 的 `/api` 反代回 `tingxie` 的 Pages Functions，共用同一个 D1 和 R2）。但**浏览器 localStorage 按域名隔离**：在 `ting.` 上的旧 SPA 本地进度与在 `tingxie.` 上的是两份；每日听写页主要状态都在服务端（`daily_packs` / `daily_attempts`），不受影响。建议家人固定只用 `ting.5208090.xyz`，别在多个域名间来回切。

### 3.3 一次「每日听写」的完整链路（最重要的页面）

1. 浏览器打开 `https://ting.5208090.xyz/paper/daily.html`（首页卡片和 `/hall` 也有入口）。
2. 前端调 `GET /api/daily-pack?studentId=p1&day=YYYY-MM-DD`（北京时间）→ 没有就**创建当天词包**（`daily_packs`）并建 `attempt=0`（`daily_attempts`，含随机题序和 A/B 码）。
3. **① 学**：逐词听两遍（音频 `/audio/<file>`），页面显示倒计时，必须待满 `n 分钟`（5 词 5 分钟、10 词 10 分钟，`minStudyMs = n*60000`，服务端按 `study_at` 绝对时刻卡）。同时按练习纸抄写。
4. **② 看中文读英文**：先看中文+英文+🔊，点「遮住英文」后逐词用 `MediaRecorder` 录音 → `POST /api/reading` → R2 `reading/<sid>/<day>/<词>-<uid>.<ext>` + D1 `daily_reads`（同天同词覆盖）。手机不支持录音时自动降级为只读不录，不卡流程。
5. **③ 听写**：
   - `POST /api/daily-pack {action:'start-dictation'}` 切到 `phase='dictate'`（未满学习时长会返回 `started:false`）。
   - **A 卷**：按 `listen` 顺序播报（每词两遍、间隔 6 秒），孩子在打印好的 A 卷上写题号 1..n；播完点「去拍 A 卷」→ `POST /api/daily-grade {action:'a-photo'}` 照片存 R2 `daily/<sid>/<day>/a-<attempt>-<ts>.<ext>`，只回执不公布对错。
   - 把 A 卷交给家长收走 → 点「开始 B 卷」。
   - **B 卷**：按 `zh` 顺序把中文列在屏幕上，孩子写在 B 卷题号 n+1..2n；点「去拍 B 卷」→ `b-photo`（服务端要求已交过 A 卷，否则 409）。
6. **④ 自己判**：按 A 卷题序列出答案（听音）和 B 卷题序列出答案（看中文），逐格点 ✓/✗ → `POST /api/daily-grade {action:'self-grade'}`，服务端用 `gradeSelfMarks` 算 `wordStatus`。
   - `attempt=0`（正式遍）：先读 `prev_states`（每个词一份判前快照，新词给默认值），写 `word_state`、`paper_misses`（错词明细）、`progress_snapshots`（含 `spellMiss`）、`daily_attempts.self_json/prev_states_json`，并回写本机 localStorage 的 `eng-dict-v1:<sid>`。
   - `attempt>0`（加练）：只存 `self_json`，不写 `word_state`、不计分。
7. **结果 / 判罚页**：按 **A 卷听音写题序**列出每一题的 `A·k / B·k` 题号、对错、是否两向都过、罚几遍；罚写清单同序；下面是「换顺序再练一遍」按钮（最多加练到 attempt 2）。
8. **家长侧**（同一页面右上角「🔒 家长」，输 PIN）：
   - 打开时和点打印前都会重新拉 `/api/daily-pack`，保证看到的是当前最新次序。
   - 可按日期翻看：`GET /api/reading?studentId=&day=`（录音回放）、`GET /api/daily-grade?studentId=&day=`（每遍照片、自判、改判）。
   - 核对改判：`POST /api/daily-grade {action:'audit'}`，用 `prev_states_json + 最终 marks` 重算并写回 `word_state`；`audit_changed` 记录相对孩子自判改了几格。
   - 打印区有：练习纸（`study` 序 + 工作日认读区 / 周末加练区）、A 卷（`listen` 序，只有题号）、B 卷（`zh` 序，带中文）、周末句子选词填空、全部打印。打印内容永远从当前 `PACK.cur` 生成，所以重排后打印纸顺序、今日码都会跟着变；周末加练区来自词包生成时冻结的 `rework/phrases`，不随 A/B 重排变化。

---

## 4. 账号、密钥与登录入口

> 本节只列「有什么、在哪」，**不写任何明文密钥**。接手后先确认这些文件/权限都拿到。

| 资产 | 位置 / 名称 | 说明 |
|---|---|---|
| Cloudflare 账号 | 登录邮箱 `Ldj5181@gmail.com`，Account ID `004d0bda87b4526b646cf9bfb76b4c38` | 账号 ID 本身不算密钥，`.env.example` 里也有 |
| Cloudflare API Token | 本机仓库 `english-dictation/key.env` 的 `CLOUDFLARE_API_TOKEN`（已被 `.gitignore` 忽略）；GitHub 仓库 Secrets 里同名 | 需要有 **Cloudflare Pages: Edit / D1: Edit / R2: Edit** 等权限。`.env` 里也有一份（同样被忽略） |
| GitHub 仓库 | `https://github.com/ldj518/english-dictation`（分支 `main`） | Actions 里的 Secrets：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`VITE_AUDIO_BASE`（注意：当前前端已不强依赖 `VITE_AUDIO_BASE`，音频统一同域 `/audio/`） |
| VPS SSH | `ssh -i ~/.ssh/vps_ting root@154.26.232.104` | 私钥在本机 `~/.ssh/vps_ting`（仓库外，**不要放进项目**）；`scripts/deploy-vps.sh` 固定用这把钥匙 |
| R2 S3 兼容密钥 | `key.env` 的 `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_ENDPOINT` / `R2_BUCKET=english-dictation-audio` | 仅早期上传音频的 Python/S3 脚本用；日常读写都在 Cloudflare 内部的 `env.BUCKET` 绑定 |
| 每日页家长解锁码 | 哈希存在 D1 `parent_pin` 表（sha256） | 前端输码 → `POST /api/parent-pin {action:'verify'}`。忘记时需要有 D1 权限：`DELETE FROM parent_pin WHERE id=1` 后重新打开页面设置 |
| 后台 admin 口令 | 服务端读取 `env.ADMIN_KEY`，环境变量未配时缺省 `201309` | 页面 `admin/index.html` 输入后拼在 `/api/admin/live?k=...`；**上线后建议在 Pages 环境变量改掉默认值** |
| U6 旧页 AI 判题（可选） | Pages 环境变量 / Secrets：`VISION_API_KEY`、`VISION_API_URL`、`VISION_MODEL` | 只有旧 `/paper/u6.html` 的 `/api/paper-grade` 用；没配会返回 503 提示人工批改。当前每日听写页完全不用大模型 |
| 本机开发环境 | Windows + Git Bash，Node v22（当前 `v22.23.4`），npm；浏览器 Chrome（验收脚本用 `C:/Program Files/Google/Chrome/Application/chrome.exe`） | `npm install` 已装好 `node_modules`（约 473MB） |

> `.env` / `key.env` 的内容**绝不提交 git**；`.gitignore` 已排除它们以及 `p1_snap.json`、`_tmp/`、`_webdata/`、`_bak/` 等含真实学生数据的文件。

---

## 5. Cloudflare 侧详解（Pages / Functions / D1 / R2）

### 5.1 Pages 项目

| 项 | 值 |
|---|---|
| 项目名 | `english-dictation` |
| 默认子域 | `english-dictation-evi.pages.dev` |
| 自定义域 | `tingxie.5208090.xyz` |
| 生产分支 | `main` |
| 运行时/兼容日期 | 2026-10-01 |
| 绑定（生产 + 预览环境相同） | D1：`DB`；R2：`BUCKET` |
| 环境变量 | 控制台 `vars` 目前为空列表（Pages 的 Secret 类绑定不在 `vars` 里，是否需要配置 `VISION_*` 以控制台为准） |
| 最近一次部署 | 2026-12-27（本机 `wrangler pages deploy dist` 上传静态包 + Functions bundle；同日先后修缓存、再用真实词包收紧周末练习纸为一页；生产接口 `rework=6 / phrases=3`；SPA `index-j52VtNqs.js`、SW `3b0eddf501`；部署 ID 以 Cloudflare Deployments 列表为准） |
| 构建/部署方式 | ① GitHub Actions：push `main` 自动 `npm ci → npm run build → wrangler pages deploy dist --project-name=english-dictation --branch=main`；② 本地手动：`source key.env && npx wrangler pages deploy dist --project-name=english-dictation --branch=main` |

**重要特性 / 坑**：

- **Pages 上访问 `*.html` 会 308 跳转到不带扩展名的地址**：例如 `/paper/daily.html` → `/paper/daily`。这正是 VPS 部署脚本里「HTML 页面必须本地上传、不能靠 VPS 用 curl 拉」的原因（curl 跟随跳转可能拿到空壳）。测试脚本 `BASE + '/paper/daily.html'` 没问题，浏览器也会自动跟随。
- Cloudflare Pages 不会把 `admin/index.html` 部署上去（它不在 `public/` 里，也不在 `dist/` 里）；后台只在 VPS 上。
- `public/_routes.json`：只把 `/api/*`、`/audio/*` 交给 Functions，其余走静态；并 `exclude: ["/audio/text/*"]` 让课文整句音频走静态（那些文件不在 R2 桶里）。
- `public/_headers`：`/assets/*` 一年 immutable；`/sw.js`、`/index.html`、`/`、`/api/*` 不缓存或每次校验；`/audio/*` 30 天。
- 音频**不能**改回直连 R2 的 `pub-xxx.r2.dev`（国内大部分网络不可达）；统一同域 `/audio/*` 由 `functions/audio/[[path]].ts` 代理：只放行 `words/`、`tracks/` 前缀与 `manifest.json`，支持 Range（iOS 需要），并用 `caches.default` 缓存一年（`manifest.json` 例外，不做 immutable）。

### 5.2 Pages Functions（后端 API）

入口目录：仓库 `functions/`。文件路径即路由。共享代码以 `_` 开头的文件不会被当成路由。

- `functions/api/_utils.ts`：`Env` 类型（`DB`、`BUCKET`、`PARENT_TOKEN?`、`VISION_*`）、CORS、`ok/fail/preflight`、北京时间 `dayKey/weekKey/monthKey`、`uid`。
- `functions/audio/[[path]].ts`：`/audio/*` 同域代理到 R2（见上）。

**API 一览**（方法以文件实际导出为准，常用路由）：

| 路由文件 | 方法 | 用途 / 要点 |
|---|---|---|
| `daily-pack.ts` | GET / POST | **每日词包核心**。GET 冻结/读取当天词包、当前遍 `cur`（题序、码、阶段、照片/自判状态）、平日 `review` 认读区；周末另返回 `rework`（6 个回炉词）与 `phrases`（最多 3 个短语），旧周末词包缺加练区时在首次 GET/POST 懒补并冻结。POST `start-dictation`（卡 n 分钟学习时长）、`restart`（未判=同 attempt 重洗；已判=新开 attempt≤2） |
| `daily-grade.ts` | GET / POST | **每日听写照片/自判/改判**。POST `a-photo`、`b-photo`（R2 存照片，B 需先有 A）、`self-grade`（算分、正式遍写状态并存判前快照）、`audit`（家长改判，按判前快照重算，存 `audit_json/changed`）；GET 按天列出每遍（含 listen/zh 题序供家长核对表按卷面题号展示） |
| `reading.ts` | GET / POST | 读英文录音：POST 校验词属于当天词包后存 R2 + `daily_reads`（同天同词覆盖）；GET 按天列出 |
| `daily-media.ts` | GET | 从 R2 读每日听写的照片（`attempt` + `slot=a 或 b`）或录音（`word=`），供家长面板显示 |
| `parent-pin.ts` | GET / POST | 家长解锁码：查是否已设置；`set`（改要旧码）/ `verify`（错 3 次锁 10 分钟） |
| `admin/live.ts` | GET | 家长只读后台唯一数据口；`k` 或 `X-Admin-Key` 校验；支持 `day=YYYY-MM-DD` 回看某天、`days=7..60`；**全文件无写语句** |
| `health.ts` | GET | `/api/health`：返回 `db:"ok"`、`bucket:"bound"`、`sessions` 数量 |
| `progress.ts` | GET / POST | 旧 SPA 的整份进度快照（`progress_snapshots`），跨设备同步用 |
| `answer.ts` | POST | 逐题流水落库（`answers`），支持批量，幂等靠 `rid` 唯一索引 |
| `day.ts` | POST | 旧 SPA v4 的「一天的会话账本 + 词级记忆状态」写入入口 |
| `session.ts` | POST | 旧 SPA 上报一次听写/考试/纸质结果（兼容老版本） |
| `stats.ts` / `overview.ts` / `report.ts` | GET/POST | 统计聚合 / 家长总览 / 战报归档 |
| `rules.ts` | GET/POST | 家长管控规则（`app_settings.parent_rules`） |
| `shuffle.ts` | GET/POST | 旧 SPA 出题顺序盐与模式（`app_settings`） |
| `spell-miss.ts` | GET | 旧 SPA 用：最近写不出的词（读 `progress_snapshots` 的 `spellMiss`，见文件实现） |
| `exam-miss.ts` | GET | 某天首答错的默写词（期中冲刺用） |
| `test.ts` | GET/POST | 测验（单元闸门/周测）写入 `test_runs/test_items` |
| `upload.ts` / `papers.ts` / `paper-file.ts` | POST/GET | 纸质卷照片上传到 R2 `papers/<sid>/<day>/<uid>.<ext>`、列表、按 key 取图（校验前缀） |
| `paper-shots.ts` | GET/POST | 纸笔段照片 + 自评留底（`paper_shots`，纸笔段已关闭，历史功能） |
| `paper-grade.ts` | GET/POST | **仅旧 `/paper/u6.html` 用**的 U6 54 词 AI 拍照判题（`VISION_*`）；每日听写已不走这里 |
| `record.ts` / `record-file.ts` | POST/GET | 旧跟读录音（R2 `records/<sid>/<day>/<track>/<no>-<word>-<uid>.<ext>`） |
| `students.ts` | GET/POST | 孩子身份表（`students`） |
| `wordbooks.ts` / `wordbook-words.ts` | GET/POST | 旧 SPA 自定义词册 |
| `share.ts` | GET/POST | 只读分享链接（`shares`） |

共享业务模块（非路由）：`_dailyCore.ts`（词包选词、题序生成、自判折算、认读区选词、`pickWeekendPractice` 周末回炉/短语选词等纯函数）、`_dailyStore.ts`（判前快照读取 + `applyDailyResult` 写 `word_state / paper_misses / 进度快照`）、`_gradeCore.ts` / `_paperStore.ts`（U6 判题与纸面）、`_wordData.ts`（54KB 词库元数据：中文、音节、变形、例句，前端 U6 页与后端都用）。

### 5.3 D1 数据库

- 名称：`english-dictation-db`，UUID `156ba866-ec84-4a14-838f-d59b7ebef14b`，绑定名 `DB`。
- 本机操作（示例）：
  ```bash
  cd english-dictation && source key.env
  export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
  npx wrangler d1 execute english-dictation-db --remote --command "SELECT COUNT(*) FROM daily_packs"
  npx wrangler d1 execute english-dictation-db --remote --json --command "SELECT ..."   # 输出 JSON
  ```
- 迁移文件在 `migrations/`，**没有迁移记录表**，靠人工按顺序执行：
  `v4 → v5 → v9 → v10 → v11 → v12 → v13 → v14 → v15 → v16`（v1–v3 不在仓库，早期已建表）。
  ```bash
  npx wrangler d1 execute english-dictation-db --remote --file=migrations/v16.sql
  ```
- 备份 / 导出（**含真实学生数据，勿提交 git**）：
  ```bash
  npx wrangler d1 export english-dictation-db --remote --output=../_backup/d1-$(date +%F).sql
  ```

**线上现有表（25 张表 + 18 个索引，2026-12-27 核对）**：

| 表 | 用途 | 备注（行数为 12-27 快照） |
|---|---|---|
| `daily_packs` | 每日词包 | `student_id, day_key, kind(weekday/weekend), n, words_json, review_json, ...`；每生每天一行（10 行） |
| `daily_attempts` | 每一遍：题序/码/照片/自判/改判 | PK `(student_id, day_key, attempt)`；核心列：`code, zh_code, study_order_json, listen_json, zh_json, phase, study_at, photo_a_key, photo_b_key, self_json, self_at, prev_states_json, official_at, audit_json, audit_at, audit_by, audit_changed`（11 行） |
| `daily_reads` | 每日读英文录音记录 | PK `(sid, day, word)`；`r2_key, mime, ms, at`（2 行） |
| `word_state` | 词级记忆状态 | PK `(sid, word)`；`s, due_day, lapses, streak, master, ok_n, all_n, updated_at, rt`（417 行，368 词+基础词等） |
| `progress_snapshots` | 旧 SPA 整份进度 JSON（内含 `wordState` 与 `spellMiss`） | PK `student_id`（3 行）；每日听写判分也会同步更新它（对删 `spellMiss`、错写 `spellMiss=当天`） |
| `answers` | 逐题流水 | 旧 SPA 每次答题一行（4003 行）；含 `rid/ms/attempts/peek/fast/kind/mash/...` |
| `sessions` | 旧 SPA 每次会话 | 137 行 |
| `day_log` | 旧 SPA 每日汇总（有效时长、必做、分段） | 33 行 |
| `daily_stats` | 旧 SPA 每日统计 | — |
| `day_plan` / `seg_log` | 旧 SPA 每日计划 / 分段日志 | — |
| `test_runs` / `test_items` | 单元闸门、周测 | — |
| `paper_grades` / `paper_misses` | 纸面判题结果 / 判错词明细（U6 纸面判题 + 每日听写判错都会写入 `paper_misses`） | `paper_grades` 0 行 |
| `paper_shots` | 纸笔段照片留底 | 纸笔段已停用 |
| `app_settings` | 全局设置键值：`shuffle_salt`、`shuffle_mode`、`parent_rules` | 3 行 |
| `parent_pin` | 家长解锁码哈希（单行 id=1） | 1 行 |
| `students` | 孩子档案：`p1`（哥哥）、`p2`（弟弟）、`__paperui`（验收用） | 3 行 |
| `app_events` / `shares` / `report_out` / `wordbooks` / `test_*` … | 启动事件 / 分享 / 战报 / 词册 / 测验 | 旧 SPA 配套 |
| **已废弃但留档** | `daily_rounds`、`daily_grades`（12-19 的旧「两轮」版每日听写，已被 `daily_attempts` 取代，代码不再用） | 保留不删，别往里面写新数据 |

> 线上 `sqlite_master` 的完整 25 张表：`answers, app_events, app_settings, daily_attempts, daily_grades, daily_packs, daily_reads, daily_rounds, daily_stats, day_log, day_plan, paper_grades, paper_misses, paper_shots, parent_pin, progress_snapshots, report_out, seg_log, sessions, shares, students, test_items, test_runs, word_state, wordbooks`（另加 18 个索引）。没有单独的 `spell_miss` 表：错词标记在 `progress_snapshots.data.spellMiss`（词→日期）里，错词明细在 `paper_misses`。

### 5.4 R2 对象存储

- 桶：`english-dictation-audio`（绑定 `BUCKET`）。
- key 前缀约定：

  | 前缀 | 内容 | 写入方 |
  |---|---|---|
  | `words/`、`tracks/`、`manifest.json` | 单词/整轨音频与清单（Pages 的 `/audio/*` 代理读取） | 早期上传脚本（本地 `public/audio` 是同一批文件） |
  | `daily/<sid>/<day>/<a 或 b>-<attempt>-<ts>.<ext>` | 每日听写 A/B 卷照片 | `daily-grade.ts` |
  | `reading/<sid>/<day>/<word>-<uid>.<ext>` | 读英文录音 | `reading.ts` |
  | `records/<sid>/<day>/<track>/<no>-<word>-<uid>.<ext>` | 旧跟读录音 | `record.ts` |
  | `papers/<sid>/<day>/<uid>.<ext>` | 旧纸质卷照片 | `upload.ts` |

- 照片/录音**没有设置生命周期自动清理**（见已知限制）。数据库只存 key，不存二进制。
- 取图/取录音统一走 `/api/daily-media`（校验参数后从 R2 读），不要直连 R2。

---

## 6. VPS 侧详解（nginx / 静态站 / 证书 / 部署脚本）

### 6.1 机器

| 项 | 值 |
|---|---|
| IP | `154.26.232.104`（洛杉矶） |
| 系统 | Debian GNU/Linux 12 (bookworm)，内核 6.1 |
| 规格 | 1 vCPU，内存 457MiB（+256MiB swap），根分区 6.9G（已用约一半） |
| 已装软件 | nginx 1.22.1、certbot、acme.sh、xray（与本站无关的代理，端口 10037/127.0.0.1:45987，**别动**）；**没有 Node.js**（不要在 VPS 上跑 npm） |
| 登录 | `ssh -i ~/.ssh/vps_ting root@154.26.232.104`（仅密钥登录） |
| 主机名 | `ldj` |

### 6.2 nginx 站点配置

在 `/etc/nginx/sites-enabled/`：`t.conf`、`admin.conf`（`t.conf` 是实际生效的独立文件，与 `sites-available/t.conf` 旧备份不完全相同；`admin.conf` 是软链）。

**`t.conf`（t.5208090.xyz + ting.5208090.xyz）要点**：

- `root /var/www/t; index index.html;`，`client_max_body_size 4m`，开 gzip。
- `location /api/ { proxy_pass https://tingxie.5208090.xyz; }` —— 带 `Host: tingxie.5208090.xyz`、`proxy_ssl_server_name on`、超时 120s、请求体上限受 `client_max_body_size 4m` 约束（每日页把照片压缩到约 100–300KB 再传，所以 4m 够用）。
- `/assets/`、`/audio/`：`add_header Cache-Control "public, max-age=31536000, immutable"`，`try_files $uri =404`，关 access_log。
- `location = /sw.js`：`no-cache, must-revalidate`。
- `location = /index.html`：`no-cache, must-revalidate`。
- `location ^~ /paper/ { add_header Cache-Control "no-cache, must-revalidate"; try_files $uri =404; }`：2026-12-27 新增。独立练习页文件名不带哈希，必须每次回源校验；此前没有该规则，浏览器会启发式缓存旧 `daily.html`。改前备份在 VPS `/root/t.conf.bak-20261227-paper-cache`。
- `location / { try_files $uri $uri/ /index.html; }`（SPA 路由回退）。
- 80 端口：ACME 验证 + 301 到 https；443 证书 `/etc/letsencrypt/live/t.5208090.xyz/fullchain.pem`（SAN 含 `t.5208090.xyz`、`ting.5208090.xyz`，到期 2027-01-28，自动续期）。
- 日志：`/var/log/nginx/t-access.log`、`t-error.log`。

**`admin.conf`（admin.5208090.xyz）要点**：

- `root /var/www/admin;` 只有 `index.html`（+ 几个历史 `.bak-*` 备份文件）。
- `/api/` 同样反代到 `https://tingxie.5208090.xyz`（超时 60s）。
- `location / { try_files $uri $uri/ /index.html; add_header Cache-Control "no-store"; }`。
- 独立证书 `/etc/letsencrypt/live/admin.5208090.xyz/`；日志 `/var/log/nginx/admin-access.log`。

### 6.3 `/var/www` 目录实况

```
/var/www/
├── t/                         ← ting/t 站点（约 315MB，2026-12-27；含历次旧 assets）
│   ├── index.html             ← 当前 SPA 壳（1,077B，只引用 assets/index-j52VtNqs.js 等）
│   ├── sw.js                  ← Service Worker（每次构建重新生成）
│   ├── manifest.json          ← PWA manifest
│   ├── icons/                 ← 图标（apple-touch-icon、icon-192、icon-512）
│   ├── assets/                ← 带哈希的 js/css；历次构建累积 67 个文件 47MB（见下「清理」）
│   ├── audio/                 ← 267MB：manifest.json、words/（逐词）、tracks/（整轨）、text/（课文整句 2.8MB）
│   ├── paper/
│   │   ├── daily.html         ← 当前每日听写页（83,881B）
│   │   └── u6.html            ← 旧 U6 AI 判题页（91,207B）
│   └── （历史垃圾文件）        ← 见下面说明
├── admin/
│   ├── index.html             ← 后台单文件（27,429B，2026-12-07）
│   ├── index.html.bak-1203 / .bak-1206 / .bak-1206b / .bak-1207
│   └── .well-known/
└── html/                      ← 系统默认占位目录，不用
```

**历史垃圾文件（可删）**：`/var/www/t/` 下有几个 1077 字节的假文件：`.html`、`.js`、`.json`、`index-BB6op0WM.css`、`index-BqSmQ_vL.js`、`apple-touch-icon.png`、`icon-192.png`、`icon-512.png`（根目录版本；真正在用的是 `icons/` 子目录）。是早期部署脚本用 curl 拉 Pages 上 308 跳转地址时留下的壳文件。删除不影响访问，建议清理。

**旧 assets 清理（可选）**：nginx 只按 `index.html` 引用取文件，`assets/` 里旧包不会再被请求，但 deploy 脚本只增不删。清理前先查出当前引用：
```bash
ssh -i ~/.ssh/vps_ting root@154.26.232.104 '
  cd /var/www/t
  keep=$( { grep -oE "/assets/[A-Za-z0-9_.-]+" index.html; grep -oE "\"/assets/[A-Za-z0-9_.-]+\"" sw.js | tr -d "\""; } | sed "s|^/||" | sort -u )
  echo "$keep"
  # 确认无误后再删（先 ls 看）：
  # for f in assets/*; do echo "$keep" | grep -qxF "$f" || rm -f "$f"; done
'
```

### 6.4 `scripts/deploy-vps.sh` 做了什么

脚本在本地运行，逻辑分四步（**不要直接改脚本去 rsync，原因写在注释里**）：

1. 从本地 `dist/index.html` 和 `dist/sw.js` 里挑出本次打包的 `/assets/...` 文件名；再列出 `dist/audio` 下所有 mp3/m4a/manifest.json；连同 `index.html、sw.js、manifest.json、icons/*` 生成「路径 + 字节数」清单 `/tmp/vps-manifest.txt`（本次约 2239 行）。
2. **页面壳和小文件直接从本机推**：`index.html`、`sw.js`、以及 `dist/` 下除 `index.html` 外的所有 `*.html`（`paper/daily.html`、`paper/u6.html` 等）用 ssh `cat >` 写入 `/var/www/t/...`。原因：Pages 的 `*.html` 会 308 跳转，让 VPS 去拉会拿到 0 字节/空壳。
3. 把清单发到 VPS；VPS 逐行比对本机大小（`stat -c%s`），只把**大小不一致**的路径写进 `/tmp/need.txt`，然后 `xargs -P 12` 并行 `curl https://tingxie.5208090.xyz/<path>` 拉回来（最多重试 3 次）。这就是为什么：**VPS 的静态内容更新依赖 `tingxie.5208090.xyz` 能访问且已是新版本**——必须先部署 Cloudflare Pages，再跑 VPS 脚本。
4. 打印线上文件数与占用，结束。

> 注意：脚本**不管 `/var/www/admin`**。后台页面更新要手动传：
> `scp -i ~/.ssh/vps_ting admin/index.html root@154.26.232.104:/var/www/admin/index.html`
> （建议先 `cp index.html index.html.bak-$(date +%m%d)` 备份）。
>
> 注意：脚本也不会删 VPS 上的旧文件，只增改。

### 6.5 证书与系统定时任务

- Let's Encrypt 证书由 certbot 管理：`/etc/cron.d/certbot`（自动续期）+ `/root/.acme.sh` 的 acme.sh cron（历史遗留，也在跑）。
- 手工检查/续期：
  ```bash
  ssh -i ~/.ssh/vps_ting root@154.26.232.104 'certbot certificates; nginx -t && systemctl reload nginx'
  ```
- 服务器上**没有** Node/PM2 之类的常驻应用；只有 nginx、sshd、xray 三个监听。应用后端全在 Cloudflare。

---

## 7. 代码仓库详解（目录、前端、页面、后端、词库、测试）

### 7.1 仓库与本地位置

- GitHub：`https://github.com/ldj518/english-dictation`，分支 `main`。
- 本机：`C:/Users/51183/WorkBuddy/2026-10-01-15-56-41/english-dictation`（工作区根目录下；工作区里其它 `shot-*.png`、`verify-*.mjs`、`_shots/` 等是家长平时排查留下的截图和临时材料，不属于部署产物）。
- 当前 HEAD：以 `git log -1` 为准（2026-12-27 已发布周末加练区 + Service Worker 缓存修复，见 13.D）。

### 7.2 顶层目录

```
english-dictation/
├── index.html                 Vite SPA 入口（挂载 /src/main.tsx）
├── package.json               scripts：dev / build / test / typecheck / preview / deploy:vps
├── vite.config.ts             构建到 dist/；emptyOutDir:false（防止清掉独立生成的音频）
├── tsconfig*.json             TS 配置（前端 + functions 两份）
├── README.md                  早期文档（过时，以 HANDOVER.md 为准）
├── key.env / .env             本地密钥（gitignore，不入库）
├── src/                       React 18 + TS 旧 SPA（v28），见 7.4
├── public/                    原样拷进 dist 的静态文件
│   ├── paper/daily.html       ★ 当前主入口：每日听写页（单文件 HTML+内联 JS/CSS，83KB）
│   ├── paper/u6.html          旧 U6 54 词 AI 判题页
│   ├── audio/                 音频（gitignore：words/ tracks/ manifest.json 不进库；本地 281MB）
│   ├── icons/ manifest.json _headers _routes.json
├── functions/                 Cloudflare Pages Functions 后端
│   ├── api/                   所有 /api/* 路由 + 以下划线开头的共享模块
│   └── audio/[[path]].ts      /audio/* → R2 代理
├── admin/index.html           后台单文件（部署到 VPS /var/www/admin，不在 dist 里）
├── migrations/v4..v16.sql     D1 迁移脚本（顺序执行）
├── scripts/                   构建/音频生成/部署/验收前工具（一堆历史 Python 脚本，见 7.8）
├── tests/all.test.ts          单测聚合入口（166 条）
├── verify-*.mjs               Puppeteer 验收脚本（核心 10 个见 7.10）
├── dist/                      构建输出（gitignore；约 386MB 含 281MB 音频；部署用它）
└── .github/workflows/deploy.yml   push main → 自动部署 Pages
```

### 7.3 构建（本地）

```bash
cd english-dictation
npm install                 # Node 22；会装 wrangler 4.145.0 等
npm run build
# 等价于：
#   tsc -b
#   tsc -p tsconfig.functions.json
#   vite build                     → dist/（index.html + assets/index-<hash>.js/css + 拷贝 public/*）
#   node scripts/gen-sw.mjs        → 按 index.html 引用生成 dist/sw.js（预缓存本次 JS/CSS/图标；版本号=内容指纹）
```

- `dist/sw.js` 的 `VERSION` 取「预缓存文件实际内容 + `paper/daily.html`、`paper/u6.html` 内容 + `scripts/sw-template.js`」的 SHA-256 前 10 位，不再只哈希文件名清单。只改练习纸而后端/SPA 没变时，版本号也会变，SW 激活时删除旧 `shell-*` 缓存。`src/lib/sw.ts` 注册地址另带 `r=20261227-cachefix`，用于强制旧客户端换到新的 SW URL。别再改回只按文件名算版本。
- `dist/` 里的 `audio/` 来自本地 `public/audio/`（约 281MB）；**新克隆仓库没有 `public/audio`**（被 `.gitignore` 排除），需要从 VPS `/var/www/t/audio` 拷回，或用 R2 里的 `words/ tracks/ manifest.json` 下载；否则本地构建出的 `dist/audio` 是空的（但 VPS 同步脚本只同步清单内的音频，不会误删 VPS 已有的音频；Pages 的 `/audio/*` 来自 R2，也不依赖本地 `dist/audio` 里的文件内容，只影响 VPS 首次空机部署和 `gen-sw` 无关）。
- 本地 `vite.config.ts` 没有配 API 代理；`npm run dev` 只跑前端静态，`/api` 请求会 404。需要真实后端时请用线上站点或 `wrangler pages dev`（当前仓库无 `wrangler.toml`，D1/R2 绑定建在 Cloudflare 控制台，本地直连后端需要另行用 `--d1`/`--r2` 指定；日常验收脚本都用 mock，不依赖后端）。

### 7.4 旧 SPA（`src/`，v28）

- 入口 `src/main.tsx`：`BrowserRouter`，路由表（节选）：
  `/`（Home）、`/hall`（每日课程/入口）、`/today`（旧的每日闯关，含基础词→到期复习→句子→加练）、`/midterm`（期中冲刺，窗口已过）、`/learn/:id` `/listen/:id` `/spell/:id` `/d/:id`（听写/学习/拼写）、`/review`、`/exam/:id`、`/test/:unit`、`/stats`、`/words`、`/settings`、`/print/:id`、`/paper/:id`、`/parent`、`/train`、`/games*`、`/translate/:id`、`/read/:id`、`/s/:id` 等 30 多条。
- **当前实际主入口已改为每日听写页**：`Home.tsx` 里旧的 22 词 `TodayCard` 已下线（代码保留），换成卡片「📝 今日听写练习（5 词 / 周末 10 词）」→ `/paper/daily.html`；`Hall.tsx` 也有同样入口。`/today` 等旧闯关页仍可直达，但日常不用。
- 关键模块：
  | 文件 | 作用 |
  |---|---|
  | `src/lib/api.ts` | 前端 API 客户端，`BASE='/api'`；fire-and-forget，超时 12s；后端不可达不打断学习（localStorage 是旧 SPA 的事实来源） |
  | `src/lib/store.tsx` / `storage.ts` | 全局状态、localStorage 读写、`eng-dict-v1:<sid>` 结构（`wordState / spellMiss / ...`） |
  | `src/lib/memory.ts` / `qbank.ts` / `todayPlan.ts` / `dayScope.ts` / `plan.ts` | 记忆曲线、出题、排课（详见第 8 节） |
  | `src/lib/keyGate.ts` | 乱敲/蒙键判据 `isMash` |
  | `src/lib/letterDiff.ts` | 答错时找「第一个字母岔口」 |
  | `src/lib/player.ts` / `assets.ts` | 音频播放：统一用词的 `q.file` 拼 `/audio/...`；**不要按词名重新查 manifest**（异步加载期会回落系统 TTS，微信静默） |
  | `src/lib/sw.ts` / `scripts/gen-sw.mjs` | Service Worker 注册与生成（预缓存壳，页面导航 network-first 3.5s 超时回落；版本号内容指纹含独立练习页，避免旧 daily.html 长期留在 shell 缓存） |
  | `src/lib/parentLock.ts` / `Parent*.tsx` | 旧家长中心（新需求已放到每日页的家长面板） |
  | `src/data/words.json`（368 词）、`basewords.json`（234 小学高频基础词，unit=extra）、`sentences.json`、`tasks.json`、`midterm.ts` | 词库与任务数据（内置） |
- localStorage 主要键：`eng-dict-v1:<sid>`（进度）、`eng-dict-profiles`、`eng-dict-active-profile`、`eng-dict-daystash`、`eng-dict-sessdone`、`eng-dict-resume`、`eng-dict-shuffle-mode`、`eng-dict-shuffle-salt`、`eng-dict-books`、`eng-dict-device-owner`；每日页另有 `eng-dict-parent-until`（家长解锁到期时刻）。

### 7.5 每日听写页 `public/paper/daily.html`（★ 最重要，单文件约 83KB）

结构：顶部进度条（①学 ②读英文 ③听写 ④自己判）、各步骤 section、家长面板、隐藏的 `#printArea`（打印用）、内联 `<script>`（约 1200 行）。没有构建步骤，直接放 `public/paper/`，构建时原样拷到 `dist/paper/`。

**页面内关键函数（按执行顺序）**：

| 函数 | 作用 |
|---|---|
| `loadAll()` | 取 `studentId`（`activeProfileId()`：localStorage `eng-dict-active-profile` → `eng-dict-profiles[0]` → 非本地环境回落 `p1`）、`bjToday()` 北京日期；`GET /api/daily-pack` + `/audio/manifest.json`；`routeByState()` 按 `PACK.cur.phase` 恢复步骤（刷新不丢进度） |
| `renderStudy()` / `playAllStudy()` / `updateStudyGate()` | ①学：词卡按 `cur.study` 顺序，每词 ↗ 播放（`AUDIO_MAP[word] → /audio/<file>`），计数 2 遍 + 显示 `studyAt+minStudyMs` 倒计时；`goRead` 需「全部听满 2 遍」且时间到 |
| `renderRead()` / `paintRead()` / `startRec()` / `uploadRec()` | ②读英文：先看中文+英文+🔊；点「遮住英文」→ 逐词 `MediaRecorder` 录音 → `POST /api/reading`（失败/不支持只提示不卡流程）。`REC_OK` 检测浏览器能力 |
| `renderDictate()` / `dictOrder()` / `runDictPlay()` / `paintStage()` | ③听写：A 卷（`dictOrder()` 即 `PACK.cur.listen`）逐词播 2 遍（每遍间隔 1.2s/6s），播完才能点「去拍 A 卷」；A 卷拍照提交回执后出现「A 卷已交给家长，开始 B 卷」；B 卷按 `PACK.cur.zh` 列出中文题号 n+1..2n |
| `openPhotoFor()` / `compressImage()` / `submitPhoto` 事件 | 拍照（摄像头或选文件）→ canvas 压成 jpeg（质量 .82）→ `POST /api/daily-grade` a-photo/b-photo；A 卷回执不透露答案 |
| `renderSelfGrade()` / `selfRow()` / `updateSelfGate()` | ④自判：A 列表按 `cur.listen` 排（题号 1..n）、B 列表按 `cur.zh` 排（题号 n+1..2n）；每行显示词/中文+✓对/✗错，默认空白，全部点完才能交；提交 `POST /api/daily-grade self-grade` |
| `showResultView(attempt, selfObj, extra)` | 结果/判罚卡：**按 A 卷听音写题序（`cur.listen`）重排**后端返回的 `wordStatus`（后端按 `words` 原序返回，不能直接用）；每行标 `A·k` 与 `B·k`；罚写清单也按该序；显示 `两向都过/听音写/看中文写/罚写` 汇总；有「换顺序再练一遍（不计分）」按钮（attempt < maxAttempts=2 时）。改判后再进结果页也是同序 |
| `doRestart()` | `POST /api/daily-pack {action:'restart'}` → 替换整个 `PACK` → `routeByState()`；已判=进入 attempt+1，未判=同 attempt 重洗 |
| `applyLocalDaily(ws, day)` | 正式遍判分后同步写本机 `eng-dict-v1:<sid>`（对：S≥prev 且至少 8、due=+3、streak+1、删 spellMiss；错：S=1、due=+1、lapses+1、streak=0、master=0、spellMiss=day）；只对 `attempt=0` 且服务端 `j.official` 时调用 |
| `renderParentPanel()` | 家长面板：今日词表（`curWords()` 按 `study` 序）+ 平日认读区 / 周末回炉词与短语加练（明示只加练不计分）；打印按钮（练习纸 / A 卷 / B 卷 / 周末句子 / 全部；周末练习纸按钮标出回炉/短语数量）；句子答案；日期选择；`loadReview()` |
| `refreshPack()` | **家长入口打开时、每次点打印前**重拉 `GET /api/daily-pack` 覆盖 `PACK`（解决「孩子在另一台设备换顺序后家长页还是旧序」）；若遍次/码变了会重新渲染面板 |
| `renderReview()` / `loadReview()` | 按日期取 `/api/daily-grade` + `/api/reading`：录音回放（`/api/daily-media?...&word=`）、每遍照片（`slot=a/b`）、逐题核对表（A 卷按 `a.listen` 排、B 卷按 `a.zh` 排，题号与打印一致）、孩子自判 ✓/✗、家长改判按钮与「保存改判」→ `POST audit`；`canAudit===false`（升级前旧数据）只读 |
| `buildPrintArea()` / `printArea(part)` | 生成 4 类纸：`learn`（`study` 序练习纸：工作日 5 词 + 认读区 8 词；周末 10 词两栏 + `pxExtraRows` 生成的回炉区 6 词和短语区 3 条，题面只印中文+首字母提示，英文答案在右侧 `pxans` 折叠栏，配使用说明）、`dictA`（题号 1..n + 罚写区：5 词 10 行 / 10 词 8 行；5 词时放大 `.smalln`）、`dictB`（`zh` 序中文题 n+1..2n + 罚写区）、`sent`（仅周末：5 句选词填空）。`printArea` 先 `refreshPack()` 再生成，然后给 `body` 加 `printing print-<part>` 调 `window.print()`；页数：平日 3 页 / 周末 4 页（10 词 + 加练区仍在同一张练习纸）。**周末一页版防溢出**：真实词包常有 3 个词带「变形」行，且回炉词中文释义可达 24 字、英文答案可达 22 字符；周末专属 `.psheet.weekend` 把主词块间距收紧（书写行高不变），加练区提示列加宽到 74mm、行高 5.05mm，题面 >26 字套 `.pxask.pxlong`、答案 >19 字符套 `.pxans.pxlong` 自动缩字。2026-12-27 用线上真实 `p1` 词包在 Chrome 实打，练习纸内容底 279.1mm（原 291mm 溢出）；改动后务必同时跑 mock 压测与真实/长释义词包 PDF 页数。正式 A/B 卷仍**不印英文答案**（B 卷只有中文）；只有周末练习纸的折叠答案栏印了加练答案。 |
| `routeByState()` | 刷新恢复：`phase==='study'`→学；`phase==='done' && self`→结果；`hasB`→自判；`hasA`→听写 B 卷；否则 A 卷 |

**版面规则（防抄）**：A 卷只有题号和四线格、右上角 `今日码 = code`；B 卷带中文、右上角 `zhCode`（两码不同，`makeAttemptOrder` 保证本遍与上一遍的码不重复）；A 卷交照片后要求交给家长收走再做 B 卷；结果页/自判页不显示未判的答案给抄袭留空；练习纸明示「先抄 3 英 2 中」但那是学习环节，与听写卷分开。

### 7.6 旧 U6 页 `public/paper/u6.html`

- U6 54 词的旧听写/填空/打印页，曾接 DeepSeek 视觉模型拍照判题：`POST /api/paper-grade`（需要 Pages Secrets：`VISION_API_KEY`，可选 `VISION_API_URL`、`VISION_MODEL`，默认模型见 `paper-grade.ts` 顶部）。没有 key 时返回 503「先人工对照答案批改」。
- 每日听写已去掉大模型（自己判+家长改判），**改每日页时不用动这个文件和 `paper-grade.ts`**；保留仅为兼容。

### 7.7 只读后台 `admin/index.html` + `functions/api/admin/live.ts`

- 单文件页面，无构建；部署在 VPS `/var/www/admin/index.html`。
- 输入口令后请求 `GET /api/admin/live?k=<口令>&days=14&day=YYYY-MM-DD&studentId=p1`（VPS admin.conf 反代到 Cloudflare）。
- 返回并展示：今日实时汇总、当天中断（`breaksOf` 从逐题流水算）、分段（`segRuns` 按连续题型切）、逐题明细、近 N 天日报表、词库与队列健康、近 7 天错词、音频异常等。支持点日期看历史某天（用当天最后一题时刻当 now）。
- **只读**：整个 `live.ts` 没有任何写 SQL；与学习端不同源，天然碰不到学习端 localStorage。口令校验：`env.ADMIN_KEY || '201309'`（`k` 查询参数或 `X-Admin-Key` 头）。

### 7.8 词库、音频与数据文件

- 单词元数据：`functions/api/_wordData.ts`（每个词：中文、音节 `sy`、变形 `f`、例句 `ex/exc`；单元 `u`）；前端 `src/data/words.json`（368 词）；基础词 `src/data/basewords.json`（234 个小学高频，unit=extra，每天 5 个只考写，≤3 字母不给首字母）；句子 `src/data/sentences.json`。
- 音频（`public/audio/`，本地 281MB）：
  - `manifest.json`（约 231KB）：`{ tracks:[{id,file,items:[{no,word,cn,file}]}], words:{ 单词: "words/xxx.mp3" }, bitrate, rate, gen }`。
  - 当前实测：`words/` 2761 个文件，`tracks/` 48 个文件，`text/` 157 个文件；manifest 有 49 条 track、602 个 word 键。
  - `public/audio/words`、`tracks`、`manifest.json` 被 `.gitignore` 忽略，所以**新 clone 无音频**；从 VPS `/var/www/t/audio` 拷或从 R2 桶下载。
  - 生成/重制脚本在 `scripts/build-audio*.py`（早期用 TTS + 后处理；需要相应环境，不建议新人重跑）。**新增一个词必须确认它在 `manifest.json` 的 `words` 里有 `file`**，且文件存在于 `public/audio/words/`、R2 `words/`、VPS `/var/www/t/audio/words/`；否则页面会静默退化（微信 X5 无英文 TTS 语音包，不报错），可用 `verify-audio-match.mjs` 排查。
- `scripts/` 其余：`gen-sw.mjs`（构建后生成 SW）、`deploy-vps.sh`（VPS 同步）、`gen_paper_u6.py` + `paper_u6.tpl.html`（生成 u6 页）、`run-tests.mjs`（单测入口）、早期 `deploy-pages.py` / `ship.py` / `upload-r2.py` / `logic-test.ts` / `smoke.tsx` / `backfill-*.ts` / `_zz_*` 等（历史脚本，不必用；`_zz_*` 是音频实验）。
- 工作区根目录（仓库外）`_shots/`、`shot-*.png`、`verify-*.mjs` 等是排查过程产物；`_webdata/`、`_tmp/`、`_bak/` 等含真实数据，已在 `.gitignore`。

### 7.9 数据库迁移清单

| 文件 | 内容 |
|---|---|
| `v4.sql` | `word_state`、`day_log`、索引；`sessions/answers/daily_stats` 加列（ms/attempts/peek/fast/eff_sec…） |
| `v5.sql` | `test_runs`、`test_items`、`day_plan`、`seg_log`、`report_out` |
| `v9.sql` | `paper_shots` |
| `v10.sql` | `answers` 加 `rid/seg/choice/aud/re`；`rid` 唯一索引（幂等） |
| `v11.sql` | `answers.mash`（乱敲标记） |
| `v12.sql` | `word_state.rt`（重教冷却）；`idx_answers_day_kind` |
| `v13.sql` | `paper_grades`、`paper_misses`（U6 判题错词） |
| `v14.sql` | 第一版每日听写：`daily_packs`、`daily_rounds`、`daily_grades` |
| `v15.sql` | `daily_rounds` 加 `listen_json/listen_at/listen_grade_id`（旧设计，后被 v16 取代） |
| `v16.sql` | **当前版本**：`daily_attempts`（一遍制核心）、`daily_reads`（读英文录音）、`daily_packs.review_json`（原为平日认读区数组；2026-12-27 起周末复用为 `{version:1,rework:[],phrases:[]}` 加练区对象，无需新增迁移） |

### 7.10 测试与验收

- 单测：`npm test` → `scripts/run-tests.mjs` 用 esbuild 打包 `tests/all.test.ts` 运行；**当前 166 条全过**（覆盖判分、记忆曲线、乱敲判据、排课、每日词包、`makeAttemptOrder`、`gradeSelfMarks`、认读区、周末回炉/短语加练、纸面判题等）。
- 浏览器验收（Puppeteer + 本机 Chrome，`BASE=http://127.0.0.1:4173`，先 `npx vite preview --port 4173`）：
  | 脚本 | 项数 | 验什么 / 注意 |
  |---|---|---|
| `verify-daily.mjs` | 97 | **每日听写全流程**（周末 10 词 + 工作日 5 词）：mock 所有 API/音频；验学习时长、录音上传、A/B 分卷、自判默认空白、结果表按 A 卷题序、罚写清单同序、加练换序后结果表跟变、家长打开/打印前重拉词包、家长重排后练习纸/B 卷跟着变、改判、日期翻页；周末练习纸另验 6 回炉词 + 3 短语、题面只印中文+首字母提示、右侧折叠答案栏、不计分且不进 A/B 卷，工作日不出现加练区；**压测 fixture 周末 3 个词带变形行 + 一条 22 字符长答案，验 `.pxans.pxlong` 自动缩字**；打印 4/3 页 PDF。**只改 daily.html 文案/结构后要同步这里的断言** |
  | `verify-today-spell.mjs`(53) / `verify-blocks-stuck.mjs`(50) | 旧 `/today` 拼写与分段逻辑；要 4173 预览 | 日期敏感脚本会平移 Date（blocks 钉 12-03） |
  | `verify-reteach.mjs`(16) | 重教通道 | 4173 |
  | `verify-paper-u6.mjs`(71) | U6 页 + `/api/paper-grade` | 4173 |
  | `verify-sess.mjs`(6) | 周末三场（12-12） | 4173；日期钉 12-12 |
  | `verify-choice-redo.mjs`(9) / `verify-pick-lock.mjs`(6) | 四选一答错重做 / 3 秒锁 | 需要 4180 预览 |
  | `verify-base-audio.mjs`(7) / `verify-audio-match.mjs` | 基础词音频；音频清单与文件匹配（需 4177 dev server） | 音频类改动后跑 |
  | 其它 `verify-*.mjs`（midterm、paper-off、pick、redo2、teach、audit、fix…） | 历史一次性验收，按需参考 | — |
- 类型检查：`npm run typecheck`（`tsc -b && tsc -p tsconfig.functions.json`）。
- 验收脚本里所有日期都是**钉死**的（如 `DAY='2026-12-20'`），不是今天；改日期相关逻辑时注意测试里平移 Date 的写法。

---

## 8. 业务规则与学习引擎（口径，改之前必读）

### 8.1 每日听写（当前主线）

- 选词：平日 5 个、周末 10 个（`isWeekendDay`）；`pickDailyWords` 决策顺序大致为：昨天没交整批 carry → 昨天错词（正式+加练）占位 → 周末从旧单元错词抽 2 → 按 `TEACH_UNIT_IDS = unit01..06`（教学进度到 U6，**不是日期锁**）出未学/新词 → 弱词兜底。词包当天冻结在 `daily_packs`。
- 范围锁：`SCHOOL_UNIT='unit06'`（学校讲到 U7 才改这几行，见 `_dailyCore.ts` 顶部常量）。
- 认读区：工作日 `pickReviewWords` 选 8 个不考的词（错词库 `lapses>0` 优先、已学范围、排除今天、同日稳定），只印在练习纸；周末不加认读区，改印下面独立的加练区。
- 周末加练区：`pickWeekendPractice` 选 `rework`（最多 6 个）+ `phrases`（最多 3 个），存在词包 `review_json`，只供练习纸打印、不计分不改 `word_state`。回炉词先选 `lapses>0` 且未毕业（`master!==2`）的已学范围词，按错次/弱度/到期排序；不足再补未掌握弱词；始终排除今天 10 词、范围外、已毕业词。短语从已学过的固定搭配池按需+当天稳定轮换抽，排除今天与回炉区；不足时先补其他已学多词短语，最后才补今天词包自带的可用短语。没有候选就少给或不给，不凑新词。已存在的旧周末词包在首次 GET/POST 时懒补一次，不动原 10 词、题序、照片或成绩。
- 评分：`gradeSelfMarks`——A 卷按 `listen` 映射，B 卷按 `zh` 映射；`bothOk = listenOk && zhOk`；错 → `SELF_PENALTY_WRONG = 5` 遍，不叠加；`penaltyTotal = 5 × 错词数`。
- 正式遍（attempt 0）结果落库（`applyDailyResult`）：
  - 对：`S = min(60, max(prev.S, 8))`、`due = day+3`、`streak+1`、`ok/n+1`、删 `spellMiss`。
  - 错：`S=1`、`due=day+1`、`lapses+1`、`streak=0`、`master=0`、`spellMiss[word]=day`。
  - 同时写 `word_state`、`paper_misses`（错词明细）、`progress_snapshots`（data 内 `wordState` + `spellMiss`：对删、错记当天）；`daily_attempts` 存 `prev_states_json`（判前每个词的快照，缺省给默认值——这是改判能正确重算的前提，见 `_dailyStore.readPrevStates`）。
- 家长改判：`audit` 从 `prev_states_json` + 最终 `marksA/marksB` 整体重算，不累加、不抵消；`audit_changed` 只统计相对孩子自判改了几格。
- 加练（attempt 1、2）：只留档，不写 `word_state`、不计分；加练写错的词次日仍会被 carry 优先。

### 8.2 旧 SPA（v28）学习引擎要点（仍然有效，别破坏）

- **硬约束**：
  1. 防泄题：听写屏绝不渲染英文答案；答错才给，且给了就得闭卷重打（`RecallGate`）。
  2. 分数只认首答；输出不能有 AI 味。
  3. 密钥只在 `key.env`（忽略）；日期一律北京时间 dayKey。
  4. 门槛用绝对时刻（时间戳），不用「还剩几秒」，否则刷新即绕过。
  5. 任何「校验通过才放行」必须留出口，否则死锁。
  6. 模式唯一事实源 = D1 `app_settings`。
- **记忆状态**：`S` 是记忆强度（天）：答对 ×2 封顶 60，提示/速答 ×1.5，答错归 1；`S≥32 && streak≥3` 毕业。错词本 `ss` 连续 3 天每天首答从零写对 → 7 天观察期 → 回考对 → `master=2`；选义答错不归零 `ss`。`S≥4 才出拼写` 是错的（S 由四选一堆出来，不等于会写）；`spellMiss` 独立一条线：拼写见过的错词一律优先出拼写。
- **重教通道**（`lapses≥8 && n≥5 && ok/n≤0.5 && 3 天冷却`，字段 `rt`）：出两张卡（教学卡允许显示完整词形 + 遮住打一遍），`scored:false`、打的那张 `must:true`；走完只写 `due=明天、rt=今天`，不动 S/lapses/ok/n；一天最多 3 个。`noteReteach` 必须更新 `at`。
- **答错岔口**：`letterDiff` 只报第一个字母岔口的「你写成 X / 第 N 个字母起不同 / 那里该是 r / 后面遮成点」，不猜漏写还是写错；「差在这，再打一遍」才进回忆关。
- **乱敲判据** `keyGate.isMash(input, word?, ms?)`：同字母连三 / 单字母占六成 / ≥4 无元音 / 键盘连排 4 个；与答案字母重合度 <0.5（但 `ms>8000` 时不生效）；只拦首答（`tries===0`）；误杀（如 aplee/famile/skool）按真实错答处理。处置：挡回→挡回+开中文→记错但不算必做→补满 3 遍克隆题。**验收脚本不要用 `zzz/qwert` 造错答**（会被判据拦下），从刚播的 mp3 反查词改一个字母。
- **排课**：唯一入口 `src/lib/todayPlan.ts` 的 `composeToday()`（纯函数）；范围/配额在 `dayScope.ts`（`MIN_MIN_WORK=15`、`settlePerDay=17`、周末三场 `minMinWeekend=45`、`weekendSessions=3`）；一场约 22 词/13 分钟。`TEACH_UNITS` 控教学进度（当前 `unit01..06`）。纸笔段（`PAPER_ON=false`）已关闭，不要再打开除非解决拍照提交。
- **旧 SPA 同步**：localStorage 是事实来源，`/api/progress` 推快照（节流），`/api/answer` 逐题落库（`rid` 幂等）；家长后台只看 `progress_snapshots`，不读静态 `word_state`。注意已知漏洞：**本地进度为空（换手机/清缓存）时，`build()` 不等服务器进度就排课，可能把已毕业词当新课教，下一场才恢复**（待修：store 暴露「首次拉取完成」标志，build 等它并设超时）。

### 8.3 学情背景（为什么这么设计，供判断优先级）

- 2026-11 期中（U1+U4）实考 23 分；之前把四选一正确率 46% 当掌握率，忘掉 25% 是蒙对基线；净掌握 = (46%−25%)/75% = 28%，正好对上实考。
- 12 月改版后（先读后写、A/B 分卷、自判+家长改判）：首答 40–59%，单题 17–27 秒，<5 秒交卷从大量降到每天 0–3 道；工作日 13–21 分钟。
- 错词形状：7 天去重 69 个错词，只错 1 天 39 个（散点），错 3 天以上 12 个（钉子：here/through/duckling/tiring/such/lightning/freezing/fog/affect/at the start/stay in/grain）。`lapses≥8` 约 50 个，正确率≤50% 约 107 个。
- 目标：每天稳定完成 5（周末 10）词的「学→读→听写→判」，先保正确率与书写，句子填空暂时只在周末 L1 选词（L2/L3 暂未做）。

---

## 9. 新人操作手册（本地跑、只读排查、改东西、发布、回滚）

### 9.1 第一次上手（30 分钟）

```bash
# 1) 打开仓库，装依赖，跑单测
cd C:/Users/51183/WorkBuddy/2026-10-01-15-56-41/english-dictation
npm install
npm test                 # 应看到 166/166 passed

# 2) 看线上健康
curl https://ting.5208090.xyz/api/health
# {"ok":true,...,"db":"ok",...,"bucket":"bound"}

# 3) 看最近数据（只读；需 key.env）
source key.env && export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
npx wrangler d1 execute english-dictation-db --remote --command \
  "SELECT student_id,day_key,kind,n,created_at FROM daily_packs ORDER BY day_key DESC LIMIT 10"

# 4) 看 VPS
ssh -i ~/.ssh/vps_ting root@154.26.232.104 'ls /var/www/t; tail -20 /var/log/nginx/t-error.log'
```

### 9.2 本地改完怎么验证

- 只改前端 SPA：`npm run build`，`npx vite preview --port 4173`，跑相关 `verify-*.mjs`；新开浏览器标签确认页面。
- 只改 `public/paper/daily.html`：不用完整 build 也可先手测，但 `dist/` 要重建（或手动拷 `public/paper/daily.html` 到 `dist/paper/`，**仅限本地测试**）才能被 preview 服务；`verify-daily.mjs` 依赖 4173 预览与 mock，改文案/选择器要同步脚本断言。
- 改后端（`functions/`）：`npm run typecheck`；本地没有直连 D1 的 Pages 运行时，需要时用 `npx wrangler pages dev dist`（自行配置绑定），**上线前务必在测试 studentId（如 `__wtest`）上端到端验证**，别直接拿 p1 测。
- 改完必须 `git status` 看有没有把含真实数据的临时文件加进去。

### 9.3 发布上线 SOP（严格按顺序）

```bash
cd english-dictation
git status                       # 确认工作区干净/改动符合预期
npm test && npm run typecheck    # 单测 166；类型
npm run build                    # 生成 dist/（含 index.html、sw.js、assets/index-新hash.js、paper/*）
# 若改了 daily.html：npx vite preview --port 4173 后 node verify-daily.mjs（97 项）

# ① 先部署 Cloudflare Pages（VPS 脚本要回头从 tingxie 拉资源，必须它先更新）
source key.env && export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
npx wrangler pages deploy dist --project-name=english-dictation --branch=main

# ② 再同步 VPS（约 2–3 分钟；会推 index/sw/paper 页面，对比 2200+ 文件，只拉大小变了的）
bash scripts/deploy-vps.sh

# ③ 核对两个站是同一包、daily.html 是同一份
for h in https://ting.5208090.xyz https://tingxie.5208090.xyz; do
  echo "== $h"; curl -s "$h/" | grep -o 'assets/index-[^"]*\.js'
  curl -sL -o /tmp/d.html "$h/paper/daily.html"; wc -c /tmp/d.html; md5sum /tmp/d.html
done
# 两站 index 引用的 js 文件名必须相同；daily.html 字节数/md5 必须相同。

# ④ 提交代码并推送（push main 会再触发一次 GitHub Actions 自动部署 Pages，内容相同；没配 Actions 也能用）
git add -A && git commit -m "..." && git push origin main
```

> 为什么先 Pages 后 VPS：`deploy-vps.sh` 让 VPS 用 `curl https://tingxie.5208090.xyz/...` 拉 assets/audio；如果 Pages 还是旧的，VPS 会拉到旧文件或 404。
> 也可以只 `git push` 让 Actions 部署 Pages，再手动跑 `deploy-vps.sh`；但 Actions 需要仓库 Secrets 有效（token 过期会失败），失败时看 Actions 日志，或直接用本地 `wrangler` 手动部署。
> 只改 `admin/index.html` 时：Pages/VPS 脚本都不管它，需单独 `scp` 到 `/var/www/admin/index.html`。

**回滚**：
- Cloudflare Pages：Cloudflare 控制台 → Workers & Pages → `english-dictation` → Deployments → 对旧部署点「Rollback」；或本地切到旧 commit 重新 build + deploy（需保持 `dist` 完整，包含对应 hash 资源；VPS 的 `assets/` 保留了历史文件，所以旧 hash 通常还在，页面壳 `index.html` 回退即可）。
- VPS：`git checkout <旧commit>` → `npm run build` → `bash scripts/deploy-vps.sh`；或直接手动把旧 `index.html` 推回 `/var/www/t/`（注意它引用的 assets hash 必须存在于 `/var/www/t/assets/`，历史上旧包基本都留着）。
- 数据库：迁移都是只增列/建表，回滚代码一般不用回滚库；实在要回退数据用发布前导出的 SQL 恢复。

### 9.4 备份与恢复

- **D1**（最重要）：`npx wrangler d1 export english-dictation-db --remote --output=../_backup/d1-YYYY-MM-DD.sql`（建议每周/每次大改前导一份；文件含真实学生数据，放仓库外的 `_backup/` 或加密云盘，不要 `git add`）。
- **R2**：照片/录音是家长核对材料，桶里数据未做自动备份；可用 `rclone`/`aws s3 --endpoint-url $R2_ENDPOINT` 同步到本地（密钥见 `key.env`）。
- **VPS**：真正要备的只有 `/etc/nginx/sites-available/*.conf`、`/var/www/admin/index.html`、`/etc/letsencrypt`；`/var/www/t` 可由仓库 + 音频重建。建议把 nginx 配置与 admin 页复制回仓库/云盘。
- **本地仓库**：定期 `git push`；`key.env` 与 `~/.ssh/vps_ting` 另行离线保管。

### 9.5 常见改动落在哪

| 想改什么 | 改哪里 | 之后 |
|---|---|---|
| 每日词数（周中/周末） | `functions/api/_dailyCore.ts`：`DAILY_N_WEEKDAY`、`DAILY_N_WEEKEND`；打印行数在 `daily.html` `buildPrintArea`（`penN` 等） | 单测/verify-daily 的 mock 也写死 5/10，需同步；不需要迁移（旧词包按新 n？注意旧当天已生成词包不会变，次日生效） |
| 教学范围（学到 U7） | `_dailyCore.ts` 顶部 `TEACH_UNIT_IDS`、`SCHOOL_UNIT`；旧 SPA `src/lib/dayScope.ts` 的 `TEACH_UNITS` | 重建页面/次日词包 |
| 学习最短时长 | `daily-pack.ts` 的 `needMs = n * 60_000`（页面文案在 `daily.html` `minLabel` 等） | verify-daily 用 `minStudyMs` 字段 mock |
| 罚写遍数 | `_dailyCore.ts` `SELF_PENALTY_WRONG`；纸面文案「5 遍」在 `daily.html`、`u6.html` | 搜一遍 `×5 / 5 遍` |
| 手机页面文案/按钮 | `public/paper/daily.html` | `verify-daily.mjs` 硬匹配文案/选择器，必须同步 |
| 新增/替换单词 | `src/data/words.json`、`functions/api/_wordData.ts`（元数据）、`public/audio/manifest.json` + `words/` 音频文件；上传 R2 `words/` 和 `manifest.json`；同步本地 `dist/audio` 后跑 `deploy-vps.sh` | 确认 manifest 有 `file`，跑 `verify-audio-match`；注意每日词包依赖 `_wordData` 的 `unit` |
| 首页入口/卡片 | `src/pages/Home.tsx`、`src/pages/Hall.tsx` | 重建 |
| 后台页面 | `admin/index.html` | 手动 scp 到 VPS `/var/www/admin/` |
| 家长 PIN / 后台口令 | PIN 用页面改（或删 `parent_pin` 后重设）；后台口令用 Pages 环境变量 `ADMIN_KEY` | 改完在客户端确认 |
| 部署/同步逻辑 | `scripts/deploy-vps.sh`、`.github/workflows/deploy.yml` | 脚本有注释解释每个绕坑的原因，改前先读 |

---

## 10. 家长 / 孩子使用说明（非技术）

**孩子每天：**
1. 手机浏览器打开 **https://ting.5208090.xyz**（或直接收藏 `/paper/daily.html`）。首页点「📝 今日听写练习（5 词 / 周末 10 词）」。建议固定用同一个域名，别在 `ting.` 和 `tingxie.` 之间切换。
2. 家长先把练习纸和 A/B 卷打印好（进入家长面板点打印：练习纸 1 张 + A 卷 1 张 + B 卷 1 张；周末多 1 张句子填空）。
3. ① 学：听每个词两遍，在练习纸上英文抄 3 遍、中文抄 2 遍；页面倒计时结束且都听满 2 遍才能下一步。
4. ② 看中文读英文：先点 🔊 听，记住后点「遮住英文」，逐词点「🎤 读」录音；不想录可直接点「读完了，开始听写」。
5. ③ 听写：拿 A 卷，点「开始播放」按随机题号听写（每词两遍，题号写在 A 卷上）；写完点「去拍 A 卷」拍照提交 → **把 A 卷交给家长收走** → 点「开始 B 卷」，按屏幕上的中文按题号写在 B 卷上 → 拍 B 卷。
6. ④ 自己判：对着两张卷子逐题点 ✓ 对 / ✗ 错（错、空、看不清都点 ✗，每个错词要抄 5 遍）；全部点完提交，看结果和罚写清单（按 A 卷题号排列），去卷子底部「罚写区」写。
7. 想再练一遍点「换顺序再练一遍（不计分）」——词不变，学习顺序、听写顺序、B 卷顺序和今日码全部换新，打印的卷子也会跟着变；每天最多加练 2 遍。

**家长：**
- 同一页面右上角「🔒 家长」→ 输解锁码（4–6 位，30 分钟内免输）。
- 面板里：今日词表（含平日认读区 / 周末只加练不计分的回炉词与短语说明）、打印按钮（练习纸 / A 卷 / B 卷 / 周末句子 / 全部；周末练习纸按钮显示回炉/短语数量）、句子答案（仅周末）、按日期翻看（◀ 前一天 / 后一天 ▶ / 日期选择 / 今天）。周末练习纸底部新增加练区：左侧只印中文和首字母提示，右侧英文答案栏沿虚线向后折；孩子先用折好的纸独立写，写完展开核对，错的圈出错处、订正后折回重写；短语可先看写再折回默写。正式听写前把整张练习纸收走。
- 「听写记录」里能看到每一遍的 A/B 卷照片、孩子自判、核对表（按卷面题号 A·1..n / B·n+1..2n），把 ✓/✗ 改成实际对错后点「保存改判」；状态会显示待核对 / 已核对·无改动 / 已核对·改了 N 处。旧版数据（升级前）只能看不能自动改判。
- 只读后台：**https://admin.5208090.xyz**，口令默认 `201309`，可看今日/指定日期的有效时长、中断、分段、逐题明细、近 N 天日报、词库队列、近 7 天错词。
- 孩子每次判完的正式成绩只认第 1 遍（正式遍）；加练不计分但错词仍会进次日优先复习。

---

## 11. 故障排查表

| 现象 | 先查什么 | 处理 |
|---|---|---|
| 页面打不开 / 证书报警 | `curl -I https://ting.5208090.xyz`、`ssh ... 'certbot certificates; nginx -t'` | 证书过期：`certbot renew` 后 reload nginx；nginx 配置错改回再 reload |
| 首页是旧版 / 点入口没反应 | 两站 `index.html` 引用的 js 哈希是否一致；浏览器 SW 缓存 | 重跑 `deploy-vps.sh`；确认发版走了 Pages 先、VPS 后；若服务端已是新版但设备仍旧，见下一行 |
| 已发版但手机/电脑仍显示旧练习纸（打印没有周末加练区） | 服务端：`curl.exe -sS -L https://t.5208090.xyz/paper/daily.html \| wc -c` 应为 88,927；线上首页应引用 `index-j52VtNqs.js`，`sw.js` 的 `VERSION` 应为 `3b0eddf501`。设备端 DevTools → Application → Service Workers / Cache Storage 看旧 SW 与 `shell-*` | 服务端旧：先部署 Pages 再跑 `deploy-vps.sh`。服务端新但设备旧：多为旧 SW 的 `shell-8cdeceb3a3` / `shell-6639eb1006` 或浏览器 HTTP 缓存；完全关闭该站点标签后重开，电脑 Ctrl+F5，手机用无痕/隐私窗口或清除 `t.5208090.xyz` 的网站数据。新 SW 激活会删旧 `shell-*`；`t` 的 `/paper/` 已 no-cache，以后无需手动清 |
| 打印练习纸变成两页（周末） | 看是否真实词包：多个词有「变形」行、回炉中文释义长换行会往下顶；`verify-daily.mjs` 的 mock 页数不够代表真实数据 | 2026-12-27 已用真实 `p1` 词包在线上 Chrome 复现并收紧：练习纸内容止于 279.1mm，整套 4 页。若以后再出现，先保存 `daily-pack` 真实 JSON 复现，不要先删加练区；检查周末专属间距、提示列宽与 `.pxlong` 是否被改坏 |
| 微信/手机没声音 | 打开 `verify-audio-match` 思路核对 `manifest.json` 里词有 `file`、文件在 `/var/www/t/audio/words` 和 R2 `words/`；看是不是用了系统 TTS | 补文件 + 重部署；代码里必须用 `q.file`/`AUDIO_MAP[word]`，不要按词名重查；每日页不走 `VITE_AUDIO_BASE` |
| 听写页白屏/报错 | 浏览器控制台；`curl https://ting.5208090.xyz/api/daily-pack?...` | 看 Functions 日志（Cloudflare 控制台 → Pages → Functions 日志）或 `wrangler tail`；常见是 D1 绑定/迁移未执行 |
| `/api/health` 返回 `db:error` 或 500 | Pages 绑定 `DB` 是否指向 `english-dictation-db`；新迁移是否执行 | Cloudflare 控制台检查绑定；补跑迁移 |
| 家长改判报「升级前旧版判的，没有判前快照」 | `daily_attempts.prev_states_json` 是否为空 | 旧记录（12-20 之前/回填）只读；次日新流程自动正常。不要手工改判旧记录以免状态错乱 |
| 家长打印还是旧顺序/旧码 | 是否已刷新页面（新版本有 `refreshPack`） | 重新点一次家长入口；若仍旧，核对线上 `daily.html` 是否含 `refreshPack`（两站一致） |
| 判罚页顺序与卷子不一致 | 打开结果页看第一列是否为 `A·1/ B·x` | 应已修（2026-12-23 后版本）；若旧版页面强刷即可 |
| 打印多出空白页/页数不对 | `verify-daily.mjs` 的 PDF 页数断言（平日 3 / 周末 4）；`#printArea` 样式 | 按 verify 的输出调 CSS；打印时确认用页面按钮（会加 `body.print-xxx` 类） |
| 录音录不了 | 页面是否提示「手机不支持录音」；是否给麦克风权限；`daily_reads` 是否有记录 | 微信/旧浏览器不支持时是设计好的降级；录音必须 HTTPS |
| 照片/录音打不开 | `/api/daily-media?...` 直接访问看返回；R2 对象 key 是否存在 | 看 `daily_attempts.photo_a_key/photo_b_key`、`daily_reads.r2_key`；确认 R2 绑定 `BUCKET` |
| 孩子换手机/清缓存后进度不对 | 旧 SPA 看 `progress_snapshots`；每日页看服务端 `daily_packs` | 每日页主要靠服务端，影响小；旧 SPA 有「本地空时不等服务端」的已知竞态，见 12 节 |
| 部署后 `tingxie` 更新了但 `ting` 没变 | VPS 脚本是否成功跑完；VPS 上 `index.html` 里 js 名 | 重跑 `bash scripts/deploy-vps.sh`；检查 `tingxie` 能否 `curl` 到新 assets |
| Pages 访问某 `.html` 跳转/空文件 | 是否用了 Pages 直链拉 HTML | 正常现象（308 到无扩展名）；不要把 Pages 的 HTML 用 curl 当源文件下载 |
| 家长解锁码忘了/被锁 | `parent_pin` 表 `locked_until` | 等 10 分钟；或 D1 `DELETE FROM parent_pin WHERE id=1` 后重新设置 |
| 后台 401 | 口令是否被改为 `ADMIN_KEY`；URL `k=` 参数 | 用当前口令；`curl "https://ting.5208090.xyz/api/admin/live?k=201309&days=7"` 验证 |
| 磁盘紧张 | `df -h /`、`du -sh /var/www/t/*` | 清 `/var/www/t/assets` 旧包与历史垃圾文件（见 6.3），必要时删旧日志；目前仅用约一半 |

---

## 12. 已知限制、技术债与改进建议

**安全 / 数据**
- 学生端 API 没有登录鉴权：知道 `studentId`（默认 `p1`）就能读写当天词包、交照片、自判。仅适合家庭内网/低风险场景；若要对外开放，需要加设备令牌或口令。
- 后台 `admin` 默认口令 `201309` 写在代码默认值里，建议尽快在 Pages 环境变量里设 `ADMIN_KEY`。
- 家长 PIN 只存哈希（好），但输错锁定是基于单行的 `failed/locked_until`，并发/多设备共享同一计数；最多 4–6 位，暴力空间不大但有 10 分钟锁。
- R2 的每日照片/录音（`daily/`、`reading/`、`records/`、`papers/`）没有生命周期清理，会一直累积；建议在 R2 桶加一条按前缀/时间的生命周期规则（例如 90–180 天），或在 `daily-media`/定时任务里清理。
- D1 备份目前靠手动 `wrangler d1 export`；没有自动定时备份。
- VPS 是单点（1C/512M），无热备；挂掉时 `tingxie.5208090.xyz`（Pages）仍可用，把入口切到 Pages 即可临时顶住，但音频会走 R2、国内速度可能变慢。

**已知未修 bug / 待办**
- 旧 SPA：本地进度为空（换手机/清缓存）时 `build()` 不等服务器进度就排课，会把已毕业词当新词教（下一场恢复）；修法：store 暴露首次拉取完成标志，build 等它并设超时放行。
- 每日听写：只在 `attempt=0` 写 `word_state`；如果孩子只做加练不做正式遍，次日不会 carry 加练错词（按设计只认正式遍，但家长可能误解）。
- 录音没有硬性门槛：不录音也能进听写；目前靠家长检查录音列表。
- 每日页 `applyLocalDaily` 只在正式遍、且服务端返回 `official` 时写本机 localStorage；换域名后旧 SPA 的本机进度仍可能不同步。
- 旧 U6 页的 AI 判题依赖 `VISION_*`，未配置时 503；每日页已不依赖大模型，`paper-grade.ts` 仅为兼容保留。
- 句子填空只有周末 L1 选词；L2（给首字母）/L3/L4 未做（等通过率上来再加）。
- 每日听写「题目顺序/判罚顺序/打印顺序」一致性是 2026-12-23 才补齐的；后续改顺序相关逻辑时务必同时跑 `verify-daily.mjs` 并检查「自判表 / 结果表 / 家长核对表 / 打印纸 / 音频播报」五处是否都取自同一 attempt 的 `listen/zh/study`。
- 旧 `daily_rounds / daily_grades`、`paper_shots`、`paper_grades` 等表与页面留档，不再产生新数据；清理前先确认没有历史依赖（后台日报只读新表/流水）。
- `/var/www/t/assets` 只增不减（67 个旧文件 47MB）、根目录有 1077 字节占位垃圾文件，建议按 6.3 清理。
- 本地仓库 `public/audio`、`dist/` 不在 git 里；新环境恢复需从 VPS 或 R2 取音频。

---

## 13. 附录

### A. URL 清单

| 用途 | 地址 |
|---|---|
| 学习主入口（推荐） | https://ting.5208090.xyz/ |
| 每日听写页（主入口） | https://ting.5208090.xyz/paper/daily.html （Pages 上会自动跳到 `/paper/daily`） |
| 备用入口（Cloudflare Pages） | https://tingxie.5208090.xyz/ 、https://english-dictation-evi.pages.dev/ |
| 旧 U6 页 | https://ting.5208090.xyz/paper/u6.html |
| 家长只读后台 | https://admin.5208090.xyz/ |
| 旧 SPA 每日闯关 | https://ting.5208090.xyz/today |
| 健康检查 | https://ting.5208090.xyz/api/health |

### B. 常用命令速查

```bash
# 本地开发
cd english-dictation
npm test                                   # 单测 166
npm run typecheck
npm run build
npx vite preview --port 4173               # 配合 verify-*.mjs
BASE=http://127.0.0.1:4173 node verify-daily.mjs

# Cloudflare
source key.env && export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
npx wrangler whoami
npx wrangler pages deploy dist --project-name=english-dictation --branch=main
npx wrangler d1 execute english-dictation-db --remote --command "SELECT ..."
npx wrangler d1 execute english-dictation-db --remote --file=migrations/v17.sql
npx wrangler d1 export english-dictation-db --remote --output=../_backup/d1-$(date +%F).sql
npx wrangler r2 bucket list

# VPS
ssh -i ~/.ssh/vps_ting root@154.26.232.104
bash scripts/deploy-vps.sh
scp -i ~/.ssh/vps_ting admin/index.html root@154.26.232.104:/var/www/admin/index.html

# 核对两站
for h in https://ting.5208090.xyz https://tingxie.5208090.xyz; do
  echo "== $h"; curl -s "$h/" | grep -o 'assets/index-[^"]*\.js'
  curl -sL "$h/paper/daily.html" | wc -c
done
```

### C. 文件索引（改什么先看哪）

| 需求 | 文件 |
|---|---|
| 每日听写全部前端逻辑 | `public/paper/daily.html` |
| 每日词包/题序/自判算法 | `functions/api/_dailyCore.ts` |
| 每日判分落库/改判重算 | `functions/api/_dailyStore.ts`、`functions/api/daily-grade.ts` |
| 每日词包接口 | `functions/api/daily-pack.ts` |
| 录音/照片读取 | `functions/api/reading.ts`、`functions/api/daily-media.ts` |
| 家长解锁码 | `functions/api/parent-pin.ts` |
| 只读后台 | `admin/index.html`、`functions/api/admin/live.ts` |
| 词库元数据/单元 | `functions/api/_wordData.ts`、`src/data/words.json`、`src/data/basewords.json` |
| 旧 SPA 排课/记忆 | `src/lib/todayPlan.ts`、`dayScope.ts`、`plan.ts`、`memory.ts`、`qbank.ts` |
| 旧 SPA 乱敲/岔口 | `src/lib/keyGate.ts`、`src/lib/letterDiff.ts` |
| 数据库结构 | `migrations/v4.sql … v16.sql` |
| 部署脚本 | `scripts/deploy-vps.sh`、`.github/workflows/deploy.yml`、`scripts/gen-sw.mjs` |
| 验收 | `verify-daily.mjs`（每日页，97 项）、`tests/all.test.ts` |
| 线上 nginx | VPS `/etc/nginx/sites-available/t.conf`、`admin.conf` |

### D. 近期版本记录（时间线）

- 2026-10-01：Cloudflare Pages 项目/D1/R2 建立；VPS 上线 `ting.5208090.xyz`；SPA 初期版本。
- 2026-11～12：记忆引擎、重教通道、岔口、乱敲判据、周末三场（12-12）、单测与验收逐步成型；11-18 期中后校准学情口径。
- 2026-12-18：教学范围扩到 U6；上线 `/paper/u6.html`。
- 2026-12-19：首页改为每日听写入口；每日词包、A/B 分卷、防抄设计。
- 2026-12-20：每日页重写为「一遍制 + 读英文录音 + A/B 卷 + 自己判 + 家长按日期核对改判」；v16 迁移；纸张铺满 A4 + 认读区 + 罚写区；`e29133a`。
- 2026-12-23：判罚结果表/罚写清单按 A 卷听音写题序排并标 A/B 题号；家长打开/打印前重拉词包，换顺序后打印跟着变；`verify-daily` 85 项；`4acb2b4`。
- 2026-12-27（**已发布上线**）：周末练习纸底部新增不计分的「回炉词 6 个 + 短语 3 个」加练区，题面中文 + 首字母提示、右侧折叠答案栏自测；周末仍 4 页、工作日仍 3 页；单测 166 条、`verify-daily` 96 项通过。发布顺序：D1 备份 → `wrangler pages deploy dist`（Functions bundle + 静态包）→ `bash scripts/deploy-vps.sh`；`ting.` / `t.` / `tingxie.` 的 `paper/daily.html` 实测 88,688 字节且哈希一致，`t` 与 `tingxie` 的 `/api/daily-pack` 均返回周末 `rework=6 / phrases=3`。这次只更新业务代码和静态页，未改 SPA 源码，所以 `index-CPUYB0Fr.js` 哈希不变。
- 2026-12-27 同日缓存修复（**已发布上线**）：旧 SW 版本只按 SPA 资源文件名计算，首次发布 SPA 没变导致版本仍是 `8cdeceb3a3`，旧 `shell-*` 缓存不清；弱网超过 3.5 秒时 networkFirst 会回退到旧练习纸。另 VPS 的 `/paper/daily.html` 此前无 `Cache-Control`。修复：`gen-sw.mjs` 改为内容指纹（新 SW `6639eb1006`）、`src/lib/sw.ts` 注册 URL 加修订号（新 SPA `index-j52VtNqs.js` 含 `r=20261227-cachefix`）、Pages `_headers` 与 VPS nginx 对 `/paper/*` 返回 no-cache。发布后用全新 Chrome profile 实测：active SW URL 含 `r=20261227-cachefix`，caches 只有 `shell-6639eb1006` 和 `audio-v1`，无旧 `shell-8cdeceb3a3`；`t` / `ting` / `tingxie` 的 index、SW、daily 均一致。旧设备缓存需按第 11 节强制更新一次。
- 2026-12-27 同日真实词包一页版修复（**已发布上线**）：家长反馈周末练习纸打印变两张。用线上当天真实 `p1` 词包在 Chrome 复现为 5 页（练习纸占 2 页，主词内容底 221.7mm，加练区高 67.7mm，合计超出可打印区约 4.8mm）；mock 只有 1 个词带变形行、回炉中文都短，未暴露。修复：周末专属收紧主词块间距（不变书写行高）、加练区提示列 48→74mm、行高 5.35→5.05mm、超长提示/答案 `.pxlong` 自动缩字。真词包重打：周末整套 4 页，练习纸内容底 279.1mm，仍有约 8mm 安全余量；`verify-daily` 压测 fixture 同步增加变形行和 22 字符长答案，97 项通过。新文件 88,927B，SHA-256 `77832009E95315C4…`，SW 内容指纹自动变为 `3b0eddf501`。
- 当前线上包：`index-j52VtNqs.js`，SW `3b0eddf501`，`paper/daily.html` 88,927B，三入口一致。

### E. 交接确认清单（接手后逐项打勾）

- [ ] 拿到 Cloudflare 登录与 API Token、GitHub 仓库权限
- [ ] 拿到 `~/.ssh/vps_ting`（或新密钥加进 VPS）
- [ ] 本地 `npm install && npm test` 通过（166/166）
- [ ] `curl https://ting.5208090.xyz/api/health` 返回 `db:ok, bucket:bound`
- [ ] 能打开 `ting.5208090.xyz`（看到首页「今日听写练习」卡）与 `admin.5208090.xyz`
- [ ] 知道家长解锁码；知道后台口令（默认 201309，建议改）
- [ ] 知道「先 deploy Pages 再 deploy-vps，最后核对两站 hash」的发布顺序
- [ ] 知道备份 D1（`wrangler d1 export`）与不要把真实数据提交 git
- [ ] 知道三个域名谁托管谁、`/api` 反代链、音频两套来源（VPS 本地 / R2 代理）
- [ ] 读一遍第 8 节硬约束与第 12 节待办，知道哪几处不能乱改（防泄题、日期锁、印刷顺序一致性、`q.file` 播放）
