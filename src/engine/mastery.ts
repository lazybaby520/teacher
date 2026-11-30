// 错题状态和复查调度（docs/spec/05 第 3 节，D7、D28）。
// 当天同类新题对 2 次 = 暂时掌握（tentative）；隔时复查再对 = 已掌握（mastered）。

import { shuffle, type Rng } from './quiz-builder'
import type { MistakeStatus } from './types'

export type MistakeRecord = {
  id: string
  studentId: string
  subjectId: string
  knowledgePointId: string
  status: MistakeStatus
  /** 一行摘要。冷数据进提示词时只用它（D28） */
  summary: string
  createdAt: string
  tentativeAt?: string
  masteredAt?: string
  /** 最近一次复查做对的时间 */
  lastCorrectReviewAt?: string
}

export type ReviewConfig = {
  /** 暂时掌握后至少隔几小时才复查 */
  minGapHours: number
  /** 上次课隔多少小时以上，再从已掌握里抽 1 题防遗忘 */
  antiForgetGapHours: number
}

export const DEFAULT_REVIEW_CONFIG: ReviewConfig = { minGapHours: 2, antiForgetGapHours: 24 }

const HOUR = 3600_000
const UNRESOLVED: MistakeStatus[] = ['reteaching', 'awaiting_confirm', 'practicing', 'relapsed']

/** 状态变化时补上时间戳 */
export function applyStatus(m: MistakeRecord, status: MistakeStatus, now: string): MistakeRecord {
  const next: MistakeRecord = { ...m, status }
  if (status === 'tentative') next.tentativeAt = now
  if (status === 'mastered') next.masteredAt = now
  return next
}

/** 复查结果：对 → 已掌握；错 → 回退（relapsed），之后必须换讲法 */
export function onReviewResult(m: MistakeRecord, correct: boolean, now: string): MistakeRecord {
  if (!correct) return applyStatus(m, 'relapsed', now)
  const next = m.status === 'mastered' ? { ...m } : applyStatus(m, 'mastered', now)
  next.lastCorrectReviewAt = now
  return next
}

/**
 * 开课时的复查队列（05 的 3.2），只看本科目：
 * 1. 上次没处理完的错题（中途下课、复查回退）
 * 2. 暂时掌握、且已经隔了 minGapHours 的错题
 * 3. 上次课隔了 1 天以上：从已掌握里随机抽 1 题
 */
export function buildReviewQueue(
  mistakes: MistakeRecord[],
  opts: {
    subjectId: string
    now: string
    lastLessonAt?: string
    config?: ReviewConfig
    rng?: Rng
  },
): string[] {
  const config = opts.config ?? DEFAULT_REVIEW_CONFIG
  const now = Date.parse(opts.now)
  const own = mistakes.filter((m) => m.subjectId === opts.subjectId)

  const unresolved = own.filter((m) => UNRESOLVED.includes(m.status))
  const due = own.filter(
    (m) =>
      m.status === 'tentative' &&
      m.tentativeAt !== undefined &&
      now - Date.parse(m.tentativeAt) >= config.minGapHours * HOUR,
  )
  const queue = [...unresolved, ...due].map((m) => m.id)

  const gap = opts.lastLessonAt === undefined ? 0 : now - Date.parse(opts.lastLessonAt)
  if (gap >= config.antiForgetGapHours * HOUR) {
    const [pick] = shuffle(
      own.filter((m) => m.status === 'mastered'),
      opts.rng,
    )
    if (pick) queue.push(pick.id)
  }
  return queue
}

/**
 * 冷数据：已掌握，并且在出错之后的另一天复查也做对了（D28）。
 * 冷数据不进提示词全文，只放一行摘要。
 */
export function isCold(m: MistakeRecord, timezone: string): boolean {
  if (m.status !== 'mastered' || !m.lastCorrectReviewAt) return false
  return localDay(m.lastCorrectReviewAt, timezone) > localDay(m.createdAt, timezone)
}

/** 学生所在时区的日期，格式 YYYY-MM-DD，可以直接比大小 */
export function localDay(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso))
}
