// 模拟的 OpenAI 兼容模型服务，只用来在没有 key 时检查上课流程和页面。
// 用法：node scripts/mock-llm.mjs  （监听 4010 端口）
import { createServer } from 'node:http'

const PORT = Number(process.env.MOCK_PORT ?? 4010)

function reply(prompt) {
  if (prompt.includes('"questions"')) {
    const n = Number(prompt.match(/出 (\d+) 道/)?.[1] ?? 1)
    const kps = [...prompt.matchAll(/第 \d+ 道：([\w-]+)/g)].map((m) => m[1])
    const fallbackKp = prompt.match(/knowledgePointId 填 ([\w-]+)/)?.[1] ?? 'logic-08'
    const questions = Array.from({ length: n }, (_, i) => ({
      knowledgePointId: kps[i] ?? fallbackKp,
      stem: `（模拟题 ${i + 1}）已知"小王既会开车，又会游泳"是假的。能推出什么？`,
      options: [
        { key: 'A', text: '至少有一样不会，不确定是哪样' },
        { key: 'B', text: '两样都不会' },
        { key: 'C', text: '两样都会' },
      ],
      answer: 'A',
      explanation: '联言判断假，至少一假，谁假不知。',
      ruleIds: [`${kps[i] ?? fallbackKp}-r2`],
      stepTested: 2,
    }))
    return JSON.stringify({ questions })
  }
  if (prompt.includes('"wrongStep"')) {
    return JSON.stringify({
      wrongStep: 2,
      cause: '把联言和选言"整句假"的规则对调了',
      causeType: 'confused_rules',
      text: '你错在第 2 步：用规则推。\n第 1 步先认句子类型："既…又…"是联言。\n第 2 步看要求高不高：联言要求两件都做到。整句假，只能说明至少一件没做到。\n所以只能推出"至少一样不会"，推不出"两样都不会"。\n这里懂了吗？',
    })
  }
  if (prompt.includes('"headers"')) {
    return JSON.stringify({
      headers: ['规则（书上原话）', '白话', '页码', '什么时候用'],
      rows: [
        ['全真方真，一假则假', '两半都真，整句才真', 'P21', '已知两半，判断整句'],
        ['真则全真，假则至少一假，谁假不知', '整句假，只知道至少一半假', 'P21', '已知整句，推两半'],
      ],
    })
  }
  if (prompt.includes('学生的问题')) return '（模拟回答）"肢判断"就是复合句里的每一半，教材 P20 的叫法。我们回到刚才的地方。'
  return '（模拟讲解）联言判断说的是两件事同时成立，教材原词叫"联言判断"，标志词是"并且""既…又…""虽然…但是"。\n例子：朋友说"我既买了票，又带了伞"。\n它用在解题流程第 1 步：认出句子类型。'
}

createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const json = body ? JSON.parse(body) : {}
    const last = (json.messages ?? []).at(-1)?.content ?? ''
    const text = reply(String(last))
    setTimeout(() => {
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          model: 'mock',
          choices: [{ message: { role: 'assistant', content: text } }],
          usage: { prompt_tokens: 1800, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 1200 } },
        }),
      )
    }, 150)
  })
}).listen(PORT, () => console.log(`mock llm on ${PORT}`))
