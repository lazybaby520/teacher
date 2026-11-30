// 一节课在服务端和页面之间传的数据。

import type { ResultRow } from '@/engine/grading'
import type { LessonState, Question, QuestionLevel } from '@/engine/types'
import type { MistakeInput } from '@/context/assemble'
import type { LlmTask } from '@/llm/types'

/** 发给页面的题目：不带答案 */
export type PublicQuestion = {
  id: string
  stem: string
  options: { key: string; text: string }[]
  /** 真题标"（年份-题号）" */
  tag?: string
}

export type UiMessage = { id: string } & (
  | { kind: 'announce'; text: string }
  | { kind: 'explanation'; text: string; index: number; total: number; warning?: string }
  | {
      kind: 'card'
      roundId: string
      level: QuestionLevel
      title: string
      questions: PublicQuestion[]
      answers?: Record<string, string>
    }
  | { kind: 'result_table'; rows: ResultRow[]; footer: string }
  | { kind: 'reteach'; text: string; wrongStep?: number; warning?: string }
  | { kind: 'confirm'; answered?: boolean; understood?: boolean }
  | { kind: 'student'; text: string }
  | { kind: 'interjection_answer'; text: string }
  | { kind: 'summary'; headers: string[]; rows: string[][] }
  | { kind: 'results'; stats: LessonStats }
  | { kind: 'notice'; text: string; tone: 'info' | 'error' }
)

export type LessonStats = {
  knowledgePoint: string
  questions: number
  correct: number
  rounds: { title: string; correct: number; total: number }[]
  newMistakes: string[]
  minutes: number
  tokens: { input: number; cachedInput: number; output: number; calls: number }
  nextLesson?: string
}

export type PendingRound = {
  roundId: string
  level: QuestionLevel
  title: string
  questions: Question[]
  forMistakeId?: string
}

export type LlmCallLog = {
  task: LlmTask
  at: string
  model: string
  estimatedContextTokens: number
  overBudget: boolean
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  latencyMs: number
  checkerRejected: number
  error?: string
}

export type StoredMistake = MistakeInput & {
  code: string
  question: string
  studentAnswer: string
  correctAnswer: string
  wrongStep?: number
  cause: string
  /** 最近一次答错的题（错后练习、复查又错时更新），重讲针对它 */
  latestWrong?: { question: string; studentAnswer: string; correctAnswer: string }
}

export type StudentState = {
  id: string
  mistakes: Record<string, StoredMistake>
  /** 每科最后一次上课时间 */
  lastLessonAt: Record<string, string>
}

export type LessonSession = {
  id: string
  subjectId: string
  knowledgePointId: string
  state: LessonState
  messages: UiMessage[]
  pendingRound?: PendingRound
  pendingInterjection?: string
  lastGraded?: { question: Question; studentAnswer: string; correct: boolean }[]
  roundResults: { title: string; correct: number; total: number }[]
  newMistakeIds: string[]
  llmCalls: LlmCallLog[]
  pastExamCount: number
  reviewQueue: string[]
  startedAt: string
  endedAt?: string
  error?: string
  /** 模型调用失败时没做完的动作，点"重试"接着做 */
  retryActions?: import('@/engine/types').LessonAction[]
}

export type SessionView = {
  id: string
  header: { subject: string; code: string; title: string; pages: string }
  solveSteps: { order: number; name: string }[]
  progress: { subConcept: number; total: number }
  awaiting: 'answer' | 'confirm' | 'none' | 'closed'
  stateKind: LessonState['kind']
  messages: UiMessage[]
  error?: string
  canRetry: boolean
}
