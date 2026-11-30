// 上下文组装器（docs/spec/11 的 D26–D30，技术方案第 5 节）。
// 每次调用模型只放当前任务需要的内容。不放其他科目、归档数据、整本教材，
// 也不放协议规则的来由（D27）。拼装顺序固定，前面几段在一节课里不变，
// 供应商的前缀缓存能命中。

import { isCold, type MistakeRecord } from '@/engine/mastery'
import { formatRule } from '@/engine/grading'
import type { KnowledgePoint } from '@/engine/types'
import type { ChatMessage, LlmTask } from '@/llm/types'

export type ProtocolStage =
  | 'lesson_start'
  | 'teaching'
  | 'questioning'
  | 'grading'
  | 'on_wrong'
  | 'lesson_end'
  | 'recording'
  | 'scheduling'
  | 'general'

export type ProtocolRuleInput = {
  id: string
  stage: ProtocolStage
  text: string
  /** 来由只给学生看、给产品分析用，不进提示词（D27） */
  rationale?: string
}

export type SubjectInput = {
  id: string
  name: string
  terms: { term: string; plainExplanation: string }[]
  bannedLabels: string[]
}

export type MistakeInput = MistakeRecord & {
  /** 错题全文：题目、学生答案、正确答案、错因、错在第几步 */
  detail: string
}

export type DoubtInput = {
  subjectId: string
  knowledgePointId?: string
  question: string
  resolution: string
}

export type ContextInput = {
  task: LlmTask
  /** 任务提示词。通用，不含学科内容（技术方案第 7 节） */
  taskPrompt: string
  timezone: string
  protocolRules: ProtocolRuleInput[]
  subject: SubjectInput
  /** 可以传学生全部考点，组装器只取当前考点和它的易混考点 */
  knowledgePoints: KnowledgePoint[]
  currentKnowledgePointId: string
  /** 可以传学生全部错题，组装器按科目和考点筛 */
  mistakes: MistakeInput[]
  doubts?: DoubtInput[]
  lastLessonSummary?: string
  recentMessages: ChatMessage[]
  /** 上下文 token 预算；不传就用任务默认值 */
  budget?: number
}

export type Segment = { name: SegmentName; text: string; tokens: number }

export type SegmentName =
  | 'task'
  | 'protocol'
  | 'terms'
  | 'knowledge_point'
  | 'confusable'
  | 'last_lesson'
  | 'hot_mistakes'
  | 'cold_mistakes'
  | 'doubts'

export type AssembledContext = {
  task: LlmTask
  /** 固定部分，按顺序拼成 system 提示词 */
  segments: Segment[]
  messages: ChatMessage[]
  /** 估算值；真实用量以供应商返回为准，记进 llm_calls */
  estimatedTokens: number
  budget: number
  overBudget: boolean
  trimmed: string[]
}

/** 每类任务读哪些阶段的协议规则（04 的 ProtocolStage） */
export const TASK_STAGES: Record<LlmTask, ProtocolStage[]> = {
  explain: ['general', 'teaching'],
  reteach: ['general', 'teaching', 'on_wrong'],
  diagnose_mistake: ['general', 'grading', 'on_wrong'],
  generate_question: ['general', 'questioning'],
  classify_intent: ['general'],
  grade_open_answer: ['general', 'grading'],
  answer_interjection: ['general', 'teaching'],
  lesson_summary: ['general', 'recording'],
  protocol_draft: ['general'],
  vision_extract: [],
  weekly_observation: ['recording'],
}

/** 技术方案 5.2 的初值，可配置 */
export const DEFAULT_BUDGETS: Record<LlmTask, number> = {
  explain: 6000,
  reteach: 6000,
  diagnose_mistake: 4000,
  generate_question: 6000,
  classify_intent: 2000,
  grade_open_answer: 4000,
  answer_interjection: 6000,
  lesson_summary: 6000,
  protocol_draft: 4000,
  vision_extract: 8000,
  weekly_observation: 16000,
}

/** 至少保留最近几条消息 */
const MIN_RECENT_MESSAGES = 2

export function assembleContext(input: ContextInput): AssembledContext {
  const kp = input.knowledgePoints.find(
    (k) => k.id === input.currentKnowledgePointId && k.subjectId === input.subject.id,
  )
  if (!kp) throw new Error(`科目 ${input.subject.id} 里找不到考点 ${input.currentKnowledgePointId}`)

  const confusable = input.knowledgePoints.filter(
    (k) => kp.confusableWith.includes(k.id) && k.subjectId === input.subject.id,
  )
  const relevantKpIds = new Set([kp.id, ...confusable.map((k) => k.id)])
  const ownMistakes = input.mistakes.filter(
    (m) => m.subjectId === input.subject.id && relevantKpIds.has(m.knowledgePointId),
  )
  const hot = ownMistakes.filter((m) => !isCold(m, input.timezone))
  const cold = ownMistakes.filter((m) => isCold(m, input.timezone))
  const doubts = (input.doubts ?? []).filter(
    (d) => d.subjectId === input.subject.id && (!d.knowledgePointId || relevantKpIds.has(d.knowledgePointId)),
  )
  const stages = new Set(TASK_STAGES[input.task])
  const rules = input.protocolRules.filter((r) => stages.has(r.stage))

  const raw: [SegmentName, string][] = [
    ['task', input.taskPrompt],
    ['protocol', rules.length ? section('教学规则', rules.map((r) => `- ${r.text}`)) : ''],
    ['terms', termsSection(input.subject)],
    ['knowledge_point', knowledgePointSection(kp, '当前考点')],
    ['confusable', confusable.map((k) => knowledgePointSection(k, '易混考点', true)).join('\n\n')],
    ['last_lesson', input.lastLessonSummary ? section('上节课摘要', [input.lastLessonSummary]) : ''],
    ['hot_mistakes', hot.length ? section('相关错题', hot.map((m) => m.detail)) : ''],
    ['cold_mistakes', cold.length ? section('已掌握的错题（摘要）', cold.map((m) => `- ${m.summary}`)) : ''],
    ['doubts', doubts.length ? section('疑问记录', doubts.map((d) => `- ${d.question} → ${d.resolution}`)) : ''],
  ]
  let segments: Segment[] = raw
    .filter(([, text]) => text.length > 0)
    .map(([name, text]) => ({ name, text, tokens: estimateTokens(text) }))
  let messages = [...input.recentMessages]

  const budget = input.budget ?? DEFAULT_BUDGETS[input.task]
  const trimmed: string[] = []
  const total = () => sum(segments.map((s) => s.tokens)) + sum(messages.map((m) => estimateTokens(m.content)))

  // 超预算时按顺序裁：早期消息 → 易混考点 → 已掌握错题摘要 → 疑问记录
  while (total() > budget && messages.length > MIN_RECENT_MESSAGES) {
    messages = messages.slice(1)
    if (!trimmed.includes('recent_messages')) trimmed.push('recent_messages')
  }
  for (const name of ['confusable', 'cold_mistakes', 'doubts'] as const) {
    if (total() <= budget) break
    if (segments.some((s) => s.name === name)) {
      segments = segments.filter((s) => s.name !== name)
      trimmed.push(name)
    }
  }

  const estimatedTokens = total()
  return {
    task: input.task,
    segments,
    messages,
    estimatedTokens,
    budget,
    overBudget: estimatedTokens > budget,
    trimmed,
  }
}

/** 拼成 system 提示词 */
export function renderSystem(ctx: AssembledContext): string {
  return ctx.segments.map((s) => s.text).join('\n\n')
}

function termsSection(subject: SubjectInput): string {
  const lines = subject.terms.map((t) => `- ${t.term}：${t.plainExplanation}`)
  if (subject.bannedLabels.length) {
    lines.push(`禁止使用这些自编标签：${subject.bannedLabels.join('、')}`)
  }
  return lines.length ? section(`${subject.name} 教材术语`, lines) : ''
}

function knowledgePointSection(kp: KnowledgePoint, heading: string, brief = false): string {
  const lines = [
    `${kp.code} ${kp.title}（${kp.pages}）`,
    `解题流程：${kp.solveSteps.map((s) => `第 ${s.order} 步 ${s.name}（${s.description}）`).join(' → ')}`,
    ...kp.textbookRules.map((r) => `书上原话：${formatRule(r)}`),
  ]
  if (!brief) {
    lines.push(
      ...kp.subConcepts.map(
        (c) => `小概念 ${c.order}：${c.title}${c.example ? `（例子：${c.example}）` : ''}`,
      ),
    )
  }
  return section(heading, lines)
}

function section(title: string, lines: string[]): string {
  return `## ${title}\n${lines.join('\n')}`
}

const CJK = /[　-〿㐀-鿿＀-￯]/g

/**
 * 粗估 token 数：中文按每字 0.7，其他按每 4 个字符 1 个。
 * 只用于预算判断，真实用量看供应商返回。
 */
export function estimateTokens(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0
  const other = text.length - cjk
  return Math.ceil(cjk * 0.7 + other / 4)
}

function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0)
}
