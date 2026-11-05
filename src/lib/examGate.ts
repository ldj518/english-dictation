/**
 * 期中冲刺的「抄写门槛」小工具。
 *
 * 为什么单独抽出来：11-05 晚上孩子在真机上跑了第一档，数据暴露出一个洞——
 *
 *   12 个词，首答 **12 个全错**，但结算页显示「11/12」。
 *   因为每答错一个，他就刷新（或点返回再进来）：
 *   答错时没有落盘，`qi` 不前进，重新进来还是同一题，
 *   而屏幕上刚把答案给过他 —— 照着敲一遍，「对」。
 *   `gradeOne` 于是把 S 从 1 抬到 2、到期日推到后天。
 *
 * 结果：一个都没记住，账面 92% 正确，照片上只要求抄 1 个词
 * （只有老老实实抄完的 `tent` 留在了错题清单里）。
 *
 * 所以门槛不能只是「屏幕上数 12 秒」，得是**一个绝对时刻**：
 * 刷新、返回、换设备，只要没到点，这一题就还是「答案 + 倒计时」，
 * 键盘不出现，重敲不了。
 */

export interface Wrong {
  cn: string
  ans: string
}

/** 答错要抄几秒：按字母数算，3 遍大约 12–20 秒，最长 30 秒 */
export function copySeconds(ans: string): number {
  const n = ans.replace(/[^a-zA-Z]/g, '').length
  return Math.max(12, Math.min(30, n * 2))
}

/**
 * 错题入账，同一个词只记一次。
 *
 * 他会把同一个词答错四五次（`terrible` 就错了 4 遍），
 * 每次都往清单里塞一条的话，最后照片上会写「把纸上这 4 个词抄 3 遍」——
 * 其实只是一个词。按答案去重，清单 = 他真的不会的词。
 */
export function addWrongOnce(list: Wrong[], w: Wrong): Wrong[] {
  if (!w.ans) return list
  if (list.some(x => x.ans === w.ans)) return list
  return [...list, w]
}

/** 还剩几秒（向上取整，到点就是 0）。按绝对时刻算，刷新后接着走 */
export function gateLeft(until: number, now: number): number {
  if (!until) return 0
  return Math.max(0, Math.ceil((until - now) / 1000))
}
