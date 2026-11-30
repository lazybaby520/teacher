// 组卷规则（docs/spec/05 第 4 节）：
// - 规则小测混入易混考点（D18）
// - 同一轮正确选项位置分散（D21）
// - 冲刺留存年份的真题和教材例题平时不能出（D23、D32）
// - 真题照原卷原选项，不打乱

import type { Question } from './types'

export type Rng = () => number

export type UsageFilter = {
  /** 留给冲刺的年份，来自考试配置（技术方案第 7 节） */
  reservedYears: ReadonlySet<number>
  /** 已经做过的真题原题 */
  usedQuestionIds?: ReadonlySet<string>
}

/** 出题器硬过滤。教材例题标了年份时同样受约束（D32）。 */
export function isUsable(q: Question, filter: UsageFilter): boolean {
  if (q.reservedFor === 'sprint') return false
  if (q.examYear !== undefined && filter.reservedYears.has(q.examYear)) return false
  if (q.source === 'past_exam' && filter.usedQuestionIds?.has(q.id)) return false
  return true
}

export function filterUsable(questions: Question[], filter: UsageFilter): Question[] {
  return questions.filter((q) => isUsable(q, filter))
}

/**
 * 规则小测每道题考哪个考点。有易混考点时，本考点至少占一半，
 * 易混考点至少 1 道，顺序打乱，保证两类题混在一起出现。
 */
export function planRuleQuiz(
  knowledgePointId: string,
  confusableWith: string[],
  count: number,
  rng: Rng = Math.random,
): string[] {
  if (count <= 0) return []
  if (confusableWith.length === 0 || count === 1) return Array(count).fill(knowledgePointId)
  const confusableSlots = Math.max(1, Math.floor(count / 2))
  const slots: string[] = Array(count - confusableSlots).fill(knowledgePointId)
  for (let i = 0; i < confusableSlots; i++) {
    slots.push(confusableWith[i % confusableWith.length] as string)
  }
  return shuffle(slots, rng)
}

/** 把选项原文在 A、B、C… 之间重新分配，返回新题目（不改原对象）。 */
export function shuffleOptions(q: Question, rng: Rng = Math.random): Question {
  const options = q.options
  if (!options || options.length < 2 || q.source === 'past_exam') return q
  const answerText = options.find((o) => o.key === q.answer)?.text
  if (answerText === undefined) return q
  const texts = shuffle(
    options.map((o) => o.text),
    rng,
  )
  const newOptions = options.map((o, i) => ({ key: o.key, text: texts[i] as string }))
  const newAnswer = newOptions.find((o) => o.text === answerText)?.key ?? q.answer
  return { ...q, options: newOptions, answer: newAnswer }
}

/**
 * 整轮题目打乱选项，并保证正确答案不全在同一个位置（D21）。
 * 学生答错一次后，可能下一题直接换个选项而不走步骤，所以位置要分散。
 */
export function arrangeRound(round: Question[], rng: Rng = Math.random): Question[] {
  let arranged = round.map((q) => shuffleOptions(q, rng))
  if (shufflable(arranged).length < 2) return arranged
  for (let attempt = 0; attempt < 10 && allSameAnswer(shufflable(arranged)); attempt++) {
    arranged = arranged.map((q) => shuffleOptions(q, rng))
  }
  if (allSameAnswer(shufflable(arranged))) {
    // 兜底：把第一道可打乱的题的正确答案换到另一个位置
    const idx = arranged.findIndex(canShuffle)
    const q = arranged[idx]
    if (q) arranged[idx] = moveAnswer(q)
  }
  return arranged
}

function canShuffle(q: Question): boolean {
  return q.source !== 'past_exam' && (q.options?.length ?? 0) >= 2
}

function shufflable(qs: Question[]): Question[] {
  return qs.filter(canShuffle)
}

export function allSameAnswer(qs: Question[]): boolean {
  if (qs.length < 2) return false
  const first = qs[0]?.answer
  return qs.every((q) => q.answer === first)
}

function moveAnswer(q: Question): Question {
  const options = q.options ?? []
  const from = options.findIndex((o) => o.key === q.answer)
  const to = (from + 1) % options.length
  const texts = options.map((o) => o.text)
  ;[texts[from], texts[to]] = [texts[to] as string, texts[from] as string]
  const newOptions = options.map((o, i) => ({ key: o.key, text: texts[i] as string }))
  return { ...q, options: newOptions, answer: options[to]?.key ?? q.answer }
}

export function shuffle<T>(items: T[], rng: Rng = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j] as T, out[i] as T]
  }
  return out
}

/** 测试用的可复现随机数 */
export function seededRng(seed: number): Rng {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}
