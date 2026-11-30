// 体验版的上课运行时：把引擎的动作变成真实的讲解、出题、批改。
// 引擎决定"下一步做什么"，这里负责"怎么做"（调模型、批改、记错题）。

import { randomUUID } from 'node:crypto'
import { assembleContext, type ContextInput } from '@/context/assemble'
import { checkQuestion, checkRound, checkText, describeIssues } from '@/checker'
import { buildResultTable, formatRule, gradeChoice } from '@/engine/grading'
import { initialState, step } from '@/engine/machine'
import { applyStatus, buildReviewQueue, onReviewResult } from '@/engine/mastery'
import { arrangeRound, planRuleQuiz } from '@/engine/quiz-builder'
import {
  DEFAULT_LESSON_CONFIG,
  type KnowledgePoint,
  type LessonAction,
  type LessonEvent,
  type LessonPlan,
  type Question,
  type QuestionLevel,
  type TextbookRule,
} from '@/engine/types'
import { generate, LlmError, type ProviderConfig } from '@/llm/openai-compatible'
import { QuestionsSchema, ReteachSchema, SummarySchema, TASK_PROMPTS } from '@/llm/tasks'
import type { ChatMessage, LlmTask } from '@/llm/types'
import type { LessonSession, PublicQuestion, SessionView, StoredMistake, UiMessage } from './lesson-types'
import {
  logicKnowledgePoints,
  logicSubject,
  seedDoubts,
  seedMistakeInputs,
  seedMistakes,
  seedProtocolRules,
  TIMEZONE,
} from './seed-data'
import { db, save } from './store'

const EXPLANATION_MAX_CHARS = 400
const RETEACH_MAX_CHARS = 600

// ---------- 数据 ----------

export const subjects = [logicSubject]
export const knowledgePoints: KnowledgePoint[] = logicKnowledgePoints

function getKp(id: string): KnowledgePoint {
  const kp = knowledgePoints.find((k) => k.id === id)
  if (!kp) throw new Error(`找不到考点 ${id}`)
  return kp
}

function getSubject(id: string) {
  const s = subjects.find((x) => x.id === id)
  if (!s) throw new Error(`找不到科目 ${id}`)
  return s
}

const rulesById = new Map<string, TextbookRule>(
  knowledgePoints.flatMap((k) => k.textbookRules.map((r) => [r.id, r] as const)),
)

/** 第一次启动时，把原型错题本导入成学生档案 */
function ensureStudentSeeded(): void {
  const student = db().student
  if (Object.keys(student.mistakes).length > 0) return
  for (const input of seedMistakeInputs) {
    const raw = seedMistakes.mistakes.find((m) => m.code === input.id)
    if (!raw) continue
    student.mistakes[input.id] = {
      ...input,
      code: raw.code,
      question: raw.question,
      studentAnswer: raw.studentAnswer,
      correctAnswer: raw.correctAnswer,
      wrongStep: raw.wrongStep,
      cause: raw.cause,
    }
  }
}

export function providerFromEnv(): ProviderConfig | null {
  const baseUrl = process.env.LLM_BASE_URL
  const apiKey = process.env.LLM_API_KEY
  const model = process.env.LLM_MODEL
  if (!baseUrl || !apiKey || !model) return null
  return { id: 'env', label: process.env.LLM_LABEL ?? model, baseUrl, apiKey, model }
}

// ---------- 对外接口 ----------

export async function startLesson(knowledgePointId: string): Promise<LessonSession> {
  ensureStudentSeeded()
  const kp = getKp(knowledgePointId)
  const now = new Date().toISOString()
  const student = db().student
  const reviewQueue = buildReviewQueue(Object.values(student.mistakes), {
    subjectId: kp.subjectId,
    now,
    lastLessonAt: student.lastLessonAt[kp.subjectId],
  })
  const session: LessonSession = {
    id: randomUUID(),
    subjectId: kp.subjectId,
    knowledgePointId: kp.id,
    state: initialState(),
    messages: [],
    roundResults: [],
    newMistakeIds: [],
    llmCalls: [],
    // 体验版还没有导入真题原卷，真题环节跳过（技术方案第 7 节）
    pastExamCount: 0,
    reviewQueue,
    startedAt: now,
  }
  db().sessions[session.id] = session
  await dispatch(session, { type: 'start' })
  save()
  return session
}

export type StudentInput =
  | { type: 'answer'; answers: Record<string, string> }
  | { type: 'confirm'; understood: boolean }
  | { type: 'interject'; text: string }
  | { type: 'retry' }

export async function handleInput(session: LessonSession, input: StudentInput): Promise<void> {
  session.error = undefined
  switch (input.type) {
    case 'answer':
      await submitAnswers(session, input.answers)
      break
    case 'confirm': {
      const last = [...session.messages].reverse().find((m) => m.kind === 'confirm')
      if (last && last.kind === 'confirm') {
        last.answered = true
        last.understood = input.understood
      }
      push(session, { kind: 'student', text: input.understood ? '懂了' : '没懂，再讲一遍' })
      await dispatch(session, { type: 'confirm', understood: input.understood })
      break
    }
    case 'interject': {
      const text = input.text.trim()
      if (!text) return
      push(session, { kind: 'student', text })
      session.pendingInterjection = text
      await dispatch(session, { type: 'interject' })
      break
    }
    case 'retry':
      if (session.retryActions?.length) {
        const actions = session.retryActions
        session.retryActions = undefined
        await runActions(session, actions)
      }
      break
  }
  save()
}

export function viewOf(session: LessonSession): SessionView {
  const kp = getKp(session.knowledgePointId)
  const subject = getSubject(session.subjectId)
  const s = session.state
  const total = kp.subConcepts.length
  const current =
    s.kind === 'teaching_subconcept' || s.kind === 'concept_check'
      ? s.index + 1
      : s.kind === 'opening' || s.kind === 'reviewing'
        ? 0
        : total
  const awaiting =
    s.kind === 'closed'
      ? 'closed'
      : s.kind === 'awaiting_confirm'
        ? 'confirm'
        : session.pendingRound
          ? 'answer'
          : 'none'
  return {
    id: session.id,
    header: { subject: subject.name, code: kp.code, title: kp.title, pages: kp.pages },
    solveSteps: kp.solveSteps.map((x) => ({ order: x.order, name: x.name })),
    progress: { subConcept: current, total },
    awaiting,
    stateKind: s.kind,
    messages: session.messages,
    error: session.error,
    canRetry: Boolean(session.retryActions?.length),
  }
}

// ---------- 推动状态机 ----------

function plan(session: LessonSession): LessonPlan {
  const kp = getKp(session.knowledgePointId)
  const available = new Set(knowledgePoints.map((k) => k.id))
  return {
    knowledgePoint: { ...kp, confusableWith: kp.confusableWith.filter((id) => available.has(id)) },
    reviewQueue: session.reviewQueue,
    pastExamCount: session.pastExamCount,
    config: DEFAULT_LESSON_CONFIG,
  }
}

async function dispatch(session: LessonSession, event: LessonEvent): Promise<void> {
  const result = step(plan(session), session.state, event)
  session.state = result.state
  await runActions(session, result.actions)
}

/** 依次执行动作。动作执行完要推进的内部事件（如"讲解已发出"）放到最后统一推进。 */
async function runActions(session: LessonSession, actions: LessonAction[]): Promise<void> {
  const followUps: LessonEvent[] = []
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i]!
    try {
      const event = await execute(session, action)
      if (event) followUps.push(event)
    } catch (err) {
      // 模型调用失败：记下没做完的动作，学生点"重试"时接着做
      session.retryActions = actions.slice(i)
      session.error = err instanceof LlmError ? err.message : String(err instanceof Error ? err.message : err)
      return
    }
  }
  for (const event of followUps) await dispatch(session, event)
}

async function execute(session: LessonSession, action: LessonAction): Promise<LessonEvent | undefined> {
  const kp = getKp(session.knowledgePointId)
  const student = db().student
  switch (action.type) {
    case 'announce_opening': {
      const steps = kp.solveSteps.map((s) => `第 ${s.order} 步 ${s.name}`).join(' → ')
      const review = session.reviewQueue.length
        ? `开始前先复查 ${session.reviewQueue.length} 道之前的错题，每道换一道新题考同一个点。`
        : ''
      push(session, {
        kind: 'announce',
        text: `今天讲 ${kp.code} ${kp.title}，教材 ${kp.pages}。\n解题流程：${steps}。\n一共 ${kp.subConcepts.length} 个小概念，每个讲完马上做 1 道题。${review}`,
      })
      return
    }
    case 'send_explanation': {
      const sub = kp.subConcepts[action.subConceptIndex]
      if (!sub) throw new Error('小概念越界')
      const ask = `请讲本考点的第 ${action.subConceptIndex + 1} 个小概念（共 ${kp.subConcepts.length} 个）：「${sub.title}」。${
        sub.example ? `可以用这个例子：${sub.example}。` : ''
      }`
      const { text, warning } = await generateChecked(session, 'explain', kp.id, ask)
      push(session, {
        kind: 'explanation',
        text,
        index: action.subConceptIndex,
        total: kp.subConcepts.length,
        warning,
      })
      return { type: 'explanation_sent' }
    }
    case 'ask_round':
      await askRound(session, action)
      return
    case 'show_result_table': {
      const graded = session.lastGraded ?? []
      const table = buildResultTable(graded, rulesById)
      push(session, { kind: 'result_table', rows: table.rows, footer: table.footer })
      return
    }
    case 'set_mistake_status': {
      const m = student.mistakes[action.mistakeId]
      if (m) student.mistakes[action.mistakeId] = { ...m, ...applyStatus(m, action.status, now()) }
      return
    }
    case 'review_result': {
      const m = student.mistakes[action.mistakeId]
      if (m) student.mistakes[action.mistakeId] = { ...m, ...onReviewResult(m, action.correct, now()) }
      return
    }
    case 'point_out_wrong_step':
      // 和重讲合成一次模型调用，见 reteach
      return
    case 'reteach':
      await reteach(session, action.mistakeId, action.changeApproach)
      return { type: 'reteach_sent' }
    case 'answer_interjection': {
      const question = session.pendingInterjection ?? ''
      session.pendingInterjection = undefined
      const result = await callLlm(session, 'answer_interjection', kp.id, `学生的问题：${question}`)
      push(session, { kind: 'interjection_answer', text: result.text.trim() })
      return { type: 'interjection_answered' }
    }
    case 'send_summary_table': {
      const result = await callLlm(
        session,
        'lesson_summary',
        kp.id,
        '输出格式：{"headers":["规则（书上原话）","白话","页码","什么时候用"],"rows":[["…","…","…","…"]]}',
        SummarySchema,
      )
      const data = result.data!
      push(session, { kind: 'summary', headers: data.headers, rows: data.rows })
      return { type: 'summary_sent' }
    }
    case 'show_results': {
      push(session, { kind: 'results', stats: computeStats(session) })
      return { type: 'results_shown' }
    }
    case 'enqueue_archive': {
      // 体验版直接同步写档案；正式版走后台队列（D14）
      session.endedAt = now()
      student.lastLessonAt[session.subjectId] = session.endedAt
      return
    }
  }
}

// ---------- 出题和批改 ----------

const LEVEL_TITLES: Record<QuestionLevel, string> = {
  concept_check: '确认题',
  rule_quiz: '规则小测',
  application: '应用题',
  past_exam: '真题',
  review: '复查',
  counter_intuition: '反直觉题',
}

async function askRound(session: LessonSession, action: Extract<LessonAction, { type: 'ask_round' }>) {
  const kp = getKp(session.knowledgePointId)
  const student = db().student
  const mistake = action.forMistakeId ? student.mistakes[action.forMistakeId] : undefined
  const isPractice = Boolean(mistake) && action.level !== 'review'

  // 每道题考哪个考点
  let slots: string[]
  if (action.level === 'rule_quiz' && !mistake) {
    slots = planRuleQuiz(kp.id, action.mixWith ?? [], action.count)
  } else if (mistake) {
    slots = Array(action.count).fill(mistake.knowledgePointId)
  } else {
    slots = Array(action.count).fill(kp.id)
  }
  const contextKp = mistake && knowledgePoints.some((k) => k.id === mistake.knowledgePointId) ? mistake.knowledgePointId : kp.id

  const lines: string[] = []
  if (action.level === 'concept_check' && session.state.kind === 'concept_check') {
    const sub = kp.subConcepts[session.state.index]
    lines.push(`出 1 道小概念确认题，确认学生懂了刚讲的小概念「${sub?.title ?? ''}」。`)
  } else if (action.level === 'review' && mistake) {
    lines.push('出 1 道复查题：换一道新题，考和下面这道旧错题同一个点。不要照抄旧题。')
  } else if (isPractice && mistake) {
    lines.push('出 1 道同类新题：考和下面这道错题同一个点，换新的题目内容。')
  } else if (action.level === 'rule_quiz') {
    lines.push(`出 ${action.count} 道规则小测题，确认学生记住了规则。按下面的顺序出，每道题考指定的考点：`)
  } else if (action.level === 'application') {
    lines.push(`出 ${action.count} 道应用题，用考试真题的说法和场景。`)
  } else {
    lines.push(`出 ${action.count} 道${LEVEL_TITLES[action.level]}。`)
  }
  if (action.level === 'rule_quiz' && !mistake) {
    slots.forEach((id, i) => lines.push(`第 ${i + 1} 道：${id}（${getKp(id).title}）`))
  } else {
    lines.push(`knowledgePointId 填 ${slots[0]}。`)
  }
  if (mistake) {
    lines.push(`旧错题：${mistake.question}\n学生当时答：${mistake.studentAnswer}\n正确答案：${mistake.correctAnswer}`)
  }
  const ruleKps = [...new Set([kp.id, ...slots])].map(getKp)
  lines.push('可以引用的书上原话（ruleIds 填这里的 id）：')
  for (const k of ruleKps) for (const r of k.textbookRules) lines.push(`- ${r.id}：${formatRule(r)}`)
  lines.push(
    '输出格式：{"questions":[{"knowledgePointId":"…","stem":"题干","options":[{"key":"A","text":"…"},{"key":"B","text":"…"},{"key":"C","text":"…"}],"answer":"A","explanation":"一句话解析","ruleIds":["…"],"stepTested":1}]}',
  )

  const roundId = randomUUID().slice(0, 8)
  const terms = getSubject(session.subjectId).terms.map((t) => t.term)
  let ask = lines.join('\n')
  let questions: Question[] = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await callLlm(session, 'generate_question', contextKp, ask, QuestionsSchema)
    questions = result
      .data!.questions.filter((q) => q.options.some((o) => o.key === q.answer))
      .slice(0, action.count)
      .map((q, i) => ({
        id: `${roundId}-${i + 1}`,
        knowledgePointIds: [knowledgePoints.some((k) => k.id === q.knowledgePointId) ? q.knowledgePointId : slots[i] ?? kp.id],
        level: action.level,
        stem: q.stem,
        options: q.options,
        answer: q.answer,
        explanation: q.explanation,
        ruleIds: q.ruleIds.filter((id) => rulesById.has(id)),
        stepTested: q.stepTested,
        source: 'generated' as const,
      }))
    if (questions.length === 0) throw new Error('模型没有出出合格的题目')
    questions = arrangeRound(questions)
    const subject = getSubject(session.subjectId)
    const issues = [
      ...questions.flatMap((q) => checkQuestion(q, { terms })),
      ...questions.flatMap((q) =>
        checkText([q.stem, ...(q.options ?? []).map((o) => o.text)].join('\n'), {
          terms,
          bannedLabels: subject.bannedLabels,
        }),
      ),
      ...checkRound(questions, new Set()),
    ]
    if (issues.length === 0) break
    session.llmCalls.at(-1)!.checkerRejected += 1
    ask = `${lines.join('\n')}\n\n上一版题目有问题，请重出：\n${describeIssues(issues)}`
  }

  const practicing = session.state.kind === 'practicing_after_wrong'
  const title =
    action.level === 'review' && !practicing
      ? `复查 ${mistake?.code ?? ''}`
      : isPractice || practicing
        ? `同类新题（${mistake?.code ?? ''}）`
        : LEVEL_TITLES[action.level]
  session.pendingRound = { roundId, level: action.level, title, questions, forMistakeId: action.forMistakeId }
  push(session, {
    kind: 'card',
    roundId,
    level: action.level,
    title,
    questions: questions.map(publicQuestion),
  })
}

function publicQuestion(q: Question): PublicQuestion {
  return { id: q.id, stem: q.stem, options: q.options ?? [] }
}

async function submitAnswers(session: LessonSession, answers: Record<string, string>) {
  const round = session.pendingRound
  if (!round) return
  const graded = round.questions.map((q) => ({ q, raw: answers[q.id] ?? '', grade: gradeChoice(q, answers[q.id] ?? '') }))
  const unclear = graded.filter((g) => g.grade.status === 'unclear')
  if (unclear.length > 0) {
    // 判不准学生选了哪个时，先问清，不批改（B8）
    const nums = unclear.map((g) => round.questions.indexOf(g.q) + 1).join('、')
    push(session, { kind: 'notice', tone: 'info', text: `第 ${nums} 题没看出你选的是哪个选项。请点选一个选项再提交。` })
    return
  }
  const card = [...session.messages].reverse().find((m) => m.kind === 'card' && m.roundId === round.roundId)
  if (card && card.kind === 'card') card.answers = answers

  const student = db().student
  const items = graded.map((g) => {
    const correct = g.grade.status === 'correct'
    let mistakeId: string | undefined
    if (!correct) {
      if (round.forMistakeId) {
        const m = db().student.mistakes[round.forMistakeId]
        if (m) m.latestWrong = describeAttempt(g.q, g.raw)
        mistakeId = round.forMistakeId
      } else {
        mistakeId = createMistake(session, g.q, g.raw).id
      }
    }
    return { questionId: g.q.id, correct, mistakeId }
  })
  session.lastGraded = graded.map((g) => ({
    question: g.q,
    studentAnswer: g.grade.status === 'unclear' ? g.raw : g.grade.chosen,
    correct: g.grade.status === 'correct',
  }))
  session.roundResults.push({
    title: round.title,
    correct: items.filter((i) => i.correct).length,
    total: items.length,
  })
  session.pendingRound = undefined
  void student
  await dispatch(session, { type: 'round_graded', items })
}

function describeAttempt(q: Question, raw: string) {
  const options = (q.options ?? []).map((o) => `${o.key}. ${o.text}`).join('  ')
  const answerText = q.options?.find((o) => o.key === q.answer)?.text ?? q.answer
  const chosen = gradeChoice(q, raw)
  const chosenKey = chosen.status === 'unclear' ? raw : chosen.chosen
  const chosenText = q.options?.find((o) => o.key === chosenKey)?.text ?? chosenKey
  return {
    question: `${q.stem}  ${options}`,
    studentAnswer: `${chosenKey}（${chosenText}）`,
    correctAnswer: `${q.answer}（${answerText}）`,
  }
}

function createMistake(session: LessonSession, q: Question, raw: string): StoredMistake {
  const student = db().student
  const prefix = session.subjectId.slice(0, 1).toUpperCase()
  const used = Object.values(student.mistakes)
    .map((m) => m.code)
    .filter((c) => c.startsWith(prefix))
    .map((c) => Number(c.slice(prefix.length)) || 0)
  const code = `${prefix}${Math.max(0, ...used) + 1}`
  const options = (q.options ?? []).map((o) => `${o.key}. ${o.text}`).join('  ')
  const answerText = q.options?.find((o) => o.key === q.answer)?.text ?? q.answer
  const chosen = gradeChoice(q, raw)
  const chosenKey = chosen.status === 'unclear' ? raw : chosen.chosen
  const chosenText = q.options?.find((o) => o.key === chosenKey)?.text ?? chosenKey
  const m: StoredMistake = {
    id: code,
    code,
    studentId: student.id,
    subjectId: session.subjectId,
    knowledgePointId: q.knowledgePointIds[0] ?? session.knowledgePointId,
    status: 'reteaching',
    question: `${q.stem}  ${options}`,
    studentAnswer: `${chosenKey}（${chosenText}）`,
    correctAnswer: `${q.answer}（${answerText}）`,
    cause: '待诊断',
    summary: `${code}：待诊断`,
    detail: '',
    createdAt: now(),
  }
  m.detail = mistakeDetail(m)
  student.mistakes[code] = m
  session.newMistakeIds.push(code)
  return m
}

function mistakeDetail(m: StoredMistake): string {
  return [
    `错题 ${m.code}`,
    `题目：${m.question}`,
    `学生答案：${m.studentAnswer}`,
    `正确答案：${m.correctAnswer}`,
    m.wrongStep ? `错在第 ${m.wrongStep} 步` : '',
    `错因：${m.cause}`,
  ]
    .filter(Boolean)
    .join('\n')
}

async function reteach(session: LessonSession, mistakeId: string, changeApproach: boolean) {
  const student = db().student
  const m = student.mistakes[mistakeId]
  if (!m) throw new Error(`找不到错题 ${mistakeId}`)
  const kpId = knowledgePoints.some((k) => k.id === m.knowledgePointId) ? m.knowledgePointId : session.knowledgePointId
  const target = m.latestWrong ?? { question: m.question, studentAnswer: m.studentAnswer, correctAnswer: m.correctAnswer }
  const base = [
    `学生这次答错的题：${target.question}`,
    `学生答案：${target.studentAnswer}`,
    `正确答案：${target.correctAnswer}`,
    m.latestWrong ? `（这是错题 ${m.code} 的同类题。原错题：${m.question}；当时的错因：${m.cause}）` : '',
    changeApproach ? '要求换讲法：之前的讲法学生没有掌握。' : '',
    '输出格式：{"wrongStep":1,"cause":"一句话错因","causeType":"step_skipped|wrong_object|confused_rules|concept|calc|misleading_stem|other","text":"给学生看的重讲内容，最后一句是：这里懂了吗？"}',
  ]
    .filter(Boolean)
    .join('\n')
  const subject = getSubject(session.subjectId)
  const opts = { terms: subject.terms.map((t) => t.term), bannedLabels: subject.bannedLabels, maxChars: RETEACH_MAX_CHARS }
  let ask = base
  let data: import('@/llm/tasks').Reteach | undefined
  let issues: ReturnType<typeof checkText> = []
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await callLlm(session, 'reteach', kpId, ask, ReteachSchema)
    data = result.data!
    issues = checkText(data.text, opts)
    if (issues.length === 0) break
    session.llmCalls.at(-1)!.checkerRejected += 1
    ask = `${base}\n\n上一版有问题，请重写：\n${describeIssues(issues)}`
  }
  if (!data) throw new Error('重讲生成失败')
  const updated: StoredMistake = { ...m, cause: data.cause, wrongStep: data.wrongStep, summary: `${m.code}：${data.cause}` }
  updated.detail = mistakeDetail(updated)
  student.mistakes[mistakeId] = updated
  push(session, {
    kind: 'reteach',
    text: data.text,
    wrongStep: data.wrongStep,
    warning: issues.length ? `检查器没通过：${describeIssues(issues)}` : undefined,
  })
  push(session, { kind: 'confirm' })
}

// ---------- 调模型 ----------

async function callLlm<T = never>(
  session: LessonSession,
  task: Exclude<LlmTask, 'vision_extract' | 'weekly_observation'>,
  knowledgePointId: string,
  ask: string,
  schema?: import('zod').ZodType<T>,
) {
  const provider = providerFromEnv()
  if (!provider) throw new Error('还没有配置模型。请在 .env.local 里填 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL')
  const kp = getKp(knowledgePointId)
  const input: ContextInput = {
    task,
    taskPrompt: TASK_PROMPTS[task],
    timezone: TIMEZONE,
    protocolRules: seedProtocolRules,
    subject: getSubject(kp.subjectId),
    knowledgePoints,
    currentKnowledgePointId: kp.id,
    mistakes: Object.values(db().student.mistakes),
    doubts: seedDoubts,
    recentMessages: recentChat(session),
  }
  const ctx = assembleContext(input)
  const log = {
    task,
    at: now(),
    model: provider.model,
    estimatedContextTokens: ctx.estimatedTokens,
    overBudget: ctx.overBudget,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    latencyMs: 0,
    checkerRejected: 0,
  }
  session.llmCalls.push(log)
  try {
    const result = await generate(provider, ctx, { schema, extraUserMessage: ask, maxTokens: 4000 })
    Object.assign(log, {
      model: result.model,
      inputTokens: result.usage.inputTokens,
      cachedInputTokens: result.usage.cachedInputTokens,
      outputTokens: result.usage.outputTokens,
      latencyMs: result.latencyMs,
    })
    return result
  } catch (err) {
    Object.assign(log, { error: err instanceof Error ? err.message : String(err) })
    throw err
  }
}

/** 文字类输出：过检查器，不通过就带原因重写，最多 3 次 */
async function generateChecked(session: LessonSession, task: 'explain', kpId: string, ask: string) {
  const subject = getSubject(session.subjectId)
  const opts = {
    terms: subject.terms.map((t) => t.term),
    bannedLabels: subject.bannedLabels,
    maxChars: EXPLANATION_MAX_CHARS,
  }
  let prompt = ask
  let text = ''
  let issues: ReturnType<typeof checkText> = []
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await callLlm(session, task, kpId, prompt)
    text = result.text.trim()
    issues = checkText(text, opts)
    if (issues.length === 0) return { text }
    session.llmCalls.at(-1)!.checkerRejected += 1
    prompt = `${ask}\n\n上一版有问题，请重写：\n${describeIssues(issues)}`
  }
  return { text, warning: `检查器没通过：${describeIssues(issues)}` }
}

/** 本课最近几条消息转成对话，给模型参考（D29：不带以前课的历史） */
function recentChat(session: LessonSession): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const m of session.messages.slice(-10)) {
    switch (m.kind) {
      case 'explanation':
      case 'reteach':
      case 'interjection_answer':
        out.push({ role: 'assistant', content: m.text })
        break
      case 'student':
        out.push({ role: 'user', content: m.text })
        break
      case 'result_table':
        out.push({ role: 'assistant', content: `批改：${m.footer}` })
        break
      default:
        break
    }
  }
  // 对话要以学生消息开头
  while (out[0]?.role === 'assistant') out.shift()
  return out
}

// ---------- 成果页（代码计算，不调模型，D14） ----------

function computeStats(session: LessonSession) {
  const kp = getKp(session.knowledgePointId)
  const questions = session.roundResults.reduce((a, r) => a + r.total, 0)
  const correct = session.roundResults.reduce((a, r) => a + r.correct, 0)
  const tokens = session.llmCalls.reduce(
    (a, c) => ({
      input: a.input + c.inputTokens,
      cachedInput: a.cachedInput + c.cachedInputTokens,
      output: a.output + c.outputTokens,
      calls: a.calls + 1,
    }),
    { input: 0, cachedInput: 0, output: 0, calls: 0 },
  )
  const idx = knowledgePoints.findIndex((k) => k.id === kp.id)
  const next = knowledgePoints[idx + 1]
  return {
    knowledgePoint: `${kp.code} ${kp.title}`,
    questions,
    correct,
    rounds: session.roundResults,
    newMistakes: session.newMistakeIds,
    minutes: Math.max(1, Math.round((Date.now() - Date.parse(session.startedAt)) / 60000)),
    tokens,
    nextLesson: next ? `${next.code} ${next.title}（${next.pages}）` : undefined,
  }
}

type NewMessage = UiMessage extends infer M ? (M extends unknown ? Omit<M, 'id'> : never) : never

function push(session: LessonSession, message: NewMessage): void {
  session.messages.push({ id: randomUUID().slice(0, 8), ...message } as UiMessage)
}

function now(): string {
  return new Date().toISOString()
}
