/**
 * 期中冲刺（v13）—— 11-05 到 11-09 五天。
 *
 * 为什么单独一份数据，而不是走排课：这五天不按「到期池」走，按考卷走。
 * 期中考范围是 U1–U4，U1 平均强度 21.3（早练透了），U2 是 7.1，
 * U3 是 1.58、U4 是 2.19 —— 108 个词里达标的只有 4 个，
 * 这才是「单词拼写与运用 8 分」的真实缺口，也是写句子和作文的底子。
 *
 * 词表来自老师发的 4 份《单词默写练习》，编号和顺序照抄，
 * 这样他在纸上写「第 12 个」和屏幕上考「第 12 个」是同一个词。
 *
 * 一个纪律：这个文件里所有 word 字段，前端只在「答错之后」才允许显示。
 * 屏幕上考的时候只给中文、首字母、字母数——他是会翻书抄的。
 */

export interface MidWord {
  unit: 'U3' | 'U4'
  /** 老师默写卷上的编号 */
  no: number
  /** 词性，'v.&n.' 这种；没有就是空串 */
  pos: string
  cn: string
  word: string
  /** 屏幕上打不出来的写法（省略号），判分按这个来 */
  typeAs?: string
}

export const MID_WORDS: MidWord[] = [
  { unit: "U3", no: 1, pos: "n.", cn: "枪", word: "gun" },
  { unit: "U3", no: 2, pos: "n.", cn: "谷物；谷粒", word: "grain" },
  { unit: "U3", no: 3, pos: "adv.", cn: "终于", word: "finally" },
  { unit: "U3", no: 4, pos: "adj.", cn: "糟糕的", word: "terrible" },
  { unit: "U3", no: 5, pos: "v.", cn: "教", word: "teach" },
  { unit: "U3", no: 6, pos: "v.", cn: "移开；拿走", word: "remove" },
  { unit: "U3", no: 7, pos: "v.", cn: "碰头；相聚", word: "meet up" },
  { unit: "U3", no: 8, pos: "v.", cn: "创造", word: "create" },
  { unit: "U3", no: 9, pos: "", cn: "从……到……", word: "from ...to...", typeAs: "from to" },
  { unit: "U3", no: 10, pos: "n.", cn: "戏院；剧场；电影院", word: "theatre" },
  { unit: "U3", no: 11, pos: "n.", cn: "帐篷", word: "tent" },
  { unit: "U3", no: 12, pos: "n.", cn: "道路", word: "road" },
  { unit: "U3", no: 13, pos: "", cn: "去旅行", word: "go on a trip" },
  { unit: "U3", no: 14, pos: "prep.", cn: "沿着；顺着", word: "along" },
  { unit: "U3", no: 15, pos: "n.&v.", cn: "废弃物；浪费", word: "waste" },
  { unit: "U3", no: 16, pos: "n.", cn: "工厂", word: "plant" },
  { unit: "U3", no: 17, pos: "n.", cn: "分支；树枝", word: "branch" },
  { unit: "U3", no: 18, pos: "", cn: "考虑；想起", word: "think of" },
  { unit: "U3", no: 19, pos: "n.", cn: "废水", word: "wastewater" },
  { unit: "U3", no: 20, pos: "", cn: "赞成；同意", word: "agree with" },
  { unit: "U3", no: 21, pos: "n.", cn: "方向", word: "direction" },
  { unit: "U3", no: 22, pos: "n.", cn: "步骤；脚步", word: "step" },
  { unit: "U3", no: 23, pos: "n.", cn: "过程", word: "process" },
  { unit: "U3", no: 24, pos: "prep.&adv.", cn: "在……里面；在里面", word: "inside" },
  { unit: "U3", no: 25, pos: "n.", cn: "技能", word: "skill" },
  { unit: "U3", no: 26, pos: "n.", cn: "博物馆", word: "museum" },
  { unit: "U3", no: 27, pos: "n.", cn: "日记；日记本", word: "diary" },
  { unit: "U3", no: 28, pos: "", cn: "写下；记下", word: "write down" },
  { unit: "U3", no: 29, pos: "v.", cn: "认识到；实现", word: "realise" },
  { unit: "U3", no: 30, pos: "adj.", cn: "新鲜的", word: "fresh" },
  { unit: "U3", no: 31, pos: "n.", cn: "机器", word: "machine" },
  { unit: "U3", no: 32, pos: "n.", cn: "展览", word: "exhibition" },
  { unit: "U3", no: 33, pos: "n.（", cn: "日记的）一则；入口", word: "entry" },
  { unit: "U3", no: 34, pos: "n.", cn: "滤网；隔板；屏障", word: "filter" },
  { unit: "U3", no: 35, pos: "prep.", cn: "到……里面；进入", word: "into" },
  { unit: "U3", no: 36, pos: "n.", cn: "篮子；筐", word: "basket" },
  { unit: "U3", no: 37, pos: "v.", cn: "装满；盛满", word: "fill" },
  { unit: "U3", no: 38, pos: "n.", cn: "叶；叶子", word: "leaf" },
  { unit: "U3", no: 39, pos: "v.", cn: "探索", word: "explore" },
  { unit: "U3", no: 40, pos: "adv.", cn: "肯定", word: "certainly" },
  { unit: "U3", no: 41, pos: "adv.&adj.", cn: "直接，立即，笔直地；直的", word: "straight" },
  { unit: "U3", no: 42, pos: "n.", cn: "黄瓜", word: "cucumber" },
  { unit: "U3", no: 43, pos: "", cn: "试穿", word: "try on" },
  { unit: "U3", no: 44, pos: "n.", cn: "想法", word: "thought" },
  { unit: "U3", no: 45, pos: "v.&n.", cn: "记录", word: "record" },
  { unit: "U3", no: 46, pos: "", cn: "过去常常（做）", word: "used to" },
  { unit: "U3", no: 47, pos: "n.", cn: "演员", word: "actor" },
  { unit: "U3", no: 48, pos: "n.", cn: "片；块", word: "piece" },
  { unit: "U3", no: 49, pos: "n.", cn: "工厂", word: "plant" },
  { unit: "U3", no: 50, pos: "v.", cn: "赞成；同意", word: "agree with" },
  { unit: "U4", no: 1, pos: "", cn: "咬穿", word: "bite through" },
  { unit: "U4", no: 2, pos: "n.", cn: "君主；国王", word: "king" },
  { unit: "U4", no: 3, pos: "adj.", cn: "符合事实的；真正的", word: "true" },
  { unit: "U4", no: 4, pos: "", cn: "走开", word: "go away" },
  { unit: "U4", no: 5, pos: "adj.", cn: "强大的；有影响力的", word: "powerful" },
  { unit: "U4", no: 6, pos: "", cn: "最后；终究", word: "in the end" },
  { unit: "U4", no: 7, pos: "adv.", cn: "有希望地", word: "hopefully" },
  { unit: "U4", no: 8, pos: "adj.", cn: "丑陋的；难看的", word: "ugly" },
  { unit: "U4", no: 9, pos: "v.", cn: "假装；伪装", word: "pretend" },
  { unit: "U4", no: 10, pos: "prep.", cn: "在……上", word: "upon" },
  { unit: "U4", no: 11, pos: "n.", cn: "渔夫", word: "fisherman" },
  { unit: "U4", no: 12, pos: "v.&n.", cn: "承诺，保证；承诺，诺言", word: "promise" },
  { unit: "U4", no: 13, pos: "v.", cn: "咬；咬伤", word: "bite" },
  { unit: "U4", no: 14, pos: "", cn: "赚钱", word: "make money" },
  { unit: "U4", no: 15, pos: "n.", cn: "战争", word: "war" },
  { unit: "U4", no: 16, pos: "n.", cn: "羽毛", word: "feather" },
  { unit: "U4", no: 17, pos: "", cn: "逃脱；离开", word: "get out" },
  { unit: "U4", no: 18, pos: "adj.", cn: "明智的；高明的", word: "wise" },
  { unit: "U4", no: 19, pos: "n.", cn: "钓鱼；捕鱼", word: "fishing" },
  { unit: "U4", no: 20, pos: "", cn: "出现；盛开", word: "come out" },
  { unit: "U4", no: 21, pos: "n.", cn: "官员；高级职员", word: "official" },
  { unit: "U4", no: 22, pos: "", cn: "嘲笑", word: "laugh at" },
  { unit: "U4", no: 23, pos: "n.", cn: "皇帝", word: "emperor" },
  { unit: "U4", no: 24, pos: "n.", cn: "小鸭子", word: "duckling" },
  { unit: "U4", no: 25, pos: "", cn: "很久以前", word: "long ago" },
  { unit: "U4", no: 26, pos: "v.", cn: "不喜欢；厌恶；讨厌", word: "hate" },
  { unit: "U4", no: 27, pos: "n.", cn: "真相；事实", word: "truth" },
  { unit: "U4", no: 28, pos: "v.&n.", cn: "微笑；笑容", word: "smile" },
  { unit: "U4", no: 29, pos: "", cn: "出乎某人的意料", word: "to one's surprise" },
  { unit: "U4", no: 30, pos: "n.", cn: "天鹅", word: "swan" },
  { unit: "U4", no: 31, pos: "", cn: "说实话", word: "tell the truth" },
  { unit: "U4", no: 32, pos: "pron.", cn: "他自己；他本人", word: "himself" },
  { unit: "U4", no: 33, pos: "v.", cn: "死亡；消失", word: "die" },
  { unit: "U4", no: 34, pos: "n.", cn: "猎人；搜寻者", word: "hunter" },
  { unit: "U4", no: 35, pos: "adv.", cn: "快速地；很快", word: "quickly" },
  { unit: "U4", no: 36, pos: "adj.", cn: "愚蠢的；傻的", word: "silly" },
  { unit: "U4", no: 37, pos: "n.", cn: "网；网状物", word: "net" },
  { unit: "U4", no: 38, pos: "", cn: "只有", word: "only if" },
  { unit: "U4", no: 39, pos: "v.", cn: "寻找；搜寻", word: "search" },
  { unit: "U4", no: 40, pos: "v.", cn: "决定", word: "decide" },
  { unit: "U4", no: 41, pos: "", cn: "从前；很久以前", word: "once upon a time" },
  { unit: "U4", no: 42, pos: "n.", cn: "邻居", word: "neighbour" },
  { unit: "U4", no: 43, pos: "adj.", cn: "害怕的；担心的", word: "afraid" },
  { unit: "U4", no: 44, pos: "", cn: "起初，最初", word: "at first" },
  { unit: "U4", no: 45, pos: "", cn: "释放", word: "set ...free", typeAs: "set free" },
  { unit: "U4", no: 46, pos: "v.&n.", cn: "撒谎；谎言", word: "lie" },
  { unit: "U4", no: 47, pos: "v.&n.", cn: "赞美；表扬", word: "praise" },
  { unit: "U4", no: 48, pos: "adv.", cn: "突然地；出乎意料地", word: "suddenly" },
  { unit: "U4", no: 49, pos: "", cn: "寻找", word: "search for" },
  { unit: "U4", no: 50, pos: "", cn: "许下诺言", word: "make a promise" },
  { unit: "U4", no: 51, pos: "", cn: "而不是；代替", word: "instead of" },
  { unit: "U4", no: 52, pos: "n.", cn: "母鸡", word: "hen" },
  { unit: "U4", no: 53, pos: "", cn: "成功做成某事", word: "succeed in doing sth" },
  { unit: "U4", no: 54, pos: "v.", cn: "下（蛋）；放置；搁", word: "lay" },
  { unit: "U4", no: 55, pos: "pron.", cn: "某人；有人", word: "somebody" },
  { unit: "U4", no: 56, pos: "pron.", cn: "任何人；某个人", word: "anyone" },
  { unit: "U4", no: 57, pos: "adj.", cn: "富有的；富含……的", word: "rich" },
  { unit: "U4", no: 58, pos: "n.", cn: "美术家；艺术家", word: "artist" },
]

export type PastRule = 'irr' | 'ied' | 'double' | 'd' | 'ed'

export interface PastVerb {
  base: string
  past: string
  /** 另一种写法（learned / learnt） */
  alt?: string
  cn: string
  rule: PastRule
}

/** 老师那份《动词过去式专项训练》里的 50 个，顺序照抄 */
export const PAST_VERBS: PastVerb[] = [
  { base: "be", past: "was", alt: "were", cn: "是", rule: "irr" },
  { base: "do", past: "did", cn: "做", rule: "irr" },
  { base: "meet", past: "met", cn: "遇见", rule: "irr" },
  { base: "go", past: "went", cn: "去", rule: "irr" },
  { base: "give", past: "gave", cn: "给", rule: "irr" },
  { base: "leave", past: "left", cn: "离开；落下", rule: "irr" },
  { base: "get", past: "got", cn: "得到", rule: "irr" },
  { base: "learn", past: "learned", alt: "learnt", cn: "学习", rule: "irr" },
  { base: "take", past: "took", cn: "拿；带", rule: "irr" },
  { base: "lose", past: "lost", cn: "丢失", rule: "irr" },
  { base: "see", past: "saw", cn: "看见", rule: "irr" },
  { base: "begin", past: "began", cn: "开始", rule: "irr" },
  { base: "feel", past: "felt", cn: "感觉", rule: "irr" },
  { base: "think", past: "thought", cn: "想；认为", rule: "irr" },
  { base: "teach", past: "taught", cn: "教", rule: "irr" },
  { base: "spend", past: "spent", cn: "花费", rule: "irr" },
  { base: "make", past: "made", cn: "制作", rule: "irr" },
  { base: "lay", past: "laid", cn: "产（卵）；放置", rule: "irr" },
  { base: "buy", past: "bought", cn: "买", rule: "irr" },
  { base: "run", past: "ran", cn: "跑", rule: "irr" },
  { base: "bite", past: "bit", cn: "咬", rule: "irr" },
  { base: "catch", past: "caught", cn: "抓住", rule: "irr" },
  { base: "tell", past: "told", cn: "告诉", rule: "irr" },
  { base: "let", past: "let", cn: "让", rule: "irr" },
  { base: "set", past: "set", cn: "放置；使处于", rule: "irr" },
  { base: "say", past: "said", cn: "说", rule: "irr" },
  { base: "come", past: "came", cn: "来", rule: "irr" },
  { base: "become", past: "became", cn: "变成", rule: "irr" },
  { base: "break", past: "broke", cn: "打破", rule: "irr" },
  { base: "grow", past: "grew", cn: "生长", rule: "irr" },
  { base: "swim", past: "swam", cn: "游泳", rule: "irr" },
  { base: "find", past: "found", cn: "找到", rule: "irr" },
  { base: "have", past: "had", cn: "有", rule: "irr" },
  { base: "choose", past: "chose", cn: "选择", rule: "irr" },
  { base: "ride", past: "rode", cn: "骑", rule: "irr" },
  { base: "study", past: "studied", cn: "学习", rule: "ied" },
  { base: "cry", past: "cried", cn: "哭", rule: "ied" },
  { base: "try", past: "tried", cn: "尝试", rule: "ied" },
  { base: "hug", past: "hugged", cn: "拥抱", rule: "double" },
  { base: "stop", past: "stopped", cn: "停止", rule: "double" },
  { base: "drop", past: "dropped", cn: "掉落", rule: "double" },
  { base: "nod", past: "nodded", cn: "点头", rule: "double" },
  { base: "plan", past: "planned", cn: "计划", rule: "double" },
  { base: "shop", past: "shopped", cn: "购物", rule: "double" },
  { base: "chat", past: "chatted", cn: "聊天", rule: "double" },
  { base: "explore", past: "explored", cn: "探索", rule: "d" },
  { base: "hate", past: "hated", cn: "讨厌", rule: "d" },
  { base: "promise", past: "promised", cn: "承诺", rule: "d" },
  { base: "praise", past: "praised", cn: "表扬", rule: "d" },
  { base: "succeed", past: "succeeded", cn: "成功", rule: "ed" },
]

export const RULE_LABEL: Record<PastRule, string> = {
  irr: '不规则变化，只能背',
  ied: '辅音字母 + y，把 y 变 i 再加 ed',
  double: '重读闭音节，双写末尾辅音再加 ed',
  d: '以 e 结尾，只加 d',
  ed: '一般动词，直接加 ed',
}

export interface SentTask {
  cn: string
  /** 屏幕上给的提示词 */
  tip: string
  /** 判分时要出现的词（全部命中算对，不看顺序） */
  req: string[]
  ans: string
}

/** 看图写话：考试给提示词，让他写完整句子。判分看关键词，不抠语序 */
export const SENT_TASKS: SentTask[] = [
  { cn: "他正在踢足球。", tip: "he / play / football", req: ["he", "is", "playing", "football"], ans: "He is playing football." },
  { cn: "她正在给妈妈打电话。", tip: "she / call / her mother", req: ["she", "is", "calling", "mother"], ans: "She is calling her mother." },
  { cn: "昨天我去看了一场电影。", tip: "I / go / a movie / yesterday", req: ["i", "went", "movie", "yesterday"], ans: "I went to a movie yesterday." },
  { cn: "上周末我们在公园里踢足球。", tip: "we / play / football / in the park / last weekend", req: ["we", "played", "football", "park", "weekend"], ans: "We played football in the park last weekend." },
  { cn: "上周日他去了博物馆，看到了很多有趣的东西。", tip: "he / go to the museum / see / many interesting things / last Sunday", req: ["he", "went", "museum", "saw", "interesting", "sunday"], ans: "He went to the museum and saw many interesting things last Sunday." },
]

export interface BlankTask {
  /** 句子，空格用 ___ 占位 */
  text: string
  /** 每个空格的答案，按顺序 */
  ans: string[]
  /** 括号里给的提示词，按顺序 */
  hint: string[]
}

/** 老师那份《动词过去式专项训练》的 19 句填空题，对标「选词填空·单句 7 分」 */
export const BLANK_TASKS: BlankTask[] = [
  { text: "I ___ (meet) up with my friends and had a big meal last night.", ans: ["met"], hint: ["meet"] },
  { text: "I ___ (do) homework and ___ (play) badminton with my friends last Saturday.", ans: ["did", "played"], hint: ["do", "play"] },
  { text: "I visited a science museum and ___ (see) how astronauts live and work.", ans: ["saw"], hint: ["see"] },
  { text: "Yesterday, some tourists asked me the way to the museum. I ___ (give) them wrong directions. I only ___ (realize) it after they left. I ___ (feel) worried.", ans: ["gave", "realized", "felt"], hint: ["give", "realize", "feel"] },
  { text: "Once a lion ___ (catch) a mouse, but ___ (let) the mouse go.", ans: ["caught", "let"], hint: ["catch", "let"] },
  { text: "To thank the lion, the mouse helped him. He ___ (bite) through the net and ___ (set) the lion free.", ans: ["bit", "set"], hint: ["bite", "set"] },
  { text: "Long ago, a farmer ___ (lose) his horse. His neighbors ___ (say), \"How unlucky!\" But later, his horse ___ (come) back with 7 other horses.", ans: ["lost", "said", "came"], hint: ["lose", "say", "come"] },
  { text: "This morning, a boy ___ (break) his leg when he ___ (try) to ride a horse.", ans: ["broke", "tried"], hint: ["break", "try"] },
  { text: "Two brothers ___ (make) a lot of money by ___ (lie) to the emperor. The emperor ___ (buy) their clothes.", ans: ["made", "lying", "bought"], hint: ["make", "lie", "buy"] },
  { text: "Just now our teacher ___ (tell) us a sad story. We all ___ (cry).", ans: ["told", "cried"], hint: ["tell", "cry"] },
  { text: "When the class ___ (begin), all the students were in high spirits.", ans: ["began"], hint: ["begin"] },
  { text: "\"Where ___ (be) my clothes? I can't see them.\" The emperor ___ (think) and pretended to enjoy the clothes.", ans: ["were", "thought"], hint: ["be", "think"] },
  { text: "I ___ (run) to school the other day because of the heavy fog.", ans: ["ran"], hint: ["run"] },
  { text: "Last month, they ___ (spend) a day on a chicken farm.", ans: ["spent"], hint: ["spend"] },
  { text: "I ___ (lose) two bottles of milk a few minutes ago.", ans: ["lost"], hint: ["lose"] },
  { text: "The doctor ___ (stop) working at ten o'clock last night.", ans: ["stopped"], hint: ["stop"] },
  { text: "I ___ (leave) my homework at home the day before yesterday.", ans: ["left"], hint: ["leave"] },
  { text: "In 2020, I ___ (teach) English in No. 8 Middle School.", ans: ["taught"], hint: ["teach"] },
  { text: "A few days ago, I ___ (take) the wrong bus to school.", ans: ["took"], hint: ["take"] },
]


/**
 * 作文：Unit 2 复习提纲里 CD 层那篇（80 词）。
 * 只背这版。AB 层词太难，背下来考场上也用不上。
 * 考场改三处就能套：青岛换地点、人名换掉、天气换一句。
 */
export const ESSAY = {
  title: '给 Lisa 的一封信 · 描述假期里大家正在做什么',
  req: '80 词左右；书信格式；现在进行时描述动作，一般现在时描述天气',
  en: "Dear Lisa,\n\nHow's it going? I'm having a great summer vacation in Qingdao now.\n\nThe weather here is sunny and hot. Many people are doing different things here.\n\nI'm lying on the beach and enjoying the warm sunshine. The water is so blue, and it looks really beautiful. My brother Frank is sitting by the pool and drinking orange juice. My mother is taking a walk by the sea. My father is busy taking photos. There are some children playing beach volleyball happily. A few tourists are talking and laughing near the sea.\n\nWe are having a great time.\n\nYours,\nMary",
  cn: "亲爱的 Lisa：\n\n最近怎么样？我现在在青岛度过一个非常棒的暑假。\n\n这里的天气阳光明媚又炎热。很多人在这里做各种各样的事情。\n\n我正躺在海滩上享受温暖的阳光。海水非常蓝，看起来真的很美。我哥哥 Frank 正坐在泳池边喝橙汁。我妈妈在海边散步。我爸爸忙着拍照。有些孩子在开心地玩沙滩排球。还有一些游客在海边聊天和笑。\n\n我们玩得非常开心。\n\n你的，\nMary",
  /** 考场替换槽位 */
  slots: [
    ['Qingdao', '换成题目给的地点：Beijing / the countryside / Sanya'],
    ['sunny and hot', '换成 rainy and cool / windy and cold'],
    ['Frank', '换成题目里的人名'],
    ['lying on the beach', '换成 swimming in the sea / climbing the mountain'],
  ],
}

export interface ExamDay {
  d: number
  date: string
  name: string
  /** MID_WORDS 切片 [from, to) */
  words: [number, number]
  /** PAST_VERBS 切片 */
  verbs: [number, number]
  /** BLANK_TASKS 里第几个空（已摊平） */
  blanks: [number, number]
  /** SENT_TASKS 切片 */
  sents: [number, number]
  essay: boolean
  /** 第一天先给一张听力指令卡（听力没有音频，只能用课本配套） */
  listen: boolean
  min: number
}

/**
 * 五天切片。108 个词分五次：12 / 24 / 24 / 25 / 23。
 * 每天 15–25 分钟，和周末档持平——假期加量不等于加负担。
 */
export const EXAM_DAYS: ExamDay[] = [
  { d: 1, date: "2026-11-05", name: "开个头", words: [0, 12], verbs: [0, 0], blanks: [0, 0], sents: [0, 0], essay: false, listen: true, min: 15 },
  { d: 2, date: "2026-11-06", name: "U3 主体 + 过去式", words: [12, 36], verbs: [0, 17], blanks: [0, 0], sents: [0, 0], essay: false, listen: false, min: 20 },
  { d: 3, date: "2026-11-07", name: "U3 收尾 + U4 开头", words: [36, 60], verbs: [17, 34], blanks: [0, 10], sents: [0, 0], essay: false, listen: false, min: 24 },
  { d: 4, date: "2026-11-08", name: "U4 主体 + 看图写话", words: [60, 85], verbs: [0, 0], blanks: [10, 21], sents: [0, 5], essay: false, listen: false, min: 24 },
  { d: 5, date: "2026-11-09", name: "收官：错题 + 作文", words: [85, 108], verbs: [34, 50], blanks: [21, 31], sents: [0, 0], essay: true, listen: false, min: 28 },
]

/** 单词首字母 + 字母数，屏幕上只给这两个提示 */
export function spellTip(word: string) {
  const letters = word.replace(/[^a-zA-Z]/g, '')
  return {
    first: word.slice(0, 1),
    len: letters.length,
    /** 'take part in' -> 3 个词 */
    words: word.trim().split(/\s+/).length,
  }
}
