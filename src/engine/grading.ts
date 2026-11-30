// 批改和对错表（docs/spec/05 第 5 节）。选择题对错由代码判断，不调模型。

import type { Question, TextbookRule } from './types'

export type ChoiceGrade =
  | { status: 'correct'; chosen: string }
  | { status: 'wrong'; chosen: string }
  /** 判不准学生选了哪个（如"3。63万"），先问清再批改（B8） */
  | { status: 'unclear' }

const FULL_WIDTH_OFFSET = 'Ａ'.charCodeAt(0) - 'A'.charCodeAt(0)

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .replace(/[Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - FULL_WIDTH_OFFSET))
    .replace(/^[（(【\[]|[）)】\].。、，,\s]+$/g, '')
    .toUpperCase()
}

/** 学生的作答对应到选项 key。可以是 key（"B"、"ｂ"、"B."），也可以是选项原文。 */
export function resolveChoice(question: Question, raw: string): string | null {
  const options = question.options ?? []
  const key = normalizeKey(raw)
  const byKey = options.find((o) => o.key.toUpperCase() === key)
  if (byKey) return byKey.key
  const text = raw.trim()
  const byText = options.filter((o) => o.text.trim() === text)
  if (byText.length === 1 && byText[0]) return byText[0].key
  return null
}

export function gradeChoice(question: Question, raw: string): ChoiceGrade {
  const chosen = resolveChoice(question, raw)
  if (chosen === null) return { status: 'unclear' }
  return chosen.toUpperCase() === question.answer.toUpperCase()
    ? { status: 'correct', chosen }
    : { status: 'wrong', chosen }
}

export type ResultRow = {
  index: number
  studentAnswer: string
  correct: boolean
  /** 书上原话 + 页码；书上没有原话时写明是补充 */
  rule: string
}

export type ResultTable = { rows: ResultRow[]; footer: string }

export function formatRule(rule: TextbookRule): string {
  if (rule.isSupplement || !rule.page) return `"${rule.quote}"（补充，书上没有原话）`
  return `"${rule.quote}"（${rule.page}）`
}

/**
 * 每轮的对错表。全对也要逐题列出（学生原话："你从来不告诉我对错……我还要猜"）。
 * "用的规则"取自题目的 ruleIds，不出现老师自编的编号（D3）。
 */
export function buildResultTable(
  round: { question: Question; studentAnswer: string; correct: boolean }[],
  rulesById: Map<string, TextbookRule>,
): ResultTable {
  const rows = round.map((r, i) => {
    const rules = r.question.ruleIds
      .map((id) => rulesById.get(id))
      .filter((x): x is TextbookRule => x !== undefined)
    return {
      index: i + 1,
      studentAnswer: r.studentAnswer,
      correct: r.correct,
      rule: rules.length > 0 ? rules.map(formatRule).join('；') : '（这道题没有标注书上原话）',
    }
  })
  const wrong = rows.filter((r) => !r.correct).map((r) => r.index)
  const footer =
    wrong.length === 0 ? `${rows.length}/${rows.length} 全对` : `错了第 ${wrong.join('、')} 题`
  return { rows, footer }
}
