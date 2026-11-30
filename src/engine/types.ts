// 教学引擎的类型。字段含义和状态枚举照 docs/spec/04、05，不改名。
// 引擎是纯函数：不读库、不调模型。数据由调用方准备好传进来。

export type QuestionLevel =
  | 'concept_check' // 小概念确认题
  | 'rule_quiz' // 规则小测
  | 'application' // 应用题
  | 'past_exam' // 真题原题
  | 'review' // 复查题
  | 'counter_intuition' // 反直觉题（D16）

export type MistakeStatus =
  | 'reteaching'
  | 'awaiting_confirm'
  | 'practicing'
  | 'tentative'
  | 'mastered'
  | 'relapsed'

export type MapStatus =
  | 'not_started'
  | 'partial'
  | 'tentative'
  | 'mastered'
  | 'formula_only'
  | 'abandoned'

export type SolveStep = { order: number; name: string; description: string }

export type SubConcept = {
  order: number
  title: string
  explanation?: string
  example?: string
}

export type TextbookRule = {
  id: string
  quote: string
  /** 书上页码，如 "P21"；书上没有原话时为空 */
  page?: string
  isSupplement: boolean
}

export type KnowledgePoint = {
  id: string
  subjectId: string
  code: string
  title: string
  pages: string
  solveSteps: SolveStep[]
  subConcepts: SubConcept[]
  textbookRules: TextbookRule[]
  confusableWith: string[]
  rewriteTo?: string
  prerequisites?: string[]
}

export type QuestionOption = { key: string; text: string }

export type Question = {
  id: string
  knowledgePointIds: string[]
  level: QuestionLevel
  stem: string
  options?: QuestionOption[]
  answer: string
  explanation?: string
  ruleIds: string[]
  stepTested?: number
  source: 'generated' | 'textbook_example' | 'past_exam'
  examYear?: number
  examNumber?: number
  reservedFor?: 'sprint'
}

/** 一节课里一轮卡片的批改结果。错题由调用方先建好，把 id 传回来。 */
export type GradedItem = {
  questionId: string
  correct: boolean
  mistakeId?: string
}

// ---------- 状态机 ----------

/** 答错流程里排队等处理的错题 */
type MistakeFlow = {
  mistakeId: string
  /** 同一轮里还没处理的其他错题 */
  pending: string[]
  /** 处理完回到哪个状态 */
  returnTo: ResumableState
  /** 这道错题已经重讲过几次。第 2 次起必须换讲法（05 的 3.3） */
  reteachCount: number
}

export type LessonState =
  | { kind: 'opening' }
  | { kind: 'reviewing'; queue: string[]; index: number }
  | { kind: 'teaching_subconcept'; index: number }
  | { kind: 'concept_check'; index: number }
  | { kind: 'rule_quiz' }
  | { kind: 'application' }
  | { kind: 'past_exam' }
  | { kind: 'summary_table' }
  | ({ kind: 'reteaching' } & MistakeFlow)
  | ({ kind: 'awaiting_confirm' } & MistakeFlow)
  | ({ kind: 'practicing_after_wrong'; correctStreak: number } & MistakeFlow)
  | { kind: 'answering_interjection'; returnTo: Exclude<LessonState, { kind: 'answering_interjection' }> }
  | { kind: 'closing' }
  | { kind: 'closed' }

/** 答错流程结束后能回去的状态：出题状态 */
export type ResumableState = Extract<
  LessonState,
  { kind: 'reviewing' | 'concept_check' | 'rule_quiz' | 'application' | 'past_exam' }
>

export type LessonEvent =
  | { type: 'start' }
  | { type: 'explanation_sent' }
  | { type: 'round_graded'; items: GradedItem[] }
  | { type: 'reteach_sent' } // 重讲已发出，并且已经问了"懂了吗"
  | { type: 'confirm'; understood: boolean }
  | { type: 'interject' }
  | { type: 'interjection_answered' }
  | { type: 'summary_sent' }
  | { type: 'results_shown' }

export type LessonAction =
  | { type: 'announce_opening' } // 告诉学生今天讲哪一讲、第几页、流程第几步
  | { type: 'send_explanation'; subConceptIndex: number }
  | {
      type: 'ask_round'
      level: QuestionLevel
      count: number
      /** 复查题、错后练习：考哪道错题对应的点 */
      forMistakeId?: string
      /** 规则小测：要混进来的易混考点（D18） */
      mixWith?: string[]
    }
  | { type: 'show_result_table' } // 每轮都出对错表，全对也出（05 第 5 节）
  | { type: 'point_out_wrong_step'; mistakeId: string }
  | { type: 'reteach'; mistakeId: string; changeApproach: boolean }
  | { type: 'answer_interjection' }
  | { type: 'send_summary_table' }
  | { type: 'show_results' } // 成果页，代码计算（D14）
  | { type: 'enqueue_archive' }
  | { type: 'set_mistake_status'; mistakeId: string; status: MistakeStatus }
  | { type: 'review_result'; mistakeId: string; correct: boolean }

/** 一节课的静态信息。和学科无关（技术方案第 7 节）。 */
export type LessonPlan = {
  knowledgePoint: Pick<KnowledgePoint, 'id' | 'subConcepts' | 'confusableWith'>
  /** 开课时要复查的错题 id，由 mastery.buildReviewQueue 算出 */
  reviewQueue: string[]
  /** 这个考点有没有可用的真题（已过滤冲刺年份）。没有就跳过真题环节 */
  pastExamCount: number
  config: LessonConfig
}

export type LessonConfig = {
  ruleQuizCount: number
  applicationCount: number
  pastExamCount: number
  /** 错后同类新题要连续对几次 */
  practiceStreakToPass: number
}

export const DEFAULT_LESSON_CONFIG: LessonConfig = {
  ruleQuizCount: 4,
  applicationCount: 2,
  pastExamCount: 3,
  practiceStreakToPass: 2,
}

export type StepResult = { state: LessonState; actions: LessonAction[] }
