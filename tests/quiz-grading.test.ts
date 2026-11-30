import { describe, expect, it } from 'vitest'
import { buildResultTable, gradeChoice } from '@/engine/grading'
import { allSameAnswer, arrangeRound, filterUsable, planRuleQuiz, seededRng, shuffleOptions } from '@/engine/quiz-builder'
import type { Question, TextbookRule } from '@/engine/types'
import { kp } from './fixtures/seed'

function q(id: string, answer = 'A', extra: Partial<Question> = {}): Question {
  return {
    id,
    knowledgePointIds: ['logic-08'],
    level: 'rule_quiz',
    stem: `题目 ${id}`,
    options: [
      { key: 'A', text: `${id} 甲` },
      { key: 'B', text: `${id} 乙` },
      { key: 'C', text: `${id} 丙` },
    ],
    answer,
    ruleIds: [],
    source: 'generated',
    ...extra,
  }
}

describe('规则小测混排（D18，阶段 1 验收：L7/L8 场景）', () => {
  it('联言和选言"整句假"的题混在同一轮里', () => {
    const k = kp('logic-08')
    for (let seed = 1; seed <= 50; seed++) {
      const slots = planRuleQuiz(k.id, k.confusableWith, 4, seededRng(seed))
      expect(slots).toHaveLength(4)
      expect(slots).toContain('logic-08')
      expect(slots).toContain('logic-09')
      expect(slots.filter((s) => s === 'logic-08').length).toBeGreaterThanOrEqual(2)
    }
  })

  it('两类题的顺序会被打乱，不总是本考点在前', () => {
    const orders = new Set<string>()
    for (let seed = 1; seed <= 30; seed++) orders.add(planRuleQuiz('logic-08', ['logic-09'], 4, seededRng(seed)).join(','))
    expect(orders.size).toBeGreaterThan(1)
  })

  it('没有易混考点时只出本考点', () => {
    expect(planRuleQuiz('py-02', [], 3)).toEqual(['py-02', 'py-02', 'py-02'])
  })
})

describe('正确选项位置（D21）', () => {
  it('一轮 4 道题原本答案都是 A，打乱后不会全在同一个位置', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const round = arrangeRound([q('1'), q('2'), q('3'), q('4')], seededRng(seed))
      expect(allSameAnswer(round)).toBe(false)
      // 答案和选项原文仍然对得上
      for (const item of round) {
        const id = item.id
        expect(item.options?.find((o) => o.key === item.answer)?.text).toBe(`${id} 甲`)
      }
    }
  })

  it('真题照原卷原选项，不打乱', () => {
    const exam = q('2018-38', 'B', { source: 'past_exam', level: 'past_exam', examYear: 2018, examNumber: 38 })
    expect(shuffleOptions(exam, seededRng(3))).toEqual(exam)
  })
})

describe('冲刺年份过滤（D23、D32）', () => {
  const reserved = new Set([2022, 2023, 2024, 2025, 2026])
  it('冲刺年份的真题、标了冲刺年份的教材例题、做过的真题都被过滤', () => {
    const pool = [
      q('p2018', 'A', { source: 'past_exam', examYear: 2018 }),
      q('p2023', 'A', { source: 'past_exam', examYear: 2023 }),
      q('ex2024', 'A', { source: 'textbook_example', examYear: 2024 }),
      q('ex-plain', 'A', { source: 'textbook_example' }),
      q('flagged', 'A', { reservedFor: 'sprint' }),
      q('p2019-used', 'A', { source: 'past_exam', examYear: 2019 }),
    ]
    const usable = filterUsable(pool, { reservedYears: reserved, usedQuestionIds: new Set(['p2019-used']) })
    expect(usable.map((x) => x.id)).toEqual(['p2018', 'ex-plain'])
  })
})

describe('选择题批改', () => {
  const question = q('1', 'B')
  it('接受各种写法的选项', () => {
    for (const raw of ['B', 'b', 'Ｂ', ' B. ', '(B)', '1 乙']) {
      expect(gradeChoice(question, raw)).toEqual({ status: 'correct', chosen: 'B' })
    }
    expect(gradeChoice(question, 'A')).toEqual({ status: 'wrong', chosen: 'A' })
  })

  it('对不上任何选项时不批改，先问清（B8："3。63万"）', () => {
    expect(gradeChoice(question, '3。63万')).toEqual({ status: 'unclear' })
  })
})

describe('对错表（05 第 5 节）', () => {
  const rules = new Map<string, TextbookRule>([
    ['r1', { id: 'r1', quote: '假则全假，真则至少一真，谁真不知', page: 'P24', isSupplement: false }],
    ['r2', { id: 'r2', quote: '要求高不高', isSupplement: true }],
  ])
  const a = q('1', 'B', { ruleIds: ['r1'] })
  const b = q('2', 'A', { ruleIds: ['r2'] })

  it('全对也逐题列出，结尾写"X/X 全对"', () => {
    const table = buildResultTable(
      [
        { question: a, studentAnswer: 'B', correct: true },
        { question: b, studentAnswer: 'A', correct: true },
      ],
      rules,
    )
    expect(table.rows).toHaveLength(2)
    expect(table.footer).toBe('2/2 全对')
    expect(table.rows[0]?.rule).toBe('"假则全假，真则至少一真，谁真不知"（P24）')
  })

  it('有错时写"错了第 N 题"；书上没有原话的标明是补充', () => {
    const table = buildResultTable(
      [
        { question: a, studentAnswer: 'B', correct: true },
        { question: b, studentAnswer: 'C', correct: false },
      ],
      rules,
    )
    expect(table.footer).toBe('错了第 2 题')
    expect(table.rows[1]?.rule).toContain('补充，书上没有原话')
  })
})
