import { describe, expect, it } from 'vitest'
import { checkQuestion, checkRound, checkText } from '@/checker'
import { applyStatus, buildReviewQueue, isCold, onReviewResult } from '@/engine/mastery'
import type { Question } from '@/engine/types'
import { logicSubject, seedMistakeInputs, TIMEZONE } from './fixtures/seed'

const mistake = (code: string) => {
  const m = seedMistakeInputs.find((x) => x.id === code)
  if (!m) throw new Error(code)
  return m
}

describe('复查调度（D7，05 的 3.2）', () => {
  // L7、L8 在 11/29 晚 8 点（芝加哥）标了暂时掌握
  it('隔了 2 小时以上再开课，先复查本科的暂时掌握错题，不碰其他科目', () => {
    const queue = buildReviewQueue(seedMistakeInputs, {
      subjectId: 'logic',
      now: '2026-11-29T23:00:00-06:00',
      lastLessonAt: '2026-11-29T21:00:00-06:00',
    })
    expect(queue).toEqual(['L7', 'L8'])
  })

  it('不到 2 小时不复查', () => {
    const queue = buildReviewQueue(seedMistakeInputs, {
      subjectId: 'logic',
      now: '2026-11-29T21:00:00-06:00',
      lastLessonAt: '2026-11-29T20:30:00-06:00',
    })
    expect(queue).toEqual([])
  })

  it('上次课隔 1 天以上，再从已掌握里抽 1 题', () => {
    const queue = buildReviewQueue(seedMistakeInputs, {
      subjectId: 'logic',
      now: '2026-12-01T20:00:00-06:00',
      lastLessonAt: '2026-11-29T21:00:00-06:00',
    })
    expect(queue).toEqual(['L7', 'L8', 'L1'])
  })

  it('复查对 → 已掌握；复查错 → 回退', () => {
    const now = '2026-11-30T20:00:00-06:00'
    expect(onReviewResult(mistake('L7'), true, now).status).toBe('mastered')
    expect(onReviewResult(mistake('L7'), false, now).status).toBe('relapsed')
    expect(applyStatus(mistake('L7'), 'tentative', now).tentativeAt).toBe(now)
  })
})

describe('冷热分层（D28）', () => {
  it('L1 已掌握，并且隔了几天复查也对 → 冷数据', () => {
    expect(isCold(mistake('L1'), TIMEZONE)).toBe(true)
  })
  it('L7 只是暂时掌握 → 热数据', () => {
    expect(isCold(mistake('L7'), TIMEZONE)).toBe(false)
  })
  it('当天复查对的已掌握错题还是热数据', () => {
    const sameDay = onReviewResult(mistake('L7'), true, '2026-11-29T23:00:00-06:00')
    expect(isCold(sameDay, TIMEZONE)).toBe(false)
  })
})

describe('输出检查器：编号式标签（D3，阶段 1 验收）', () => {
  const opts = { terms: logicSubject.terms.map((t) => t.term), bannedLabels: logicSubject.bannedLabels }

  it.each([
    ['这题用了规则 1。', '规则 1'],
    ['注意陷阱①。', '陷阱①'],
    ['这题用的是（规则6）', '规则6'],
    ['属于类型 A 的句子', '类型 A'],
    ['陷阱 2 最容易错', '陷阱 2'],
  ])('拦下：%s', (text, label) => {
    const issues = checkText(text, opts)
    expect(issues.some((i) => 'match' in i && i.match.replace(/[（(]/, '').includes(label.replace(/[（(]/, '')))).toBe(
      true,
    )
  })

  it('普通说法和页码不误拦（真实模型输出里出现过）', () => {
    expect(checkText('把所有情况一个一个试。用你学过的肢→干规则（P21）。', opts)).toEqual([])
  })

  it('教材自带的编号和教材术语不拦', () => {
    expect(checkText('今天讲第 12 讲，考点 9，用否后推出结论（P2）。', opts)).toEqual([])
  })

  it('讲解太长时要求拆短（D4）', () => {
    const issues = checkText('很'.repeat(301), { ...opts, maxChars: 300 })
    expect(issues).toContainEqual({ kind: 'too_long', length: 301, limit: 300 })
  })
})

describe('输出检查器：题目', () => {
  it('题干里的"第一"把学生引向错误选项 First（D22，错题 E3）', () => {
    const e3: Question = {
      id: 'e3',
      knowledgePointIds: ['eng-letter-3-body'],
      level: 'application',
      stem: '任务 2 的第一句应该用哪个开头？',
      options: [
        { key: 'A', text: 'First, I would like to...' },
        { key: 'B', text: 'I am writing to...' },
      ],
      answer: 'B',
      ruleIds: [],
      source: 'generated',
    }
    const issues = checkQuestion(e3, { terms: [] })
    expect(issues.some((i) => i.kind === 'misleading_stem' && i.option === 'A')).toBe(true)
  })

  it('"属于哪一类"式题干被拦（D5）', () => {
    const bad: Question = {
      id: 'x',
      knowledgePointIds: ['logic-12'],
      level: 'rule_quiz',
      stem: '"买了票"属于哪一类陷阱？',
      answer: 'A',
      ruleIds: [],
      source: 'generated',
    }
    expect(checkQuestion(bad, { terms: ['否后'] }).some((i) => i.kind === 'classification_stem')).toBe(true)
  })

  it('整轮正确答案全在同一位置、用了冲刺年份，都会报出来（D21、D23）', () => {
    const base = { knowledgePointIds: ['logic-08'], level: 'rule_quiz' as const, stem: 's', ruleIds: [] }
    const opts = [
      { key: 'A', text: '甲' },
      { key: 'B', text: '乙' },
    ]
    const round: Question[] = [
      { ...base, id: '1', options: opts, answer: 'A', source: 'generated' },
      { ...base, id: '2', options: opts, answer: 'A', source: 'past_exam', examYear: 2024 },
      { ...base, id: '3', options: opts, answer: 'A', source: 'generated' },
    ]
    const issues = checkRound(round, new Set([2022, 2023, 2024, 2025, 2026]))
    expect(issues.map((i) => i.kind).sort()).toEqual(['reserved_year', 'same_answer_position'])
  })
})
