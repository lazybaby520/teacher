// 合成数据：和管综无关的科目，没有真题、没有易混考点。
// 用来发现代码里写死学科的地方（技术方案第 7 节第 5 条）。

import type { SubjectInput } from '@/context/assemble'
import type { KnowledgePoint } from '@/engine/types'

export const pythonSubject: SubjectInput = {
  id: 'python',
  name: 'Python 入门',
  terms: [{ term: '变量', plainExplanation: '给一个值起的名字' }],
  bannedLabels: [],
}

export const pythonVariables: KnowledgePoint = {
  id: 'py-02',
  subjectId: 'python',
  code: '第 2 章',
  title: '变量和赋值',
  pages: 'P10–14',
  solveSteps: [
    { order: 1, name: '找到等号', description: '等号左边是名字，右边是值' },
    { order: 2, name: '算出右边', description: '先算右边，再存进左边的名字' },
  ],
  subConcepts: [
    { order: 1, title: '变量是什么' },
    { order: 2, title: '赋值的方向：从右到左' },
    { order: 3, title: '重新赋值会覆盖旧值' },
  ],
  textbookRules: [{ id: 'py-02-r1', quote: '赋值语句先计算右边的表达式', page: 'P11', isSupplement: false }],
  confusableWith: [],
}

/** 数学考点（合成），用来检查数学课的提示词里不出现逻辑内容 */
export const mathSubject: SubjectInput = {
  id: 'math',
  name: '数学',
  terms: [{ term: '比例', plainExplanation: '两个量的倍数关系' }],
  bannedLabels: ['规则 1-7'],
}

export const mathPureRatio: KnowledgePoint = {
  id: 'math-8-pure-ratio',
  subjectId: 'math',
  code: '考点 8',
  title: '纯比例问题',
  pages: 'P15–16',
  solveSteps: [
    { order: 1, name: '圈出问的对象', description: '先确认题目问的是哪个量' },
    { order: 2, name: '列比例', description: '把份数对应起来' },
  ],
  subConcepts: [
    { order: 1, title: '份数' },
    { order: 2, title: '多比例统一' },
  ],
  textbookRules: [{ id: 'math-8-r1', quote: '利用公倍数，将分开的比例统一', page: 'P16', isSupplement: false }],
  confusableWith: [],
}
