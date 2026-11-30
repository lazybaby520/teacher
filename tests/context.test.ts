import { describe, expect, it } from 'vitest'
import { assembleContext, renderSystem, type ContextInput, type MistakeInput } from '@/context/assemble'
import {
  logicKnowledgePoints,
  logicSubject,
  seedDoubts,
  seedMistakeInputs,
  seedProtocolRules,
  TIMEZONE,
} from './fixtures/seed'
import { mathPureRatio, mathSubject } from './fixtures/synthetic'

const allKps = [...logicKnowledgePoints, mathPureRatio]

function input(overrides: Partial<ContextInput>): ContextInput {
  return {
    task: 'explain',
    taskPrompt: '你是一位老师。按下面的资料写这一步的讲解。',
    timezone: TIMEZONE,
    protocolRules: seedProtocolRules,
    subject: logicSubject,
    knowledgePoints: allKps,
    currentKnowledgePointId: 'logic-08',
    mistakes: seedMistakeInputs,
    doubts: seedDoubts,
    recentMessages: [],
    ...overrides,
  }
}

describe('上下文组装器（D26–D30）', () => {
  it('数学课的提示词里不出现逻辑科内容（D26 验收）', () => {
    const ctx = assembleContext(
      input({ subject: mathSubject, currentKnowledgePointId: 'math-8-pure-ratio' }),
    )
    const text = renderSystem(ctx)
    expect(text).toContain('纯比例问题')
    for (const k of logicKnowledgePoints) {
      expect(text).not.toContain(k.title)
      for (const r of k.textbookRules) expect(text).not.toContain(r.quote)
    }
    for (const t of logicSubject.terms) expect(text).not.toContain(t.plainExplanation)
    for (const m of seedMistakeInputs.filter((x) => x.subjectId === 'logic')) {
      expect(text).not.toContain(m.detail)
    }
    // 逻辑科的禁用标签不进数学课（默认协议正文里举例提到的除外，它是全局规则）
    expect(text).not.toContain('禁止使用这些自编标签：陷阱①')
  })

  it('协议规则只放正文，不放来由（D27）', () => {
    for (const task of ['explain', 'reteach', 'generate_question', 'diagnose_mistake'] as const) {
      const text = renderSystem(assembleContext(input({ task })))
      for (const r of seedProtocolRules) {
        if (r.rationale) expect(text).not.toContain(r.rationale)
      }
    }
  })

  it('只放和任务阶段对应的协议规则', () => {
    const explain = renderSystem(assembleContext(input({ task: 'explain' })))
    const teachFirst = seedProtocolRules.find((r) => r.id === 'teach-first')!
    expect(explain).toContain(teachFirst.text)
    const grading = seedProtocolRules.filter((r) => r.stage === 'grading')
    expect(grading.length).toBeGreaterThan(0)
    for (const r of grading) expect(explain).not.toContain(r.text)
  })

  it('只放当前考点和易混考点的错题；已掌握且隔天复查过的只放一行摘要（D28）', () => {
    const ctx = assembleContext(input({ currentKnowledgePointId: 'logic-12' }))
    const text = renderSystem(ctx)
    const l1 = seedMistakeInputs.find((m) => m.id === 'L1')!
    expect(text).toContain(l1.summary)
    expect(text).not.toContain(l1.detail)
    // L7（logic-08）不是 logic-12 的易混考点，不放
    const l7 = seedMistakeInputs.find((m) => m.id === 'L7')!
    expect(text).not.toContain(l7.summary)
  })

  it('当前考点是 logic-08 时，带上易混考点 logic-09 的活跃错题 L8 全文', () => {
    const text = renderSystem(assembleContext(input({ currentKnowledgePointId: 'logic-08' })))
    const l8 = seedMistakeInputs.find((m) => m.id === 'L8')!
    expect(text).toContain(l8.detail)
    expect(text).toContain('相容选言判断')
  })

  it('固定内容在前、本课消息单独放（便于前缀缓存）', () => {
    const ctx = assembleContext(
      input({ recentMessages: [{ role: 'user', content: '这里没懂' }], lastLessonSummary: '上节课讲完第 08 讲' }),
    )
    expect(ctx.segments.map((s) => s.name)).toEqual([
      'task',
      'protocol',
      'terms',
      'knowledge_point',
      'confusable',
      'last_lesson',
      'hot_mistakes',
      'doubts',
    ])
    expect(ctx.messages).toEqual([{ role: 'user', content: '这里没懂' }])
  })

  it('超预算时先裁早期消息，再裁易混考点，仍超就标记 overBudget', () => {
    const messages = Array.from({ length: 30 }, (_, i) => ({
      role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
      content: `第 ${i} 条消息，`.repeat(40),
    }))
    const ctx = assembleContext(input({ recentMessages: messages, budget: 1500 }))
    expect(ctx.trimmed[0]).toBe('recent_messages')
    expect(ctx.messages.length).toBeGreaterThanOrEqual(2)
    expect(ctx.messages.at(-1)).toEqual(messages.at(-1))

    const tiny = assembleContext(input({ budget: 50 }))
    expect(tiny.overBudget).toBe(true)
    expect(tiny.trimmed).toContain('confusable')
  })

  it('找不到考点（或考点不属于这个科目）时报错', () => {
    expect(() => assembleContext(input({ subject: mathSubject, currentKnowledgePointId: 'logic-08' }))).toThrow()
  })

  it('数学错题不会因为考点 id 撞了而混进逻辑课', () => {
    const stray: MistakeInput = { ...seedMistakeInputs[0]!, id: 'X', subjectId: 'math', knowledgePointId: 'logic-08', detail: '数学的错题全文' }
    const text = renderSystem(assembleContext(input({ mistakes: [...seedMistakeInputs, stray] })))
    expect(text).not.toContain('数学的错题全文')
  })
})
