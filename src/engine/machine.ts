// 教学引擎状态机（docs/spec/05 第 2 节）。
// 硬约束由这里的代码保证，不靠提示词：
// - 新考点第一条消息是讲解，不是题目（D11）
// - 每个小概念讲完才出确认题（D4）
// - 答错后必须经过"重讲 → 问懂了吗"才出新题（D6）
// - 同一道错题第二次重讲起必须换讲法（05 的 3.3）
// - 每轮批改都出对错表，全对也出（05 第 5 节）

import type {
  GradedItem,
  LessonAction,
  LessonEvent,
  LessonPlan,
  LessonState,
  QuestionLevel,
  ResumableState,
  StepResult,
} from './types'

export class EngineError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EngineError'
  }
}

export function initialState(): LessonState {
  return { kind: 'opening' }
}

export function step(plan: LessonPlan, state: LessonState, event: LessonEvent): StepResult {
  // 任何状态都能插问（D13），结课后除外
  if (event.type === 'interject') {
    if (state.kind === 'closing' || state.kind === 'closed') {
      throw new EngineError('课已经结束，不能插问')
    }
    if (state.kind === 'answering_interjection') {
      return { state, actions: [] }
    }
    return {
      state: { kind: 'answering_interjection', returnTo: state },
      actions: [{ type: 'answer_interjection' }],
    }
  }

  switch (state.kind) {
    case 'opening':
      expect(state, event, 'start')
      return start(plan)

    case 'answering_interjection':
      expect(state, event, 'interjection_answered')
      return { state: state.returnTo, actions: [] }

    case 'teaching_subconcept':
      expect(state, event, 'explanation_sent')
      return {
        state: { kind: 'concept_check', index: state.index },
        actions: [{ type: 'ask_round', level: 'concept_check', count: 1 }],
      }

    case 'reviewing': {
      const items = gradedItems(state, event)
      const mistakeId = state.queue[state.index]
      if (mistakeId === undefined) throw new EngineError('复查队列越界')
      const item = only(items)
      const actions: LessonAction[] = [
        { type: 'show_result_table' },
        { type: 'review_result', mistakeId, correct: item.correct },
      ]
      const next: ResumableState = { kind: 'reviewing', queue: state.queue, index: state.index + 1 }
      if (item.correct) return withActions(actions, resume(plan, next))
      // 复查又错 = relapsed：先换讲法再出题（05 的 3.3）
      return withActions(actions, enterMistakeFlow([mistakeId], next, 1))
    }

    case 'concept_check':
    case 'rule_quiz':
    case 'application':
    case 'past_exam': {
      const items = gradedItems(state, event)
      const actions: LessonAction[] = [{ type: 'show_result_table' }]
      const wrong = wrongMistakeIds(items)
      if (wrong.length > 0) {
        return withActions(actions, enterMistakeFlow(wrong, state, 0))
      }
      return withActions(actions, advanceAfterPass(plan, state))
    }

    case 'reteaching':
      expect(state, event, 'reteach_sent')
      return {
        state: { ...state, kind: 'awaiting_confirm' },
        actions: [{ type: 'set_mistake_status', mistakeId: state.mistakeId, status: 'awaiting_confirm' }],
      }

    case 'awaiting_confirm': {
      expect(state, event, 'confirm')
      if (event.type !== 'confirm') throw new EngineError('unreachable')
      if (!event.understood) {
        // 没懂或追问：再讲一遍，换讲法
        return reteach({ ...state, kind: 'reteaching', reteachCount: state.reteachCount + 1 })
      }
      return {
        state: { ...state, kind: 'practicing_after_wrong', correctStreak: 0 },
        actions: [
          { type: 'set_mistake_status', mistakeId: state.mistakeId, status: 'practicing' },
          { type: 'ask_round', level: practiceLevel(state.returnTo), count: 1, forMistakeId: state.mistakeId },
        ],
      }
    }

    case 'practicing_after_wrong': {
      const item = only(gradedItems(state, event))
      const actions: LessonAction[] = [{ type: 'show_result_table' }]
      if (!item.correct) {
        return withActions(
          actions,
          reteach({ ...state, kind: 'reteaching', reteachCount: state.reteachCount + 1 }),
        )
      }
      const streak = state.correctStreak + 1
      if (streak < plan.config.practiceStreakToPass) {
        return {
          state: { ...state, correctStreak: streak },
          actions: [
            ...actions,
            { type: 'ask_round', level: practiceLevel(state.returnTo), count: 1, forMistakeId: state.mistakeId },
          ],
        }
      }
      actions.push({ type: 'set_mistake_status', mistakeId: state.mistakeId, status: 'tentative' })
      if (state.pending.length > 0) {
        return withActions(actions, enterMistakeFlow(state.pending, state.returnTo, 0))
      }
      return withActions(actions, resume(plan, state.returnTo))
    }

    case 'summary_table':
      expect(state, event, 'summary_sent')
      return {
        state: { kind: 'closing' },
        actions: [{ type: 'show_results' }, { type: 'enqueue_archive' }],
      }

    case 'closing':
      expect(state, event, 'results_shown')
      return { state: { kind: 'closed' }, actions: [] }

    case 'closed':
      throw new EngineError('课已经结束')
  }
}

// ---------- 各段的进入方式 ----------

function start(plan: LessonPlan): StepResult {
  if (plan.knowledgePoint.subConcepts.length === 0) {
    throw new EngineError(`考点 ${plan.knowledgePoint.id} 没有小概念，不能开课（D4、D11）`)
  }
  const opening: LessonAction[] = [{ type: 'announce_opening' }]
  if (plan.reviewQueue.length > 0) {
    return withActions(opening, resume(plan, { kind: 'reviewing', queue: plan.reviewQueue, index: 0 }))
  }
  return withActions(opening, teachSubConcept(0))
}

function teachSubConcept(index: number): StepResult {
  return {
    state: { kind: 'teaching_subconcept', index },
    actions: [{ type: 'send_explanation', subConceptIndex: index }],
  }
}

function enterRuleQuiz(plan: LessonPlan): StepResult {
  return {
    state: { kind: 'rule_quiz' },
    actions: [
      {
        type: 'ask_round',
        level: 'rule_quiz',
        count: plan.config.ruleQuizCount,
        mixWith: plan.knowledgePoint.confusableWith,
      },
    ],
  }
}

function enterApplication(plan: LessonPlan): StepResult {
  return {
    state: { kind: 'application' },
    actions: [{ type: 'ask_round', level: 'application', count: plan.config.applicationCount }],
  }
}

function enterPastExamOrSummary(plan: LessonPlan): StepResult {
  const count = Math.min(plan.config.pastExamCount, plan.pastExamCount)
  // 没有可用真题就跳过这一段（技术方案第 7 节：教学环节按资料有无取舍）
  if (count === 0) return enterSummary()
  return {
    state: { kind: 'past_exam' },
    actions: [{ type: 'ask_round', level: 'past_exam', count }],
  }
}

function enterSummary(): StepResult {
  return { state: { kind: 'summary_table' }, actions: [{ type: 'send_summary_table' }] }
}

/** 一轮全对后往下走 */
function advanceAfterPass(plan: LessonPlan, state: ResumableState): StepResult {
  switch (state.kind) {
    case 'concept_check': {
      const next = state.index + 1
      return next < plan.knowledgePoint.subConcepts.length ? teachSubConcept(next) : enterRuleQuiz(plan)
    }
    case 'rule_quiz':
      return enterApplication(plan)
    case 'application':
      return enterPastExamOrSummary(plan)
    case 'past_exam':
      return enterSummary()
    case 'reviewing':
      throw new EngineError('复查用 resume 处理')
  }
}

/**
 * 答错流程结束后回到原来的环节。
 * - 复查：接着复查下一道，查完开始讲新课
 * - 小概念确认题：错后练习已经确认过这个小概念，往下讲
 * - 规则小测、应用题：重新出一轮，全对才往下走
 * - 真题：题量已经做完，进总结表
 */
function resume(plan: LessonPlan, target: ResumableState): StepResult {
  switch (target.kind) {
    case 'reviewing': {
      const mistakeId = target.queue[target.index]
      if (mistakeId === undefined) return teachSubConcept(0)
      return {
        state: target,
        actions: [{ type: 'ask_round', level: 'review', count: 1, forMistakeId: mistakeId }],
      }
    }
    case 'concept_check':
      return advanceAfterPass(plan, target)
    case 'rule_quiz':
      return enterRuleQuiz(plan)
    case 'application':
      return enterApplication(plan)
    case 'past_exam':
      return enterSummary()
  }
}

function enterMistakeFlow(mistakeIds: string[], returnTo: ResumableState, priorTeachings: number): StepResult {
  const [first, ...pending] = mistakeIds
  if (first === undefined) throw new EngineError('没有错题')
  return reteach({ kind: 'reteaching', mistakeId: first, pending, returnTo, reteachCount: priorTeachings + 1 })
}

function reteach(state: Extract<LessonState, { kind: 'reteaching' }>): StepResult {
  return {
    state,
    actions: [
      { type: 'set_mistake_status', mistakeId: state.mistakeId, status: 'reteaching' },
      { type: 'point_out_wrong_step', mistakeId: state.mistakeId },
      { type: 'reteach', mistakeId: state.mistakeId, changeApproach: state.reteachCount >= 2 },
    ],
  }
}

function practiceLevel(returnTo: ResumableState): QuestionLevel {
  return returnTo.kind === 'reviewing' ? 'review' : returnTo.kind
}

// ---------- 小工具 ----------

function expect(state: LessonState, event: LessonEvent, type: LessonEvent['type']): void {
  if (event.type !== type) {
    throw new EngineError(`状态 ${state.kind} 不接受事件 ${event.type}（需要 ${type}）`)
  }
}

function gradedItems(state: LessonState, event: LessonEvent): GradedItem[] {
  if (event.type !== 'round_graded') {
    throw new EngineError(`状态 ${state.kind} 在等作答，不接受事件 ${event.type}`)
  }
  if (event.items.length === 0) throw new EngineError('批改结果为空')
  return event.items
}

function only(items: GradedItem[]): GradedItem {
  const [item] = items
  if (items.length !== 1 || item === undefined) throw new EngineError('这一步每次只批改 1 道题')
  return item
}

function wrongMistakeIds(items: GradedItem[]): string[] {
  return items
    .filter((i) => !i.correct)
    .map((i) => {
      if (!i.mistakeId) throw new EngineError(`第 ${i.questionId} 题答错，但没有错题记录`)
      return i.mistakeId
    })
}

function withActions(before: LessonAction[], result: StepResult): StepResult {
  return { state: result.state, actions: [...before, ...result.actions] }
}
