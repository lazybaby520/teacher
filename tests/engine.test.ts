import { describe, expect, it } from 'vitest'
import { EngineError, initialState, step } from '@/engine/machine'
import {
  DEFAULT_LESSON_CONFIG,
  type GradedItem,
  type KnowledgePoint,
  type LessonAction,
  type LessonPlan,
  type LessonState,
} from '@/engine/types'
import { kp } from './fixtures/seed'
import { pythonVariables } from './fixtures/synthetic'

function plan(k: KnowledgePoint, opts: Partial<LessonPlan> = {}): LessonPlan {
  return {
    knowledgePoint: k,
    reviewQueue: [],
    pastExamCount: 3,
    config: DEFAULT_LESSON_CONFIG,
    ...opts,
  }
}

type AskRound = Extract<LessonAction, { type: 'ask_round' }>
type Policy = (ask: AskRound, n: number) => boolean[]

let mistakeSeq = 0

/** 按策略自动答题，把一节课从头跑到尾，记下所有动作 */
function runLesson(p: LessonPlan, answer: Policy, maxSteps = 500) {
  const trace: { state: LessonState['kind']; actions: LessonAction[] }[] = []
  let state = initialState()
  let result = step(p, state, { type: 'start' })
  let rounds = 0
  for (let i = 0; i < maxSteps; i++) {
    state = result.state
    trace.push({ state: state.kind, actions: result.actions })
    if (state.kind === 'closed') return { trace, state }
    const ask = result.actions.find((a): a is AskRound => a.type === 'ask_round')
    if (state.kind === 'teaching_subconcept') {
      result = step(p, state, { type: 'explanation_sent' })
    } else if (state.kind === 'reteaching') {
      result = step(p, state, { type: 'reteach_sent' })
    } else if (state.kind === 'awaiting_confirm') {
      result = step(p, state, { type: 'confirm', understood: true })
    } else if (state.kind === 'summary_table') {
      result = step(p, state, { type: 'summary_sent' })
    } else if (state.kind === 'closing') {
      result = step(p, state, { type: 'results_shown' })
    } else if (ask) {
      const verdicts = answer(ask, rounds++)
      const items: GradedItem[] = verdicts.map((correct, j) => ({
        questionId: `q${rounds}-${j}`,
        correct,
        mistakeId: correct ? undefined : (ask.forMistakeId ?? `m${++mistakeSeq}`),
      }))
      result = step(p, state, { type: 'round_graded', items })
    } else {
      throw new Error(`驱动器卡在状态 ${state.kind}`)
    }
  }
  throw new Error('超过最大步数')
}

const allCorrect: Policy = (ask) => Array(ask.count).fill(true)
const actionsOf = (trace: { actions: LessonAction[] }[]) => trace.flatMap((t) => t.actions)

describe('教学引擎：一节完整的课', () => {
  it('逻辑第 08 讲全对时，按 讲解→确认题→规则小测→应用题→真题→总结→结课 走完', () => {
    const { trace } = runLesson(plan(kp('logic-08')), allCorrect)
    const kinds = trace.map((t) => t.state)
    expect(kinds[0]).toBe('teaching_subconcept')
    expect(kinds).toContain('rule_quiz')
    expect(kinds).toContain('application')
    expect(kinds).toContain('past_exam')
    expect(kinds.slice(-3)).toEqual(['summary_table', 'closing', 'closed'])
    // 4 个小概念，每个都有讲解和 1 道确认题
    const actions = actionsOf(trace)
    expect(actions.filter((a) => a.type === 'send_explanation')).toHaveLength(4)
    expect(actions.filter((a) => a.type === 'ask_round' && a.level === 'concept_check')).toHaveLength(4)
    // 结课：成果页和后台存档（D14）
    expect(actions).toContainEqual({ type: 'show_results' })
    expect(actions).toContainEqual({ type: 'enqueue_archive' })
  })

  it('没有真题的科目也能上完一节课，跳过真题环节（通用性）', () => {
    const { trace, state } = runLesson(plan(pythonVariables, { pastExamCount: 0 }), allCorrect)
    expect(state.kind).toBe('closed')
    expect(trace.map((t) => t.state)).not.toContain('past_exam')
  })

  it('没有易混考点时，规则小测不混排', () => {
    const { trace } = runLesson(plan(pythonVariables, { pastExamCount: 0 }), allCorrect)
    const quiz = actionsOf(trace).find((a): a is AskRound => a.type === 'ask_round' && a.level === 'rule_quiz')
    expect(quiz?.mixWith).toEqual([])
  })

  it('规则小测把易混考点带上（D18）', () => {
    const { trace } = runLesson(plan(kp('logic-08')), allCorrect)
    const quiz = actionsOf(trace).find((a): a is AskRound => a.type === 'ask_round' && a.level === 'rule_quiz')
    expect(quiz?.mixWith).toEqual(['logic-09', 'logic-10'])
  })

  it('没有小概念的考点不能开课（D4、D11）', () => {
    const broken = { ...pythonVariables, subConcepts: [] }
    expect(() => step(plan(broken), initialState(), { type: 'start' })).toThrow(EngineError)
  })
})

describe('新考点第一条消息是讲解（D11）', () => {
  it('没有复查题时，第一个出题动作之前一定有讲解', () => {
    const { trace } = runLesson(plan(kp('logic-09')), allCorrect)
    const actions = actionsOf(trace)
    const firstExplain = actions.findIndex((a) => a.type === 'send_explanation')
    const firstAsk = actions.findIndex((a) => a.type === 'ask_round')
    expect(firstExplain).toBeGreaterThanOrEqual(0)
    expect(firstExplain).toBeLessThan(firstAsk)
  })

  it('有复查题时，复查之后、新考点的第一道题之前一定有讲解', () => {
    const { trace } = runLesson(plan(kp('logic-09'), { reviewQueue: ['L7', 'L8'] }), allCorrect)
    const actions = actionsOf(trace)
    const firstNewAsk = actions.findIndex((a) => a.type === 'ask_round' && a.level !== 'review')
    const firstExplain = actions.findIndex((a) => a.type === 'send_explanation')
    expect(firstExplain).toBeLessThan(firstNewAsk)
    expect(actions.filter((a) => a.type === 'ask_round' && a.level === 'review')).toHaveLength(2)
  })
})

describe('答错流程（D6）', () => {
  it('答错后不会直接出新题：必须经过重讲和"懂了吗"', () => {
    const p = plan(kp('logic-08'))
    let r = step(p, initialState(), { type: 'start' })
    r = step(p, r.state, { type: 'explanation_sent' })
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q1', correct: false, mistakeId: 'm1' }] })
    expect(r.state.kind).toBe('reteaching')
    expect(r.actions.map((a) => a.type)).toEqual([
      'show_result_table',
      'set_mistake_status',
      'point_out_wrong_step',
      'reteach',
    ])
    expect(r.actions.some((a) => a.type === 'ask_round')).toBe(false)

    // 重讲状态下交答案会被拒绝
    expect(() => step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q2', correct: true }] })).toThrow(
      EngineError,
    )

    r = step(p, r.state, { type: 'reteach_sent' })
    expect(r.state.kind).toBe('awaiting_confirm')
    expect(r.actions.some((a) => a.type === 'ask_round')).toBe(false)

    r = step(p, r.state, { type: 'confirm', understood: true })
    expect(r.state.kind).toBe('practicing_after_wrong')
    expect(r.actions).toContainEqual({ type: 'ask_round', level: 'concept_check', count: 1, forMistakeId: 'm1' })
  })

  it('学生说没懂时，再讲一遍并且换讲法', () => {
    const p = plan(kp('logic-08'))
    let r = step(p, initialState(), { type: 'start' })
    r = step(p, r.state, { type: 'explanation_sent' })
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q1', correct: false, mistakeId: 'm1' }] })
    expect(r.actions).toContainEqual({ type: 'reteach', mistakeId: 'm1', changeApproach: false })
    r = step(p, r.state, { type: 'reteach_sent' })
    r = step(p, r.state, { type: 'confirm', understood: false })
    expect(r.state.kind).toBe('reteaching')
    expect(r.actions).toContainEqual({ type: 'reteach', mistakeId: 'm1', changeApproach: true })
  })

  it('同类新题要连续对 2 次才算暂时掌握；中间又错就换讲法重讲', () => {
    const p = plan(kp('logic-08'))
    let r = step(p, initialState(), { type: 'start' })
    r = step(p, r.state, { type: 'explanation_sent' })
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q1', correct: false, mistakeId: 'm1' }] })
    r = step(p, r.state, { type: 'reteach_sent' })
    r = step(p, r.state, { type: 'confirm', understood: true })
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q2', correct: true }] })
    expect(r.state.kind).toBe('practicing_after_wrong')
    expect(r.actions.some((a) => a.type === 'set_mistake_status' && a.status === 'tentative')).toBe(false)
    // 第 2 题又错
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q3', correct: false }] })
    expect(r.state.kind).toBe('reteaching')
    expect(r.actions).toContainEqual({ type: 'reteach', mistakeId: 'm1', changeApproach: true })
    r = step(p, r.state, { type: 'reteach_sent' })
    r = step(p, r.state, { type: 'confirm', understood: true })
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q4', correct: true }] })
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q5', correct: true }] })
    expect(r.actions).toContainEqual({ type: 'set_mistake_status', mistakeId: 'm1', status: 'tentative' })
    // 确认题错后练过关，接着讲第 2 个小概念
    expect(r.state).toEqual({ kind: 'teaching_subconcept', index: 1 })
  })

  it('一轮错了两道：两道错题依次处理完才回到原环节', () => {
    const p = plan(kp('logic-08'))
    let failedOnce = false
    const { trace } = runLesson(p, (ask) => {
      if (ask.level === 'rule_quiz' && !ask.forMistakeId && !failedOnce) {
        failedOnce = true
        return [true, false, true, false]
      }
      return Array(ask.count).fill(true)
    })
    const reteachIds = actionsOf(trace)
      .filter((a): a is Extract<LessonAction, { type: 'reteach' }> => a.type === 'reteach')
      .map((a) => a.mistakeId)
    expect(new Set(reteachIds).size).toBe(2)
    // 处理完重新出一轮规则小测
    const quizRounds = actionsOf(trace).filter((a) => a.type === 'ask_round' && a.level === 'rule_quiz' && !a.forMistakeId)
    expect(quizRounds).toHaveLength(2)
  })

  it('复查又错（relapsed）时，第一次重讲就要求换讲法（05 的 3.3）', () => {
    const p = plan(kp('logic-09'), { reviewQueue: ['L8'] })
    let r = step(p, initialState(), { type: 'start' })
    expect(r.state.kind).toBe('reviewing')
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'r1', correct: false, mistakeId: 'L8' }] })
    expect(r.actions).toContainEqual({ type: 'review_result', mistakeId: 'L8', correct: false })
    expect(r.actions).toContainEqual({ type: 'reteach', mistakeId: 'L8', changeApproach: true })
  })
})

describe('对错表（05 第 5 节）', () => {
  it('每轮批改都出对错表，全对也出', () => {
    const { trace } = runLesson(plan(kp('logic-08')), allCorrect)
    const graded = trace.filter((t, i) => i > 0 && trace[i - 1]!.actions.some((a) => a.type === 'ask_round'))
    expect(graded.length).toBeGreaterThan(0)
    for (const t of graded) expect(t.actions[0]).toEqual({ type: 'show_result_table' })
  })
})

describe('插问（D13）', () => {
  it('任何状态都能插问，答完回到被打断的步骤', () => {
    const p = plan(kp('logic-08'))
    let r = step(p, initialState(), { type: 'start' })
    r = step(p, r.state, { type: 'explanation_sent' })
    const before = r.state
    r = step(p, r.state, { type: 'interject' })
    expect(r.state.kind).toBe('answering_interjection')
    expect(r.actions).toEqual([{ type: 'answer_interjection' }])
    r = step(p, r.state, { type: 'interjection_answered' })
    expect(r.state).toEqual(before)
  })

  it('答错流程中插问，答完还在答错流程里', () => {
    const p = plan(kp('logic-08'))
    let r = step(p, initialState(), { type: 'start' })
    r = step(p, r.state, { type: 'explanation_sent' })
    r = step(p, r.state, { type: 'round_graded', items: [{ questionId: 'q1', correct: false, mistakeId: 'm1' }] })
    r = step(p, r.state, { type: 'reteach_sent' })
    r = step(p, r.state, { type: 'interject' })
    r = step(p, r.state, { type: 'interjection_answered' })
    expect(r.state.kind).toBe('awaiting_confirm')
  })

  it('结课后不能插问', () => {
    const { state } = runLesson(plan(pythonVariables, { pastExamCount: 0 }), allCorrect)
    expect(() => step(plan(pythonVariables), state, { type: 'interject' })).toThrow(EngineError)
  })
})
