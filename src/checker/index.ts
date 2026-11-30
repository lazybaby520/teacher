// 输出检查器（docs/spec/03 的 2.6、技术方案第 6 节）。
// 发给学生的每条模型输出都先过这里。命中问题时由调用方带着原因让模型重写。

import type { Question } from '@/engine/types'
import { allSameAnswer } from '@/engine/quiz-builder'

export type Issue =
  | { kind: 'numbered_label'; match: string }
  | { kind: 'banned_label'; match: string }
  | { kind: 'too_long'; length: number; limit: number }
  | { kind: 'classification_stem'; match: string }
  | { kind: 'misleading_stem'; option: string; match: string }
  | { kind: 'same_answer_position'; answer: string }
  | { kind: 'reserved_year'; questionId: string; year: number }

export type TextCheckOptions = {
  /** 本科教材术语。命中的字符串如果正好是教材原词，就放行 */
  terms: string[]
  /** 本科禁用标签，例如原型里的"陷阱①" */
  bannedLabels: string[]
  maxChars?: number
}

// 编号式标签：规则 6、规则①、陷阱 2、类型 A……（D3）
// 教材自带的编号（"第 12 讲""考点 9"）不在这里拦。
// "情况一个一个试"里的"一个"、"规则（P21）"里的页码不算编号。
const NUMBERED_LABEL =
  /(规则|陷阱|类型|情况|法则|口诀|题型)\s*[（(]?\s*(?:[0-9０-９]+|[①-⑳]|[一二三四五六七八九十]+(?![个种次遍条步下些])|[A-ZＡ-Ｚ](?![A-Za-z0-9０-９]))/g

export function checkText(text: string, opts: TextCheckOptions): Issue[] {
  const issues: Issue[] = []
  const terms = new Set(opts.terms)
  for (const m of text.matchAll(NUMBERED_LABEL)) {
    const match = m[0].replace(/\s+/g, ' ')
    if (!terms.has(m[0]) && !terms.has(match)) issues.push({ kind: 'numbered_label', match: m[0] })
  }
  for (const label of opts.bannedLabels) {
    if (label && text.includes(label) && !issues.some((i) => 'match' in i && i.match.includes(label))) {
      issues.push({ kind: 'banned_label', match: label })
    }
  }
  const limit = opts.maxChars
  if (limit !== undefined && [...text].length > limit) {
    issues.push({ kind: 'too_long', length: [...text].length, limit })
  }
  return issues
}

// "属于哪一类"式题干：考标签不考概念（D5）
const CLASSIFICATION_STEM = /属于(哪|什么)\s*(一|个)?\s*(类|种|型|种类型)|是(哪|什么)(一)?(类|种类型)/

// 中英文序数词对照，用来发现"第一句"把人引向 First 这类误导（D22，错题 E3）
const ORDINAL_PAIRS: [string, RegExp][] = [
  ['第一', /\bfirst(ly)?\b/i],
  ['第二', /\bsecond(ly)?\b/i],
  ['第三', /\bthird(ly)?\b/i],
  ['最后', /\b(last(ly)?|finally)\b/i],
  ['首先', /\bfirst(ly)?\b/i],
  ['然后', /\bthen\b/i],
]

export function checkQuestion(q: Question, opts: { terms: string[] }): Issue[] {
  const issues: Issue[] = []
  const cls = q.stem.match(CLASSIFICATION_STEM)
  if (cls && !opts.terms.some((t) => q.stem.includes(t))) {
    issues.push({ kind: 'classification_stem', match: cls[0] })
  }
  for (const opt of q.options ?? []) {
    if (opt.key === q.answer) continue
    const hit = misleadingOverlap(q.stem, opt.text)
    if (hit) issues.push({ kind: 'misleading_stem', option: opt.key, match: hit })
  }
  return issues
}

/** 题干和错误选项有没有字面上的提示词重合 */
function misleadingOverlap(stem: string, option: string): string | null {
  for (const [zh, en] of ORDINAL_PAIRS) {
    if (stem.includes(zh) && en.test(option)) return `${zh} ↔ ${option.match(en)?.[0]}`
  }
  // 英文选项：选项里的长单词原样出现在题干里
  for (const word of option.match(/[A-Za-z]{4,}/g) ?? []) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(stem)) return word
  }
  return null
}

/** 整轮检查：正确答案位置分散（D21）、冲刺年份（D23） */
export function checkRound(round: Question[], reservedYears: ReadonlySet<number>): Issue[] {
  const issues: Issue[] = []
  const shufflable = round.filter((q) => q.source !== 'past_exam' && (q.options?.length ?? 0) >= 2)
  if (allSameAnswer(shufflable)) {
    issues.push({ kind: 'same_answer_position', answer: shufflable[0]?.answer ?? '' })
  }
  for (const q of round) {
    if (q.reservedFor === 'sprint' || (q.examYear !== undefined && reservedYears.has(q.examYear))) {
      issues.push({ kind: 'reserved_year', questionId: q.id, year: q.examYear ?? 0 })
    }
  }
  return issues
}

/** 打回重写时给模型看的原因 */
export function describeIssues(issues: Issue[]): string {
  return issues
    .map((i) => {
      switch (i.kind) {
        case 'numbered_label':
          return `出现了自编的编号式标签"${i.match}"。改用教材原词，引用规则写书上原话和页码。`
        case 'banned_label':
          return `出现了禁用标签"${i.match}"。改用教材原词。`
        case 'too_long':
          return `讲解有 ${i.length} 字，超过上限 ${i.limit} 字。拆短。`
        case 'classification_stem':
          return `题干在问"${i.match}"，考的是标签不是概念。改成问"能推出什么"。`
        case 'misleading_stem':
          return `题干里的"${i.match}"会把学生引向错误选项 ${i.option}。换个说法。`
        case 'same_answer_position':
          return `这一轮正确答案全是 ${i.answer}。打乱位置。`
        case 'reserved_year':
          return `用了留给冲刺的 ${i.year} 年真题。换题。`
      }
    })
    .join('\n')
}
