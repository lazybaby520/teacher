// OpenAI 兼容接口的供应商实现（技术方案 4.2）。
// DeepSeek、通义千问、Kimi、智谱、OpenRouter 和各类中转平台都走这一个实现，
// 只要配 base_url、key、模型名。

import type { z } from 'zod'
import type { AssembledContext } from '@/context/assemble'
import { renderSystem } from '@/context/assemble'
import type { ChatMessage } from './types'

export type ProviderConfig = {
  id: string
  label: string
  baseUrl: string
  apiKey: string
  model: string
  /** 每百万 token 单价（美元），用来估算费用；不知道就留空 */
  pricePerMTokIn?: number
  pricePerMTokOut?: number
}

export type Usage = {
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
}

export type GenerateResult<T> = {
  text: string
  data?: T
  usage: Usage
  latencyMs: number
  model: string
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'LlmError'
  }
}

type ChatCompletion = {
  model?: string
  choices?: { message?: { content?: string | null } }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    prompt_cache_hit_tokens?: number // DeepSeek
    prompt_tokens_details?: { cached_tokens?: number } // OpenAI 格式
  }
}

export async function generate<T = never>(
  provider: ProviderConfig,
  ctx: AssembledContext,
  opts: { schema?: z.ZodType<T>; maxTokens?: number; extraUserMessage?: string } = {},
): Promise<GenerateResult<T>> {
  const system = renderSystem(ctx)
  const chat: ChatMessage[] = [...ctx.messages]
  if (opts.extraUserMessage) chat.push({ role: 'user', content: opts.extraUserMessage })
  if (chat.length === 0) chat.push({ role: 'user', content: '开始。' })

  const body = {
    model: provider.model,
    messages: [{ role: 'system', content: system }, ...chat],
    max_tokens: opts.maxTokens ?? 4000,
    stream: false,
  }

  const started = Date.now()
  const res = await fetch(`${provider.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify(body),
  })
  const latencyMs = Date.now() - started
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 500)
    throw new LlmError(`模型接口返回 ${res.status}：${detail}`, res.status)
  }
  const json = (await res.json()) as ChatCompletion
  const text = json.choices?.[0]?.message?.content ?? ''
  const usage: Usage = {
    inputTokens: json.usage?.prompt_tokens ?? 0,
    cachedInputTokens:
      json.usage?.prompt_cache_hit_tokens ?? json.usage?.prompt_tokens_details?.cached_tokens ?? 0,
    outputTokens: json.usage?.completion_tokens ?? 0,
  }
  const result: GenerateResult<T> = { text, usage, latencyMs, model: json.model ?? provider.model }
  if (opts.schema) result.data = parseJson(text, opts.schema)
  return result
}

/** 从模型输出里取 JSON 并校验。允许外面包了 ```json 代码块 */
export function parseJson<T>(text: string, schema: z.ZodType<T>): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const raw = (fenced?.[1] ?? text).trim()
  const start = raw.search(/[[{]/)
  const candidate = start >= 0 ? raw.slice(start) : raw
  let parsed: unknown
  try {
    parsed = JSON.parse(candidate)
  } catch {
    const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'))
    parsed = JSON.parse(candidate.slice(0, end + 1))
  }
  return schema.parse(parsed)
}

export function estimateCost(provider: ProviderConfig, usage: Usage): number | undefined {
  if (provider.pricePerMTokIn === undefined || provider.pricePerMTokOut === undefined) return undefined
  return (usage.inputTokens * provider.pricePerMTokIn + usage.outputTokens * provider.pricePerMTokOut) / 1e6
}
