// 把 docs/spec/seed 里的原型真实数据转成引擎和组装器用的类型。
// 体验版和测试共用。正式版改成从数据库读（任务 8）。

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MistakeInput, ProtocolRuleInput, SubjectInput, DoubtInput } from '@/context/assemble'
import type { KnowledgePoint, MistakeStatus } from '@/engine/types'

const SEED_DIR = process.env.SEED_DIR ?? join(process.cwd(), 'docs/spec/seed')

function load<T>(file: string): T {
  return JSON.parse(readFileSync(join(SEED_DIR, file), 'utf8')) as T
}

export const TIMEZONE = 'America/Chicago'

const SUBJECT_IDS: Record<string, string> = { 逻辑: 'logic', 数学: 'math', 英语: 'english', 英语二: 'english' }

type SeedKp = {
  id: string
  code: string
  title: string
  pages: string
  solveSteps: KnowledgePoint['solveSteps']
  subConcepts: KnowledgePoint['subConcepts']
  textbookRules: { quote: string; page: string; isSupplement: boolean }[]
  confusableWith?: string[]
  rewriteTo?: string
}

type SeedLogic = {
  subject: string
  terms: { term: string; plainExplanation: string; source: string }[]
  bannedLabels: string[]
  knowledgePoints: SeedKp[]
}

const logic = load<SeedLogic>('knowledge_points_logic.json')

export const logicSubject: SubjectInput = {
  id: 'logic',
  name: logic.subject,
  terms: logic.terms.map((t) => ({ term: t.term, plainExplanation: t.plainExplanation })),
  bannedLabels: logic.bannedLabels,
}

export const logicKnowledgePoints: KnowledgePoint[] = logic.knowledgePoints.map((k) => ({
  id: k.id,
  subjectId: 'logic',
  code: k.code,
  title: k.title,
  pages: k.pages,
  solveSteps: k.solveSteps,
  subConcepts: k.subConcepts,
  textbookRules: k.textbookRules.map((r, i) => ({
    id: `${k.id}-r${i + 1}`,
    quote: r.quote,
    page: r.page === '—' ? undefined : r.page,
    isSupplement: r.isSupplement,
  })),
  confusableWith: k.confusableWith ?? [],
  rewriteTo: k.rewriteTo,
}))

export function kp(id: string): KnowledgePoint {
  const found = logicKnowledgePoints.find((k) => k.id === id)
  if (!found) throw new Error(`seed 里没有考点 ${id}`)
  return found
}

export type SeedMistake = {
  code: string
  subject: string
  knowledgePoint: string
  question: string
  studentAnswer: string
  correctAnswer: string
  wrongStep?: number
  cause: string
  status: MistakeStatus
  history?: { date: string; event: string }[]
}

export const seedMistakes = load<{ mistakes: SeedMistake[]; doubts: { date: string; subject: string; question: string; resolution: string }[] }>(
  'mistakes_example.json',
)

/** "11/29" → 当天晚上 8 点（芝加哥时间） */
function seedDate(md: string | undefined, fallback: string): string {
  if (!md) return fallback
  const [m, d] = md.split('/')
  return `2026-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}T20:00:00-06:00`
}

export const seedMistakeInputs: MistakeInput[] = seedMistakes.mistakes.map((m) => {
  const history = m.history ?? []
  const createdAt = seedDate(history[0]?.date, '2026-11-26T20:00:00-06:00')
  const lastAt = seedDate(history[history.length - 1]?.date, '2026-11-29T20:00:00-06:00')
  return {
    id: m.code,
    studentId: 'student-1',
    subjectId: SUBJECT_IDS[m.subject] ?? m.subject,
    knowledgePointId: m.knowledgePoint,
    status: m.status,
    summary: `${m.code}：${m.cause}`,
    detail: [
      `错题 ${m.code}`,
      `题目：${m.question}`,
      `学生答案：${m.studentAnswer}`,
      `正确答案：${m.correctAnswer}`,
      m.wrongStep ? `错在第 ${m.wrongStep} 步` : '',
      `错因：${m.cause}`,
    ]
      .filter(Boolean)
      .join('\n'),
    createdAt,
    tentativeAt: m.status === 'tentative' ? lastAt : undefined,
    masteredAt: m.status === 'mastered' ? lastAt : undefined,
    lastCorrectReviewAt: m.status === 'mastered' ? lastAt : undefined,
  }
})

export const seedDoubts: DoubtInput[] = seedMistakes.doubts.map((d) => ({
  subjectId: SUBJECT_IDS[d.subject] ?? d.subject,
  question: d.question,
  resolution: d.resolution,
}))

const protocol = load<{ rules: (ProtocolRuleInput & { rationale: string })[] }>('default_protocol.json')

export const seedProtocolRules: ProtocolRuleInput[] = protocol.rules.map((r) => ({
  id: r.id,
  stage: r.stage,
  text: r.text,
  rationale: r.rationale,
}))
