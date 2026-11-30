// 大模型适配层的统一类型（技术方案第 4 节）。

export type LlmTask =
  | 'explain'
  | 'reteach'
  | 'diagnose_mistake'
  | 'generate_question'
  | 'classify_intent'
  | 'grade_open_answer'
  | 'answer_interjection'
  | 'lesson_summary'
  | 'protocol_draft'
  | 'vision_extract'
  | 'weekly_observation'

export type ChatMessage = { role: 'user' | 'assistant'; content: string }
