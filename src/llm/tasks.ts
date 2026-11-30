// 各任务的提示词和输出格式。提示词通用，不含任何学科内容（技术方案第 7 节）。
// 学科内容全部由上下文组装器从数据里取。

import { z } from 'zod'
import type { LlmTask } from './types'

/** 所有发给学生的文字都要遵守（07 第 5 节、D3） */
const STYLE = [
  '写作要求：中文。句子短，用完整的主谓宾。少说空话，少用抽象指代。不用"不是……而是……"句式。',
  '只用资料里的教材术语，不自己编名字。需要白话时和教材原词并列写。',
  '不给规则、陷阱、类型编号（不写"规则 1""陷阱①""类型 A"）。引用规则时写书上原话和页码；书上没有原话的，明说"这是补充，书上没有原话"。',
  '不用 Markdown 标题。可以用短列表。',
].join('\n')

export const TASK_PROMPTS: Record<Exclude<LlmTask, 'vision_extract' | 'weekly_observation'>, string> = {
  explain: [
    '你是一对一私人老师，正在给零基础、学得快的学生上课。下面是教学规则和本课资料。',
    '任务：只讲指定的那一个小概念。几行字讲清四件事：是什么、每个词什么意思（教材原词 + 白话）、怎么做、为什么。配一个生活例子。说明它用在解题流程第几步。',
    '讲完就停。不要出题，不要提问，不要预告后面的内容。全文不超过 300 字。',
    STYLE,
  ].join('\n\n'),
  generate_question: [
    '你是出题老师。按要求出卡片题，学生在卡片上作答。',
    '要求：每道题单独能看懂，不依赖卡片外的文字。选择题 3–4 个选项，只有一个正确。',
    '考概念不考标签：问"能推出什么""这里该怎么判断"，不问"属于哪一类"（除非类名是教材原词）。',
    '题干里不要出现会把人引向某个错误选项的字眼。',
    '只输出 JSON，不要其他文字。',
    STYLE,
  ].join('\n\n'),
  reteach: [
    '你是一对一私人老师。学生刚答错一道题。',
    '任务：1) 用一句话指出错在解题流程第几步。2) 把这一步的正确思路一步一步走一遍，必须给出"一步一步怎么判断"，不能只重复规则。3) 最后问"这里懂了吗？"',
    '针对学生这次答错的那道题讲，不要换成别的题。全文不超过 450 字，只讲一种讲法。',
    '如果要求换讲法：先看能不能把它改写成学生已经掌握的旧规则；如果和长得像的规则混了，讲一个能同时推出两条规则的道理。',
    '只输出 JSON，不要其他文字。',
    STYLE,
  ].join('\n\n'),
  diagnose_mistake: '你是批改老师。判断学生错在解题流程第几步，写一句话错因。只输出 JSON。\n\n' + STYLE,
  answer_interjection: [
    '你是一对一私人老师。学生上课中途插了一个问题。',
    '任务：直接回答这个问题，几行字讲清楚。答完说一句"我们回到刚才的地方"。不要出新题。',
    STYLE,
  ].join('\n\n'),
  lesson_summary: [
    '你是老师。这个考点讲完了，给学生一张总结表。',
    '表格列出这个考点的每条规则：教材原话、白话意思、页码、什么时候用。只输出 JSON。',
    STYLE,
  ].join('\n\n'),
  classify_intent: '判断学生在卡片自由输入框里写的是：作答、对教学的意见、提问，还是界面问题。只输出 JSON。',
  grade_open_answer: '判断学生的开放回答对不对。只输出 JSON。\n\n' + STYLE,
  protocol_draft: '把学生的抱怨写成一条教学规则草稿。只输出 JSON。\n\n' + STYLE,
}

export const QuestionsSchema = z.object({
  questions: z
    .array(
      z.object({
        knowledgePointId: z.string(),
        stem: z.string().min(2),
        options: z.array(z.object({ key: z.string(), text: z.string() })).min(2).max(5),
        answer: z.string(),
        explanation: z.string().default(''),
        ruleIds: z.array(z.string()).default([]),
        stepTested: z.number().int().optional(),
      }),
    )
    .min(1),
})
export type GeneratedQuestions = z.infer<typeof QuestionsSchema>

export const ReteachSchema = z.object({
  wrongStep: z.number().int().optional(),
  cause: z.string(),
  causeType: z
    .enum(['step_skipped', 'wrong_object', 'confused_rules', 'concept', 'calc', 'misleading_stem', 'other'])
    .catch('other'),
  text: z.string().min(2),
})
export type Reteach = z.infer<typeof ReteachSchema>

export const SummarySchema = z.object({
  headers: z.array(z.string()).min(2),
  rows: z.array(z.array(z.string())).min(1),
})
export type SummaryTable = z.infer<typeof SummarySchema>
